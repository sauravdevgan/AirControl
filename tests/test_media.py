"""Media transport, audio boundaries and the mappings displayed by the media page."""
from contextlib import contextmanager

import pytest

from system_controller import audio
from system_controller.controller import SystemController
from shared.contracts import Settings
from backend.app import ControlSession
from gesture_engine.recognizer import GestureRecognizer
from test_recognizer import hand


class Device:
    FriendlyName = "Test output"
    def __init__(self):
        self.EndpointVolume = self
        self.level, self.muted = .38, False
    def GetMasterVolumeLevelScalar(self): return self.level
    def GetMute(self): return int(self.muted)
    def SetMasterVolumeLevelScalar(self, level, _): self.level = level
    def SetMute(self, muted, _): self.muted = bool(muted)


@pytest.fixture
def device(monkeypatch):
    result = Device()
    @contextmanager
    def factory(): yield result
    monkeypatch.setattr(audio, 'output_device', factory)
    return result


def test_audio_reads_system_state_and_preserves_volume_when_muting(device):
    assert audio.status() == dict(volume=38, muted=False, device='Test output', error=None)
    for value in (0, 59, 100):
        audio.execute('set_volume', value)
        assert audio.status()['volume'] == value
    audio.execute('set_mute', 1)
    assert audio.status()['muted'] is True
    assert device.level == 1
    audio.execute('set_mute', 0)
    assert audio.status()['muted'] is False
    assert device.level == 1


@pytest.mark.parametrize('action,value', [('set_volume', -1), ('set_volume', 101), ('set_volume', float('nan')), ('set_volume', True), ('set_volume', None), ('set_mute', 2), ('set_mute', '1'), ('unknown', 1)])
def test_invalid_audio_commands_never_modify_output(device, action, value):
    with pytest.raises(ValueError): audio.execute(action, value)
    assert device.level == .38 and device.muted is False


def test_audio_failure_clears_readings_and_reports_write_failure(monkeypatch, device):
    @contextmanager
    def broken():
        raise OSError('Output disconnected')
        yield
    monkeypatch.setattr(audio, 'output_device', broken)
    result = audio.status()
    assert result['volume'] is None and result['muted'] is None and result['device'] is None
    assert result['error']
    with pytest.raises(RuntimeError): audio.execute('set_volume', 25)
    assert device.level == .38


def test_media_keys_and_audio_controls_use_real_controller_paths(device):
    class Gui:
        def __init__(self): self.keys = []
        def press(self, key): self.keys.append(key)
    gui = Gui()
    controller = SystemController(gui)
    for action in ('media_play_pause', 'media_previous', 'media_next'):
        assert controller.execute(action)
    assert gui.keys == ['playpause', 'prevtrack', 'nexttrack']
    assert controller.execute('set_volume', 23)
    assert controller.execute('set_mute', 1)
    assert controller.audio_status()['volume'] == 23
    assert controller.audio_status()['muted'] is True


def test_audio_commands_respect_armed_test_paused_and_mode_gates(device):
    controller = SystemController(object())
    session = ControlSession(controller, GestureRecognizer())
    session.mode = 'media'
    action = dict(name='set_volume', value=70)
    assert not session.dispatch(action)
    session.enabled = True
    assert not session.dispatch(action)
    session.test_mode, session.paused = False, True
    assert not session.dispatch(action)
    assert device.level == .38
    session.paused = False
    assert session.dispatch(action) and device.level == .7
    for mode in ('mouse', 'browser', 'reading', 'presentation'):
        session.mode = mode
        with pytest.raises(ValueError): session.dispatch(action)
    with pytest.raises(ValueError): Settings(mappings={'open_palm': 'set_mute'})


@pytest.mark.parametrize('pose,delta,action', [('two_fingers', -.24, 'media_previous'), ('two_fingers', .24, 'media_next'), ('open_palm', -.24, 'media_previous'), ('open_palm', .24, 'media_next')])
def test_media_reference_swipes_match_engine(pose, delta, action):
    engine = GestureRecognizer()
    engine.update([hand(pose)], 0, 'media')
    engine.update([hand(pose, dx=delta / 2)], .1, 'media')
    result = engine.update([hand(pose, dx=delta)], .2, 'media')
    assert result['action']['name'] == action


def test_media_palm_toggles_once_and_stationary_fist_pauses():
    engine = GestureRecognizer()
    engine.update([hand('open_palm')], 0, 'media')
    assert engine.update([hand('open_palm')], .7, 'media')['action']['name'] == 'media_play_pause'
    for timestamp in (1.0, 1.4, 1.8):
        assert engine.update([hand('open_palm')], timestamp, 'media')['action'] is None
    engine.reset()
    engine.update([hand('closed_fist')], 0, 'media')
    engine.update([hand('closed_fist')], .5, 'media')
    assert engine.update([hand('closed_fist')], 1, 'media')['action']['name'] == 'pause'
