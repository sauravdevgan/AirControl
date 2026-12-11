from contextlib import contextmanager
from types import SimpleNamespace as NS

import pytest

from backend.app import ControlSession
from shared.contracts import ACTIONS
from system_controller.presentation import PresentationBridge


class Items:
    def __init__(self, values): self.values = values
    @property
    def Count(self): return len(self.values)
    def Item(self, i): return self.values[i - 1]


def rig(current=2, total=5, windows=1):
    deck = NS(Name='Example.pptx', Slides=NS(Count=total))
    calls = []
    shows = [NS(Active=-1 if i == 0 else 0, View=NS(Slide=NS(SlideIndex=current, Parent=deck), Exit=lambda: calls.append('exit'))) for i in range(windows)]
    app = NS(SlideShowWindows=Items(shows), Presentations=Items([deck]), ActivePresentation=deck)
    @contextmanager
    def factory(): yield app
    window = dict(hwnd=10, process='powerpnt.exe', title='Example')
    bridge = PresentationBridge(factory, lambda: window, supported=True)
    return bridge, app, calls, window


def test_real_reported_deck_position_updates_and_never_counts_commands():
    bridge, app, _, _ = rig()
    assert bridge.status()['current_slide'] == 2
    assert bridge.status()['total_slides'] == 5
    assert bridge.status()['progress'] == 40
    app.SlideShowWindows.Item(1).View.Slide.SlideIndex = 4
    assert bridge.status()['progress'] == 80
    app.SlideShowWindows.Item(1).View.Slide.SlideIndex = 1
    assert bridge.status()['progress'] == 20  # Reordered/custom deck position, not completion.


def test_editing_closed_invalid_and_busy_clear_counts():
    bridge, app, _, _ = rig(windows=0)
    assert bridge.status()['state'] == 'editing'
    assert bridge.status()['current_slide'] is None
    assert bridge.status()['progress'] is None
    app.Presentations.values.clear()
    assert bridge.status()['total_slides'] is None
    invalid, *_ = rig(current=8)
    assert invalid.status()['current_slide'] is None
    bridge.lock.acquire()
    try: assert bridge.status()['total_slides'] is None
    finally: bridge.lock.release()


def test_powerpoint_exit_is_targeted_without_escape():
    bridge, _, calls, _ = rig()
    assert bridge.end(None)
    assert calls == ['exit']


def test_explicit_powerpoint_end_never_sends_escape_to_foreground_browser():
    bridge, _, calls, window = rig()
    window.update(process='chrome.exe', title='An unrelated browser tab')
    assert bridge.status()['provider'] == 'powerpoint'
    assert bridge.end(NS(press=lambda _: pytest.fail('Unexpected browser input')), 1)
    assert calls == ['exit']


def test_browser_end_never_falls_back_to_another_powerpoint_show():
    bridge, _, calls, _ = rig()
    with pytest.raises(RuntimeError, match='Focus your browser'): bridge.end(None, 2)
    with pytest.raises(ValueError): bridge.end(None, 99)
    assert calls == []


def test_multiple_shows_require_foreground_target():
    bridge, _, calls, window = rig(windows=2)
    window['process'] = 'notepad.exe'
    assert bridge.status()['can_end'] is False
    with pytest.raises(RuntimeError, match='unambiguous'): bridge.end(None)
    assert calls == []
    window['process'] = 'powerpnt.exe'
    assert bridge.end(None)
    assert calls == ['exit']


def test_browser_has_no_invented_numbers_and_only_sends_escape():
    bridge, _, calls, window = rig(windows=0)
    window.update(process='chrome.exe', title='Example - Google Slides')
    status = bridge.status()
    assert status['provider'] == 'browser'
    assert status['current_slide'] is status['total_slides'] is status['progress'] is None
    keys = []
    assert bridge.end(NS(press=keys.append))
    assert keys == ['esc']
    assert calls == []


def test_browser_focus_race_cancels_escape():
    bridge, *_ = rig()
    windows = iter([dict(hwnd=1, process='chrome.exe', title='Deck'), dict(hwnd=2, process='notepad.exe', title='Notes')])
    bridge.window_factory = lambda: next(windows)
    with pytest.raises(RuntimeError, match='changed'): bridge.end(NS(press=lambda _: pytest.fail('Unexpected key')))


def test_end_respects_disabled_test_paused_and_mode_gates():
    assert 'end_presentation' in ACTIONS
    calls = []
    controller = NS(execute=lambda *args: calls.append(args) or True)
    session = ControlSession(controller, NS())
    session.mode = 'presentation'
    action = dict(name='end_presentation')
    assert session.dispatch(action) is False
    session.enabled = True
    assert session.dispatch(action) is False
    session.test_mode = False
    session.paused = True
    assert session.dispatch(action) is False
    session.paused = False
    assert session.dispatch(action) is True
    session.mode = 'mouse'
    with pytest.raises(ValueError): session.dispatch(action)
    assert len(calls) == 1


def test_office_errors_and_unsupported_platform_do_not_return_stale_data():
    @contextmanager
    def failed(): raise OSError('COM unavailable'); yield
    bridge = PresentationBridge(failed, lambda: {}, supported=True)
    assert bridge.status()['total_slides'] is None
    with pytest.raises(RuntimeError): bridge.end(None)
    bridge.supported = False
    assert bridge.status()['provider'] is None
    with pytest.raises(RuntimeError): bridge.end(None)
