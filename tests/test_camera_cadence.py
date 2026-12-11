"""Replay existing gesture geometry at real webcam cadences; no hardware input."""
import math
import pytest
from gesture_engine import GestureRecognizer
from gesture_engine.recognizer import DEFAULT_SETTINGS
from test_recognizer import hand


@pytest.mark.parametrize('fps', [7.5, 8, 10, 15, 20])
@pytest.mark.parametrize('mode', ['mouse', 'browser'])
def test_two_valid_quick_pinches_are_one_double_click_at_camera_cadence(fps, mode):
    engine = GestureRecognizer()
    # Every pinch has at least .09 seconds of observed closed-hand samples.
    closed_samples = math.ceil(.09 * fps) + 1
    poses = ['pinch'] * closed_samples + ['index_point'] + ['pinch'] * closed_samples + ['index_point'] * math.ceil(fps)
    results = [engine.update([hand(pose)], i/fps, mode) for i, pose in enumerate(poses)]
    clicks = [r['action']['name'] for r in results if r['action'] and r['action']['name'] in ('left_click', 'double_click', 'drag_start')]
    assert clicks == ['double_click']


@pytest.mark.parametrize('mode,pose,left,right', [
    ('browser', 'open_palm', 'browser_back', 'browser_forward'),
    ('presentation', 'open_palm', 'previous_slide', 'next_slide'),
    ('media', 'two_fingers', 'media_previous', 'media_next'),
])
@pytest.mark.parametrize('fps', [7.5, 8, 15])
@pytest.mark.parametrize('direction', [-1, 1])
def test_whole_hand_swipes_at_camera_cadence(mode, pose, left, right, fps, direction):
    engine = GestureRecognizer()
    results = [engine.update([hand(pose, dx=direction*i*.12)], i/fps, mode) for i in range(3)]
    assert [r['action']['name'] for r in results if r['action']] == [left if direction < 0 else right]


@pytest.mark.parametrize('fps', [7.5, 8, 15])
def test_browser_open_finger_gap_contracts_to_zoom_out(fps):
    engine = GestureRecognizer()
    opened = hand()
    closed = hand()
    # Keep middle/ring/little extended, moving thumb toward index.
    closed['landmarks'][4] = {**closed['landmarks'][8], 'x': closed['landmarks'][8]['x']-.08}
    engine.update([opened], 0, 'browser')
    result = engine.update([closed], 2/fps, 'browser')
    assert result['action']['name'] == 'zoom_out'


def test_single_noisy_pinch_frame_does_not_bypass_stabilization():
    engine = GestureRecognizer()
    results = [engine.update([hand(pose)], i/8, 'mouse') for i, pose in enumerate(['index_point','pinch']+['index_point']*8)]
    assert not any(r['action'] and r['action']['name'] in ('left_click','double_click','drag_start') for r in results)


def test_slow_separate_pinches_remain_separate_at_low_frame_rate():
    engine = GestureRecognizer()
    poses = ['pinch']*2 + ['index_point']*7 + ['pinch']*2 + ['index_point']*7
    results = [engine.update([hand(pose)], i/8, 'mouse', {**DEFAULT_SETTINGS, 'cooldown_ms': 200}) for i, pose in enumerate(poses)]
    assert [r['action']['name'] for r in results if r['action'] and r['action']['name'] in ('left_click','double_click')] == ['left_click','left_click']


def test_later_frame_stall_does_not_extend_a_pending_click_deadline():
    engine = GestureRecognizer()
    for time, pose in [(0,'pinch'),(.125,'pinch'),(.25,'index_point'),(.5,'index_point')]:
        assert engine.update([hand(pose)], time, 'mouse')['action'] is None
    assert engine.update([hand('index_point')], .65, 'mouse')['action']['name'] == 'left_click'


def test_low_frame_rate_double_pinch_still_honors_disabled_gesture():
    engine = GestureRecognizer()
    cfg = {**DEFAULT_SETTINGS, 'cooldown_ms':200, 'enabled_gestures':[g for g in DEFAULT_SETTINGS['enabled_gestures'] if g!='double_pinch']}
    poses = ['pinch','pinch','index_point','pinch','pinch']+['index_point']*8
    results = [engine.update([hand(pose)], i/8, 'mouse', cfg) for i,pose in enumerate(poses)]
    assert [r['action']['name'] for r in results if r['action'] and r['action']['name'] in ('left_click','double_click')] == ['left_click','left_click']


def test_low_frame_rate_double_pinch_retains_custom_mapping():
    engine = GestureRecognizer()
    cfg = {**DEFAULT_SETTINGS, 'mappings':{'double_pinch':'confirm'}}
    poses = ['pinch','pinch','index_point','pinch','pinch']+['index_point']*8
    results = [engine.update([hand(pose)], i/8, 'mouse', cfg) for i,pose in enumerate(poses)]
    assert [r['action']['name'] for r in results if r['action'] and r['action']['name'] != 'cursor_move'] == ['confirm']


def test_hand_loss_cancels_low_frame_rate_pending_click():
    engine = GestureRecognizer()
    for i,pose in enumerate(['pinch','pinch','index_point']):
        engine.update([hand(pose)], i/8, 'mouse')
    assert engine.update([], .375, 'mouse')['action'] is None
    results = [engine.update([hand('index_point')], time, 'mouse') for time in (.5,.625,.75)]
    assert not any(r['action'] and r['action']['name'] in ('left_click','double_click') for r in results)
