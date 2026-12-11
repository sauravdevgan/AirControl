"""Temporal landmark regressions, without camera or desktop input."""
import math

import pytest

from gesture_engine.recognizer import GestureRecognizer, DEFAULT_SETTINGS
from gesture_engine.expansion_zoom import TIP_IDS, PALM_IDS
from test_recognizer import hand


def flower(openness, scale=1, offset=0, fixed_tip=None):
    sample = hand()
    points = sample["landmarks"]
    centre = {axis: sum(points[i][axis] for i in PALM_IDS) / 5 for axis in ("x", "y")}
    for n, tip in enumerate(TIP_IDS):
        progress = 0 if tip == fixed_tip else openness
        for axis, delta in (("x", .012 * math.cos(n * 2 * math.pi / 5)), ("y", .012 * math.sin(n * 2 * math.pi / 5))):
            bud = centre[axis] + delta
            points[tip][axis] = bud + progress * (points[tip][axis] - bud)
    for point in points:
        for axis in ("x", "y"):
            point[axis] = .5 + (point[axis] - .5) * scale + offset
    return sample


def run_flower(values, settings=None, **geometry):
    engine = GestureRecognizer()
    results = [engine.update([flower(value, **geometry)], i / 15, "reading", settings) for i, value in enumerate(values)]
    return [r["action"] for r in results if r["action"]]


OPENING = [0] * 5 + [i / 15 for i in range(1, 16)] + [1] * 10


def test_expansion_is_proportional_and_only_increases_zoom():
    small = run_flower([0] * 5 + [.1, .2, .3, .4] + [.4] * 8)
    large = run_flower(OPENING)
    assert len(large) > 3
    assert all(a["name"] == "zoom_in" and 0 < a["value"] <= .12 for a in large)
    assert sum(a["value"] for a in large) > sum(a["value"] for a in small) + .2


def test_closing_keeps_zoom_and_does_not_trigger_pinch_or_pause():
    opening_actions = run_flower(OPENING)
    full_actions = run_flower(OPENING + [1 - i / 15 for i in range(1, 16)] + [0] * 30)
    assert full_actions == opening_actions


@pytest.mark.parametrize("tip", TIP_IDS)
def test_every_fingertip_must_expand(tip):
    assert run_flower(OPENING, fixed_tip=tip) == []


def test_open_palm_without_compact_start_does_not_zoom():
    assert run_flower([1] * 25) == []


def test_stationary_hand_and_small_jitter_do_not_accumulate_zoom():
    assert run_flower([.01, .02, 0, .01] * 15) == []
    actions = run_flower(OPENING)
    jitter = run_flower(OPENING + [1, .997, 1, .999] * 20)
    assert abs(sum(a.get("value", 0) for a in jitter) - sum(a["value"] for a in actions)) < .02


def test_expansion_is_normalized_for_hand_size_and_translation():
    normal = run_flower(OPENING)
    transformed = run_flower(OPENING, scale=.7, offset=.08)
    assert sum(a["value"] for a in transformed) == pytest.approx(sum(a["value"] for a in normal))


def test_closing_and_reforming_bud_allows_another_expansion():
    once = run_flower(OPENING)
    twice = run_flower(OPENING + [1 - i / 15 for i in range(1, 16)] + OPENING)
    assert sum(a["value"] for a in twice) > sum(a["value"] for a in once) * 1.8


def test_tracking_loss_cancels_armed_expansion():
    engine = GestureRecognizer()
    for i in range(5):
        engine.update([flower(0)], i / 15, "reading")
    engine.update([], .35, "reading")
    assert engine.update([flower(1)], .4, "reading")["action"] is None


def test_expansion_cannot_be_remapped_to_zoom_out():
    actions = run_flower(OPENING, {**DEFAULT_SETTINGS, "mappings": {"five_finger_expansion": "zoom_out"}})
    assert actions and all(a["name"] == "zoom_in" for a in actions)


def test_deliberate_pinch_after_full_expansion_can_zoom_out():
    engine = GestureRecognizer()
    for i, value in enumerate(OPENING):
        engine.update([flower(value)], i / 15, "reading")
    pinch = hand()
    pinch["landmarks"][4] = {**pinch["landmarks"][8], "x": pinch["landmarks"][8]["x"] + .01}
    results = [engine.update([pinch], 2.1 + i * .1, "reading") for i in range(5)]
    assert [r["action"]["name"] for r in results if r["action"]] == ["zoom_out"]


def test_navigation_pose_releases_expansion_closing_state():
    engine = GestureRecognizer()
    sequence = OPENING + [1 - i / 15 for i in range(1, 9)]
    for i, value in enumerate(sequence):
        engine.update([flower(value)], i / 15, "reading")
    for i in range(5):
        engine.update([hand("three_fingers")], 3 + i * .1, "reading")
    result = engine.update([hand("three_fingers", dx=-.2)], 3.6, "reading")
    assert result["action"]["name"] == "next_page"


def test_disabled_expansion_emits_no_expansion_zoom():
    settings = {**DEFAULT_SETTINGS, "enabled_gestures": ["pinch"]}
    actions = run_flower(OPENING, settings)
    assert not any(a["name"] == "zoom_in" for a in actions)
