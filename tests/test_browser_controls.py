"""Browser mappings and controller regressions; production recognition is unchanged."""
import pytest
from backend.app import ControlSession
from gesture_engine.recognizer import DEFAULT_SETTINGS, GestureRecognizer
from system_controller.controller import SystemController
from shared.contracts import ACTIONS
from test_recognizer import hand


class InputRecorder:
    def __init__(self): self.calls = []
    def hotkey(self, *keys): self.calls.append(('hotkey', keys))
    def scroll(self, value): self.calls.append(('scroll', value))


@pytest.mark.parametrize('name,value,expected', [
    ('browser_back', None, ('hotkey', ('alt', 'left'))),
    ('browser_forward', None, ('hotkey', ('alt', 'right'))),
    ('zoom_in', None, ('hotkey', ('ctrl', '+'))),
    ('zoom_out', None, ('hotkey', ('ctrl', '-'))),
    ('scroll', 4, ('scroll', 4)), ('scroll', -4, ('scroll', -4)),
])
def test_browser_quick_actions_use_existing_input_integration(name, value, expected):
    gui = InputRecorder()
    controller = SystemController(gui)
    assert controller.execute(name, value)
    assert gui.calls == [expected]


def test_browser_actions_remain_gated_and_tab_commands_are_not_invented():
    gui = InputRecorder()
    session = ControlSession(SystemController(gui), GestureRecognizer())
    session.mode = 'browser'
    action = dict(name='browser_back')
    assert not session.dispatch(action)
    session.enabled = True
    assert not session.dispatch(action)
    session.test_mode, session.paused = False, True
    assert not session.dispatch(action)
    assert gui.calls == []
    session.paused = False
    assert session.dispatch(action)
    for unsupported in ('new_tab', 'close_tab', 'next_tab', 'previous_tab', 'refresh'):
        assert unsupported not in ACTIONS
        with pytest.raises(ValueError): session.dispatch(dict(name=unsupported))


@pytest.mark.parametrize('delta,action', [(-.24, 'browser_back'), (.24, 'browser_forward')])
def test_open_hand_browser_swipes_match_reference(delta, action):
    engine = GestureRecognizer()
    engine.update([hand()], 0, 'browser')
    engine.update([hand(dx=delta / 2)], .1, 'browser')
    assert engine.update([hand(dx=delta)], .2, 'browser')['action']['name'] == action


@pytest.mark.parametrize('delta,gesture', [(-.08, 'scroll_up'), (.08, 'scroll_down')])
def test_tucked_thumb_scroll_is_continuous_and_not_custom_remapped(delta, gesture):
    engine = GestureRecognizer()
    config = {**DEFAULT_SETTINGS, 'mappings': {gesture: 'browser_back'}}
    engine.update([hand('index_point')], 0, 'browser', config)
    engine.update([hand('index_point')], .2, 'browser', config)
    result = engine.update([hand('index_point', dy=delta)], .3, 'browser', config)
    assert result['gesture'] == gesture
    assert result['action']['name'] == 'scroll'
    assert (result['action']['value'] > 0) == (delta < 0)


def test_custom_browser_swipe_and_disabled_swipe_are_honored():
    engine = GestureRecognizer()
    config = {**DEFAULT_SETTINGS, 'mappings': {'swipe_left': 'zoom_out'}}
    engine.update([hand()], 0, 'browser', config)
    assert engine.update([hand(dx=-.24)], .2, 'browser', config)['action']['name'] == 'zoom_out'
    engine.reset()
    config['enabled_gestures'] = [g for g in DEFAULT_SETTINGS['enabled_gestures'] if g != 'swipe_left']
    engine.update([hand()], 0, 'browser', config)
    assert engine.update([hand(dx=-.24)], .2, 'browser', config)['action'] is None
