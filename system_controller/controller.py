"""Allowlisted desktop input. Never accepts arbitrary keys, commands or paths."""
from __future__ import annotations

import math
import platform
from typing import Any

from shared.contracts import ACTIONS
from .presentation import PresentationBridge
from . import audio


class SystemController:
    def __init__(self, gui: Any = None):
        self.gui = gui
        self.dragging = False
        self.last_cursor: tuple[float, float] | None = None
        self.error: str | None = None
        self.volume_available = False
        self.presentation = PresentationBridge()
        if gui is None:
            if platform.system() != "Windows":
                self.error = "Desktop controls require Windows 10 or 11. PDF reading remains available."
                return
            try:
                import pyautogui
                pyautogui.FAILSAFE = True
                pyautogui.PAUSE = 0
                self.gui = pyautogui
            except Exception as exc:
                self.error = f"Desktop input could not initialize: {exc}"
            try:
                import comtypes
                from pycaw.pycaw import AudioUtilities
                comtypes.CoInitialize()
                try:
                    self.volume_available = AudioUtilities.GetSpeakers() is not None
                finally:
                    comtypes.CoUninitialize()
            except Exception:
                self.volume_available = False

    @property
    def capabilities(self) -> dict:
        return {"system": self.gui is not None, "volume": self.volume_available, "error": self.error,
                "audio_control": platform.system() == "Windows",
                "presentation_telemetry": self.presentation.supported, "end_presentation": self.presentation.supported}

    def presentation_status(self) -> dict:
        return self.presentation.status()

    def audio_status(self) -> dict:
        return audio.status()

    @staticmethod
    def _number(value: Any, default: float = 1.0) -> float:
        if value is None:
            return default
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
            raise ValueError("Action value must be a finite number")
        return float(value)

    def _volume(self, direction: int, amount: Any) -> None:
        if not self.volume_available:
            raise RuntimeError("Windows audio output is unavailable. Check your playback device and PyCaw installation.")
        import comtypes
        from pycaw.pycaw import AudioUtilities
        comtypes.CoInitialize()
        try:
            device = AudioUtilities.GetSpeakers()
            if device is None:
                raise RuntimeError("No Windows playback device found")
            endpoint = device.EndpointVolume
            step = min(0.10, max(0.01, abs(self._number(amount, 1)) * 0.025))
            level = float(endpoint.GetMasterVolumeLevelScalar()) + direction * step
            endpoint.SetMasterVolumeLevelScalar(max(0.0, min(1.0, level)), None)
        finally:
            comtypes.CoUninitialize()

    def execute(self, name: str, value: Any = None, settings: dict | None = None) -> bool:
        if name not in ACTIONS:
            raise ValueError("Unsupported action")
        if name in {"activate", "pause", "switch_mode"}:
            raise ValueError("Session actions are handled by the companion")
        if name == "end_presentation":
            return self.presentation.end(self.gui, value)
        if self.gui is None:
            raise RuntimeError(self.error or "Desktop input unavailable")
        config = settings or {}
        gui = self.gui
        if name in {"set_volume", "set_mute"}:
            return audio.execute(name, value)
        if name == "cursor_move":
            if not isinstance(value, (tuple, list)) or len(value) != 2:
                raise ValueError("Cursor position requires normalized x and y")
            x, y = (self._number(part) for part in value)
            if not (0 <= x <= 1 and 0 <= y <= 1):
                raise ValueError("Cursor position must be between 0 and 1")
            width, height = gui.size()
            # GestureRecognizer already applies speed, working-area scaling and
            # smoothing. Applying them twice produces drift and excessive lag.
            point = (x * (width - 1), y * (height - 1))
            # Leave actual corners reachable with a physical mouse for the fail-safe.
            gui.moveTo(round(max(2, min(width - 3, point[0]))), round(max(2, min(height - 3, point[1]))))
            self.last_cursor = point
        elif name == "scroll":
            amount = self._number(value, config.get("scroll_speed", 3))
            gui.scroll(max(-12, min(12, round(amount))))
        elif name == "drag_start":
            if not self.dragging:
                gui.mouseDown(button="left")
                self.dragging = True
        elif name == "drag_end":
            self.release_all()
        elif name == "left_click":
            gui.click()
        elif name == "double_click":
            gui.doubleClick(interval=0.10)
        elif name == "right_click":
            gui.click(button="right")
        elif name in {"volume_up", "volume_down"}:
            self._volume(1 if name == "volume_up" else -1, value)
        elif name == "zoom_in":
            gui.hotkey("ctrl", "+")
        elif name == "zoom_out":
            gui.hotkey("ctrl", "-")
        elif name == "browser_back":
            gui.hotkey("alt", "left")
        elif name == "browser_forward":
            gui.hotkey("alt", "right")
        elif name == "switch_window":
            gui.hotkey("alt", "tab")
        else:
            keys = {
                "previous_page": "pageup", "next_page": "pagedown", "media_play_pause": "playpause",
                "media_previous": "prevtrack", "media_next": "nexttrack", "confirm": "enter",
                "next_slide": "right", "previous_slide": "left", "start_presentation": "f5",
                "pause_presentation": "b",
            }
            gui.press(keys[name])
        return True

    def release_all(self) -> None:
        """Release only input owned by this controller, including at a fail-safe corner."""
        if self.dragging and self.gui is not None:
            old_failsafe = self.gui.FAILSAFE
            try:
                self.gui.FAILSAFE = False
                self.gui.mouseUp(button="left")
            finally:
                self.gui.FAILSAFE = old_failsafe
                self.dragging = False
        self.last_cursor = None

    def close(self) -> None:
        self.release_all()
