"""Native, non-activating preview of the existing inference frames (no webcam)."""
from __future__ import annotations

import base64
import importlib.util
import json
import os
from pathlib import Path
import queue
import subprocess
import sys
import threading

CONNECTIONS = ((0, 1), (1, 2), (2, 3), (3, 4), (0, 5), (5, 6), (6, 7),
               (7, 8), (5, 9), (9, 10), (10, 11), (11, 12), (9, 13),
               (13, 14), (14, 15), (15, 16), (13, 17), (17, 18),
               (18, 19), (19, 20), (0, 17))


def render_preview(jpeg, hands):
    """Landmarks and pixels share the already-mirrored inference coordinates."""
    from io import BytesIO
    from PIL import Image, ImageDraw

    image = Image.open(BytesIO(jpeg)).convert("RGB")
    image.thumbnail((320, 240), Image.Resampling.LANCZOS)
    draw = ImageDraw.Draw(image)
    for hand in hands:
        points = [(p["x"] * image.width, p["y"] * image.height) for p in hand["landmarks"]]
        for a, b in CONNECTIONS:
            if max(a, b) < len(points):
                draw.line((points[a], points[b]), fill="#aaa4ff", width=2)
        for x, y in points:
            draw.ellipse((x - 2, y - 2, x + 2, y + 2), fill="#eeeaff")
    result = Image.new("RGB", (320, 240), "#10131d")
    result.paste(image, ((320 - image.width) // 2, (240 - image.height) // 2))
    return result


class FloatingPreview:
    available = os.name == "nt" and importlib.util.find_spec("win32gui") is not None and importlib.util.find_spec("PIL") is not None

    def __init__(self):
        self.visible = False
        self.process = None
        self._queue = queue.Queue(maxsize=1)
        self._thread = None
        self._closed = False

    def set_visible(self, visible):
        self.visible = bool(visible and self.available)
        if self.visible and self.process is None:
            # Separate GUI process: Window painting and pipe backpressure cannot stall inference.
            executable = Path(sys.executable).with_name("pythonw.exe")
            startup = subprocess.STARTUPINFO()
            startup.dwFlags |= subprocess.STARTF_USESHOWWINDOW
            startup.wShowWindow = 0
            self.process = subprocess.Popen(
                [str(executable if executable.exists() else sys.executable), "-m", "backend.floating_preview"],
                cwd=Path(__file__).resolve().parents[1], stdin=subprocess.PIPE,
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                startupinfo=startup, creationflags=subprocess.CREATE_NO_WINDOW,
            )
            self._thread = threading.Thread(target=self._write, daemon=True)
            self._thread.start()
        self._put({"visible": self.visible})

    def update(self, jpeg, hands, status):
        if self.visible:
            self._put({"visible": True, "jpeg": base64.b64encode(jpeg).decode("ascii"),
                       "hands": hands, "status": status})

    def _put(self, message):
        if self._closed or self.process is None:
            return
        if self.process.poll() is not None:
            if not message.get("visible"):
                return
            raise RuntimeError("Mini camera closed unexpectedly. Reconnect the companion to reopen it.")
        try:
            self._queue.put_nowait(message)
        except queue.Full:
            try:
                self._queue.get_nowait()
            except queue.Empty:
                pass
            self._queue.put_nowait(message)

    def _write(self):
        try:
            while True:
                message = self._queue.get()
                if message is None:
                    return
                self.process.stdin.write(json.dumps(message).encode("utf-8") + b"\n")
                self.process.stdin.flush()
        except (BrokenPipeError, OSError, ValueError):
            pass

    def close(self):
        self._closed = True
        if self.process:
            if self.process.poll() is None:
                self.process.terminate()
                try:
                    self.process.wait(timeout=2)
                except subprocess.TimeoutExpired:
                    self.process.kill()
            try:
                self._queue.get_nowait()
            except queue.Empty:
                pass
            self._queue.put_nowait(None)
            if self._thread:
                self._thread.join(timeout=2)
            self.process.stdin.close()


def main():
    import ctypes
    from ctypes import wintypes
    import win32api
    import win32con
    import win32gui
    from PIL import Image, ImageDraw, ImageFont, ImageWin

    ctypes.windll.user32.SetProcessDPIAware()

    inbox = queue.Queue(maxsize=1)
    ended = threading.Event()

    def read():
        try:
            for line in sys.stdin.buffer:
                message = json.loads(line)
                try:
                    inbox.get_nowait()
                except queue.Empty:
                    pass
                inbox.put_nowait(message)
        finally:
            ended.set()

    bitmap = Image.new("RGB", (320, 274), "#151825")
    try:
        font = ImageFont.truetype("segoeui.ttf", 12)
    except OSError:
        font = ImageFont.load_default()
    desired = False
    dismissed = False

    def window_proc(hwnd, message, wparam, lparam):
        nonlocal dismissed
        if message == win32con.WM_PAINT:
            dc, paint = win32gui.BeginPaint(hwnd)
            ImageWin.Dib(bitmap).draw(dc, (0, 0, 320, 274))
            win32gui.EndPaint(hwnd, paint)
            return 0
        if message == win32con.WM_ERASEBKGND:
            return 1
        if message == win32con.WM_MOUSEACTIVATE:
            return win32con.MA_NOACTIVATE
        if message == win32con.WM_NCHITTEST:
            x = ctypes.c_short(lparam & 0xffff).value
            y = ctypes.c_short((lparam >> 16) & 0xffff).value
            x, y = win32gui.ScreenToClient(hwnd, (x, y))
            return win32con.HTCAPTION if y < 34 and x < 288 else win32con.HTCLIENT
        if message == win32con.WM_CLOSE or (message == win32con.WM_LBUTTONUP and
                (lparam & 0xffff) >= 288 and ((lparam >> 16) & 0xffff) < 34):
            dismissed = True
            win32gui.ShowWindow(hwnd, win32con.SW_HIDE)
            return 0
        return win32gui.DefWindowProc(hwnd, message, wparam, lparam)

    instance = win32api.GetModuleHandle(None)
    window_class = win32gui.WNDCLASS()
    window_class.hInstance = instance
    window_class.lpszClassName = "AirControlTrackingPreview"
    window_class.lpfnWndProc = window_proc
    window_class.hCursor = win32gui.LoadCursor(None, win32con.IDC_ARROW)
    win32gui.RegisterClass(window_class)
    work = wintypes.RECT()
    ctypes.windll.user32.SystemParametersInfoW(48, 0, ctypes.byref(work), 0)
    hwnd = win32gui.CreateWindowEx(
        win32con.WS_EX_TOOLWINDOW | win32con.WS_EX_TOPMOST | win32con.WS_EX_NOACTIVATE,
        window_class.lpszClassName, "AirControl — hand tracking", win32con.WS_POPUP,
        max(work.left, work.right - 340), max(work.top, work.bottom - 294),
        320, 274, 0, 0, instance, None,
    )
    threading.Thread(target=read, daemon=True).start()
    try:
        while not ended.is_set():
            win32gui.PumpWaitingMessages()
            try:
                message = inbox.get(timeout=.04)
            except queue.Empty:
                continue
            visible = message.get("visible", False)
            if not visible:
                win32gui.ShowWindow(hwnd, win32con.SW_HIDE)
                dismissed = False
            elif not desired and not dismissed:
                win32gui.ShowWindow(hwnd, win32con.SW_SHOWNOACTIVATE)
            desired = visible
            if visible and not dismissed and message.get("jpeg"):
                bitmap = Image.new("RGB", (320, 274), "#151825")
                bitmap.paste(render_preview(base64.b64decode(message["jpeg"]), message.get("hands", [])), (0, 34))
                draw = ImageDraw.Draw(bitmap)
                draw.text((10, 8), "AirControl · " + message.get("status", "Tracking"), font=font, fill="#dcd8ff")
                draw.text((299, 8), "×", font=font, fill="#dcd8ff")
                win32gui.InvalidateRect(hwnd, None, False)
    finally:
        win32gui.DestroyWindow(hwnd)


if __name__ == "__main__":
    main()
