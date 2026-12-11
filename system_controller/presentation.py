"""Verified desktop presentation state. Never estimates slides from key presses."""
from contextlib import contextmanager
import platform
import threading
import time


def unavailable(reason):
    return dict(provider=None, state="unavailable", name=None, current_slide=None,
                total_slides=None, progress=None, can_end=False, reason=reason)


@contextmanager
def powerpoint():
    import pythoncom
    import win32com.client
    pythoncom.CoInitialize()
    try:
        # Attach only; polling must never launch Office or open a document.
        try:
            app = win32com.client.GetActiveObject("PowerPoint.Application")
        except pythoncom.com_error:
            app = None
        yield app
    finally:
        pythoncom.CoUninitialize()


def foreground():
    import win32api
    import win32gui
    import win32process
    hwnd = win32gui.GetForegroundWindow()
    _, pid = win32process.GetWindowThreadProcessId(hwnd)
    handle = win32api.OpenProcess(0x410, False, pid)
    try:
        process = win32process.GetModuleFileNameEx(handle, 0).replace('\\', '/').split('/')[-1].lower()
    finally:
        handle.Close()
    return dict(hwnd=hwnd, process=process, title=win32gui.GetWindowText(hwnd))


def is_browser(window):
    return window.get('process') in {'chrome.exe', 'msedge.exe', 'firefox.exe', 'brave.exe', 'opera.exe'} and 'aircontrol' not in window.get('title', '').lower()


def choose_show(app, window):
    shows = app.SlideShowWindows
    count = int(shows.Count)
    if count == 1:
        return shows.Item(1)
    if window.get('process') == 'powerpnt.exe':
        active = [shows.Item(i) for i in range(1, count + 1) if shows.Item(i).Active == -1]
        if len(active) == 1:
            return active[0]
    return None


class PresentationBridge:
    def __init__(self, app_factory=powerpoint, window_factory=foreground, supported=None):
        self.app_factory = app_factory
        self.window_factory = window_factory
        self.supported = platform.system() == 'Windows' if supported is None else supported
        self.lock = threading.Lock()

    def _window(self):
        try:
            return self.window_factory()
        except Exception:
            return {}

    def status(self):
        result = unavailable('Presentation telemetry requires the Windows companion.')
        if self.supported and self.lock.acquire(blocking=False):
            try:
                result = self._status()
            except Exception:
                # Office can reject calls while modal, closing, or disconnected.
                result = unavailable('PowerPoint is busy or unavailable. Slide information will refresh automatically.')
            finally:
                self.lock.release()
        elif self.supported:
            result = unavailable('Presentation application is busy. Waiting for a fresh reading.')
        return {**result, 'timestamp': time.time() * 1000}

    def _status(self):
        window = self._window()
        with self.app_factory() as app:
            # A running PowerPoint show is an explicit, inspectable target even
            # while AirControl (or another application) has keyboard focus.
            if (app is None or int(app.SlideShowWindows.Count) == 0) and is_browser(window):
                return {**unavailable('Browser slide counts and progress are not exposed by the keyboard integration. End sends Escape to the focused browser; the presentation must support Escape.'),
                        'provider': 'browser', 'name': window.get('title'), 'state': 'unsupported', 'can_end': True}
            if app is None:
                return unavailable('No PowerPoint session detected. Browser presentations support foreground keyboard commands, but do not expose slide counts here.')
            show = choose_show(app, window)
            if show is None and int(app.SlideShowWindows.Count) > 1:
                return unavailable('Multiple PowerPoint shows are open. Focus the show you want to control.')
            if show is not None:
                slide = show.View.Slide
                deck = slide.Parent  # Correct even for an embedded presentation.
                current, total = int(slide.SlideIndex), int(deck.Slides.Count)
                if not 1 <= current <= total:
                    return unavailable('PowerPoint has not reported a valid slide position yet.')
                return dict(provider='powerpoint', state='presenting', name=str(deck.Name),
                            current_slide=current, total_slides=total,
                            progress=round(current / total * 100, 1), can_end=True,
                            reason='Deck position, including hidden slides. Custom shows may visit slides in a different order.')
            if int(app.Presentations.Count) == 0:
                return unavailable('PowerPoint is open without a presentation.')
            deck = app.ActivePresentation
            return dict(provider='powerpoint', state='editing', name=str(deck.Name), current_slide=None,
                        total_slides=int(deck.Slides.Count), progress=None, can_end=False,
                        reason='PowerPoint is in editing mode. Start a slide show for live slide position.')

    def end(self, gui, target=None):
        if target not in (None, 1, 2) or isinstance(target, bool):
            raise ValueError('End target must be PowerPoint (1) or foreground browser (2).')
        if not self.supported:
            raise RuntimeError('Remote End requires the Windows companion.')
        if not self.lock.acquire(blocking=False):
            raise RuntimeError('Presentation application is busy. Try End again.')
        try:
            window = self._window()
            if target != 1 and is_browser(window):
                # Recheck immediately before injecting Escape; never send it to
                # an unrelated window if focus changed during validation.
                if self._window() != window:
                    raise RuntimeError('The foreground window changed. Focus your presentation and try End again.')
                if gui is None:
                    raise RuntimeError('Desktop keyboard input is unavailable.')
                gui.press('esc')
                return True
            if target == 2:
                raise RuntimeError('Focus your browser presentation before End is sent.')
            with self.app_factory() as app:
                if app is None:
                    raise RuntimeError('No PowerPoint show detected. For browser presentations, focus the presentation before End is sent.')
                show = choose_show(app, window)
                if show is None:
                    raise RuntimeError('No unambiguous PowerPoint show to end. Start or focus the intended slide show.')
                show.View.Exit()
                return True
        except RuntimeError:
            raise
        except Exception as exc:
            raise RuntimeError('PowerPoint could not end the show. Close any Office dialog and try again.') from exc
        finally:
            self.lock.release()
