"""Geometric fixtures exercise state behavior; never used for live tracking."""

import math
import unittest

from gesture_engine.recognizer import DEFAULT_SETTINGS, GestureRecognizer, _features
from gesture_engine.tracker import _jpeg_dimensions


def hand(pose="open_palm", dx=0, dy=0, confidence=.98):
    pts = [{"x": .5, "y": .85, "z": 0} for _ in range(21)]
    pts[1] = {"x": .4, "y": .78, "z": 0}
    pts[2] = {"x": .35, "y": .72, "z": 0}
    pts[3] = {"x": .28, "y": .66, "z": 0}
    pts[4] = {"x": .21, "y": .60, "z": 0}
    extensions = {
        "open_palm": (1, 1, 1, 1), "index_point": (1, 0, 0, 0),
        "two_fingers": (1, 1, 0, 0), "three_fingers": (1, 1, 1, 0),
        "closed_fist": (0, 0, 0, 0), "thumbs_up": (0, 0, 0, 0), "pinch": (0, 0, 0, 0),
    }[pose]
    for x, mcp, extended in zip((.38, .48, .58, .68), (5, 9, 13, 17), extensions):
        for offset, y in enumerate((.65, .51, .39, .25) if extended else (.65, .58, .65, .74)):
            pts[mcp + offset] = {"x": x, "y": y, "z": 0}
    if pose != "open_palm":
        pts[3] = {"x": .40, "y": .73, "z": 0}
        pts[4] = {"x": .43, "y": .74, "z": 0}
    if pose == "thumbs_up":
        pts[3] = {"x": .32, "y": .54, "z": 0}
        pts[4] = {"x": .29, "y": .38, "z": 0}
    if pose == "pinch":
        pts[6] = {"x": .38, "y": .43, "z": 0}
        pts[7] = {"x": .39, "y": .50, "z": 0}
        pts[8] = {"x": .40, "y": .58, "z": 0}
        pts[4] = {"x": .41, "y": .58, "z": 0}
    for p in pts:
        p["x"] += dx
        p["y"] += dy
    return {"landmarks": pts, "handedness": "Right", "confidence": confidence}


class RecognitionTests(unittest.TestCase):
    def setUp(self):
        self.engine = GestureRecognizer()

    def frame(self, time, pose="open_palm", mode="mouse", **kwargs):
        return self.engine.update([hand(pose, **kwargs)], time, mode, DEFAULT_SETTINGS)

    def test_reading_two_fingers_swipe_pans_not_pages_or_media(self):
        self.frame(0, "two_fingers", mode="reading")
        result = self.frame(.25, "two_fingers", mode="reading", dx=-.16)
        self.assertEqual(result["action"]["name"], "scroll_horizontal")
        self.assertLess(result["action"]["value"], 0)

    def test_reading_two_finger_hold_keeps_reading_mode(self):
        # Continuous frames must cross the dwell threshold without triggering
        # the separate tracking-gap reset (which would hide this regression).
        for time in (0, .2, .4, .6, .8, 1, 1.2, 1.4, 1.6, 1.8):
            self.assertIsNone(self.frame(time, "two_fingers", mode="reading")["action"])

    def test_reading_three_fingers_turn_pages_in_both_directions(self):
        for direction, action in ((-1, "next_page"), (1, "previous_page")):
            self.engine.reset()
            self.frame(0, "three_fingers", "reading")
            self.assertEqual(self.frame(.25, "three_fingers", "reading", dx=direction * .17)["action"]["name"], action)

    def test_reading_three_finger_hold_does_not_consume_page_cooldown(self):
        for t in (0, .2, .4, .6, .8, 1):
            self.assertIsNone(self.frame(t, "three_fingers", "reading")["action"])
        self.assertEqual(self.frame(1.2, "three_fingers", "reading", dx=-.18)["action"]["name"], "next_page")

    def test_reading_two_finger_pan_never_turns_page_after_cooldown(self):
        actions = [self.frame(i * .1, "two_fingers", "reading", dx=.04 * i)["action"] for i in range(14)]
        self.assertTrue(any(actions))
        self.assertTrue(all(a["name"] == "scroll_horizontal" and a["value"] > 0 for a in actions if a))

    def test_switching_from_two_to_three_fingers_requires_fresh_motion(self):
        self.frame(0, "two_fingers", "reading")
        self.frame(.1, "two_fingers", "reading", dx=-.06)
        self.assertIsNone(self.frame(.2, "three_fingers", "reading", dx=-.18)["action"])
        self.assertEqual(self.frame(.4, "three_fingers", "reading", dx=-.35)["action"]["name"], "next_page")

    def test_reading_palm_gives_time_to_swipe_before_pausing(self):
        self.frame(0, mode="reading")
        self.assertIsNone(self.frame(.7, mode="reading")["action"])
        self.frame(1.1, mode="reading")
        self.assertIsNone(self.frame(1.6, mode="reading")["action"])

    def test_reading_palm_pause_is_opt_in(self):
        cfg = {**DEFAULT_SETTINGS, "reading_palm_pause": True}
        for t in (0, .4, .8, 1.2):
            self.assertIsNone(self.engine.update([hand()], t, "reading", cfg)["action"])
        self.assertEqual(self.engine.update([hand()], 1.6, "reading", cfg)["action"]["name"], "pause")

    def test_reading_brief_fist_does_not_pause(self):
        self.frame(0, "closed_fist", mode="reading")
        self.assertIsNone(self.frame(.5, "closed_fist", mode="reading")["action"])

    def test_reading_swipe_survives_pose_flicker(self):
        self.frame(0, "open_palm", mode="reading")
        self.frame(.08, "three_fingers", mode="reading", dx=-.05)
        result = self.frame(.18, "open_palm", mode="reading", dx=-.16)
        self.assertEqual(result["action"]["name"], "next_page")

    def test_reading_swipe_survives_one_missing_frame(self):
        self.frame(0, mode="reading")
        self.frame(.08, mode="reading", dx=-.05)
        self.assertIsNone(self.engine.update([], .14, "reading")["action"])
        result = self.frame(.22, mode="reading", dx=-.17)
        self.assertEqual(result["action"]["name"], "next_page")

    def test_reading_swipe_does_not_bridge_long_tracking_loss(self):
        self.frame(0, mode="reading")
        self.engine.update([], .1, "reading")
        self.assertIsNone(self.frame(.5, mode="reading", dx=-.3)["action"])

    def test_reading_slow_swipe_after_rest(self):
        for t in (0, .2, .4, .6):
            self.frame(t, mode="reading")
        actions = [self.frame(.7 + i * .1, mode="reading", dx=-i * .017)["action"] for i in range(10)]
        self.assertEqual([a["name"] for a in actions if a], ["next_page"])

    def test_reading_swipe_with_both_index_fingers(self):
        for t, dx in ((0, 0), (.1, -.05), (.25, -.17)):
            right, left = hand("index_point", dx=dx), hand("index_point", dx=dx+.2)
            left["handedness"] = "Left"
            result = self.engine.update([right, left], t, "reading")
        self.assertEqual(result["action"]["name"], "scroll_horizontal")

    def test_brief_reading_pinch_zooms_out_only(self):
        self.frame(0, "pinch", mode="reading")
        self.frame(.1, "pinch", mode="reading")
        opened = hand("pinch")
        opened["landmarks"][8]["x"] += .15
        self.assertEqual(self.engine.update([opened], .2, "reading")["action"]["name"], "zoom_out")

    def test_reading_swipe_can_pivot_at_wrist(self):
        self.frame(0, "three_fingers", mode="reading")
        moved = hand("three_fingers")
        for index in range(5, 21):
            moved["landmarks"][index]["x"] -= .22
        result = self.engine.update([moved], .25, "reading", DEFAULT_SETTINGS)
        self.assertEqual(result["action"]["name"], "next_page")

    def test_pose_geometry(self):
        for pose in ("open_palm", "index_point", "two_fingers", "three_fingers", "closed_fist", "thumbs_up"):
            self.assertEqual(_features(hand(pose)["landmarks"])[0], pose)

    def test_palm_requires_dwell_and_does_not_repeat(self):
        self.assertIsNone(self.frame(0)["action"])
        self.frame(.3)
        result = self.frame(.7)
        self.assertEqual(result["action"]["name"], "activate")
        self.frame(1)
        self.assertIsNone(self.frame(1.4)["action"])

    def test_fist_is_not_misidentified_as_pinch(self):
        self.frame(0, "closed_fist")
        result = self.frame(.5, "closed_fist")
        self.assertEqual(result["gesture"], "closed_fist")
        self.assertEqual(result["action"]["name"], "pause")

    def test_short_pinch_waits_for_double_click_window(self):
        self.frame(0, "pinch")
        self.frame(.15, "pinch")
        self.assertIsNone(self.frame(.2)["action"])
        self.assertIsNone(self.frame(.4)["action"])
        self.assertEqual(self.frame(.57)["action"]["name"], "left_click")

    def test_double_pinch_emits_one_double_not_three_clicks(self):
        results = [self.frame(0, "pinch"), self.frame(.10, "pinch"), self.frame(.15),
                   self.frame(.22, "pinch"), self.frame(.33, "pinch"), self.frame(.4), self.frame(.6)]
        self.assertEqual([r["action"]["name"] for r in results if r["action"]], ["double_click"])

    def test_slow_second_pinch_does_not_swallow_first_click(self):
        cfg = {**DEFAULT_SETTINGS, "cooldown_ms": 200}
        frames = [(0, "pinch"), (.10, "pinch"), (.15, "open_palm"),
                  (.35, "pinch"), (.48, "pinch"), (.52, "pinch"),
                  (.6, "open_palm"), (.8, "open_palm"), (.97, "open_palm")]
        results = [self.engine.update([hand(pose)], time, "mouse", cfg) for time, pose in frames]
        self.assertEqual([r["action"]["name"] for r in results if r["action"]], ["left_click", "left_click"])

    def test_single_click_has_no_double_window_if_double_pinch_disabled(self):
        cfg = {**DEFAULT_SETTINGS, "enabled_gestures": [g for g in DEFAULT_SETTINGS["enabled_gestures"] if g != "double_pinch"]}
        self.engine.update([hand("pinch")], 0, "mouse", cfg)
        self.engine.update([hand("pinch")], .12, "mouse", cfg)
        result = self.engine.update([hand()], .2, "mouse", cfg)
        self.assertEqual(result["action"]["name"], "left_click")

    def test_hold_drag_moves_and_releases_on_hand_loss(self):
        self.frame(0, "pinch")
        self.frame(.2, "pinch")
        self.assertEqual(self.frame(.55, "pinch")["action"]["name"], "drag_start")
        self.assertEqual(self.frame(.65, "pinch", dx=.1)["action"]["name"], "cursor_move")
        self.assertEqual(self.engine.update([], .7)["action"]["name"], "drag_end")
        self.assertIsNone(self.engine.update([], .8)["action"])

    def test_low_confidence_cancels_pending_click(self):
        self.frame(0, "pinch")
        self.frame(.15, "pinch")
        self.frame(.2)
        self.frame(.3, confidence=.3)
        self.assertIsNone(self.frame(.6)["action"])

    def test_swipe_direction_changes_with_reading_mode(self):
        self.frame(0, mode="reading")
        self.frame(.1, mode="reading", dx=-.10)
        result = self.frame(.25, mode="reading", dx=-.25)
        self.assertEqual(result["gesture"], "swipe_left")
        self.assertEqual(result["action"]["name"], "next_page")

    def test_cooldown_blocks_repeated_swipes(self):
        self.frame(0)
        self.frame(.15, dx=.25)
        self.frame(.2)
        self.assertIsNone(self.frame(.4, dx=.3)["action"])

    def test_disabled_gesture_cannot_execute(self):
        cfg = {**DEFAULT_SETTINGS, "enabled_gestures": []}
        for time in (0, .3, .7):
            self.assertIsNone(self.engine.update([hand()], time, "mouse", cfg)["action"])

    def test_custom_mapping_on_stable_pose(self):
        cfg = {**DEFAULT_SETTINGS, "mappings": {"three_fingers": "switch_window"}}
        self.engine.update([hand("three_fingers")], 0, "mouse", cfg)
        result = self.engine.update([hand("three_fingers")], .5, "mouse", cfg)
        self.assertEqual(result["action"]["name"], "switch_window")

    def test_reading_hold_zooms_out_once_without_confirm_or_drag(self):
        results = [self.frame(t, "pinch", "reading") for t in (0, .2, .4, .7)]
        self.assertEqual([r["action"]["name"] for r in results if r["action"]], ["zoom_out"])

    def test_reading_double_pinch_zooms_out_once(self):
        frames = [(0, "pinch"), (.1, "pinch"), (.15, "open_palm"),
                  (.25, "pinch"), (.36, "pinch"), (.4, "open_palm"), (.6, "open_palm")]
        results = [self.frame(t, pose, "reading") for t, pose in frames]
        actions = [r for r in results if r["action"]]
        self.assertEqual([(r["gesture"], r["action"]["name"]) for r in actions], [("pinch", "zoom_out")])

    def test_reading_single_pinch_zooms_out_without_click(self):
        frames = [(0, "pinch"), (.1, "pinch"), (.15, "open_palm"), (.4, "open_palm"), (.7, "open_palm")]
        actions = [self.frame(t, pose, "reading")["action"] for t, pose in frames]
        self.assertEqual([a["name"] for a in actions if a], ["zoom_out"])

    def test_reading_separate_pinches_zoom_out_each_time(self):
        frames = [(0, "pinch"), (.1, "pinch"), (.15, "open_palm"), (.4, "open_palm"),
                  (.7, "pinch"), (.8, "pinch"), (.85, "open_palm")]
        actions = [self.frame(t, pose, "reading")["action"] for t, pose in frames]
        self.assertEqual([a["name"] for a in actions if a], ["zoom_out", "zoom_out"])

    def test_reading_disabled_pinch_does_not_zoom(self):
        cfg = {**DEFAULT_SETTINGS, "enabled_gestures": [g for g in DEFAULT_SETTINGS["enabled_gestures"] if g != "pinch"]}
        frames = [(0, "pinch"), (.15, "pinch"), (.2, "open_palm"), (.3, "pinch"), (.5, "pinch"), (.6, "open_palm")]
        self.assertFalse(any(self.engine.update([hand(pose)], t, "reading", cfg)["action"] for t, pose in frames))

    def test_reading_pinch_cancels_after_tracking_loss(self):
        self.frame(0, "pinch", "reading")
        self.frame(.1, "pinch", "reading")
        self.engine.update([], .11, "reading")
        self.assertIsNone(self.frame(.15, mode="reading")["action"])

    def test_cursor_is_smoothed_and_bounded(self):
        self.frame(0, "index_point")
        first = self.frame(.2, "index_point")["action"]["value"]
        next_point = self.frame(.3, "index_point", dx=.5)["action"]["value"]
        self.assertGreater(next_point[0], first[0])
        self.assertLess(next_point[0], .995)
        self.assertGreaterEqual(next_point[1], .005)

    def test_mode_change_discards_pending_click(self):
        self.frame(0, "pinch")
        self.frame(.15, "pinch")
        self.frame(.2)
        self.frame(.3, mode="reading")
        self.assertIsNone(self.frame(.6, mode="reading")["action"])

    def test_media_fist_motion_changes_volume(self):
        self.frame(0, "closed_fist", "media")
        self.frame(.1, "closed_fist", "media", dy=-.025)
        result = self.frame(.2, "closed_fist", "media", dy=-.1)
        self.assertEqual(result["action"]["name"], "volume_up")

    def test_two_fingers_need_a_full_second_to_switch_mode(self):
        for time in (0, .3, .6, .9):
            self.assertIsNone(self.frame(time, "two_fingers")["action"])
        self.assertEqual(self.frame(1.05, "two_fingers")["action"]["name"], "switch_mode")

    def test_mouse_two_fingers_scroll_in_both_directions(self):
        for direction, gesture in ((-1, "scroll_up"), (1, "scroll_down")):
            self.engine.reset()
            self.frame(0, "two_fingers")
            self.frame(.1, "two_fingers", dy=.02 * direction)
            result = self.frame(.2, "two_fingers", dy=.07 * direction)
            self.assertEqual(result["gesture"], gesture)
            self.assertEqual(result["action"], {"name": "scroll", "value": -3 * direction})

    def test_mouse_scroll_honors_gesture_toggle_and_speed(self):
        cfg = {**DEFAULT_SETTINGS, "scroll_speed": 7}
        self.engine.update([hand("two_fingers")], 0, "mouse", cfg)
        result = self.engine.update([hand("two_fingers", dy=-.08)], .2, "mouse", cfg)
        self.assertEqual(result["action"]["value"], 7)
        self.engine.reset()
        cfg["enabled_gestures"] = [g for g in cfg["enabled_gestures"] if g != "scroll_up"]
        self.engine.update([hand("two_fingers")], 0, "mouse", cfg)
        result = self.engine.update([hand("two_fingers", dy=-.08)], .2, "mouse", cfg)
        self.assertIsNone(result["action"])

    def test_mouse_horizontal_two_fingers_remain_a_media_swipe(self):
        self.frame(0, "two_fingers")
        result = self.frame(.2, "two_fingers", dx=.26, dy=.02)
        self.assertEqual(result["gesture"], "two_finger_swipe_right")
        self.assertEqual(result["action"]["name"], "media_next")

    def test_resting_after_mouse_scroll_does_not_switch_modes(self):
        self.frame(0, "two_fingers")
        self.assertEqual(self.frame(.2, "two_fingers", dy=-.08)["action"]["name"], "scroll")
        for time in (.4, .7, 1.0, 1.3):
            self.assertIsNone(self.frame(time, "two_fingers", dy=-.08)["action"])
        self.frame(1.4, "index_point")
        for time in (1.5, 1.8, 2.1):
            self.assertIsNone(self.frame(time, "two_fingers")["action"])
        self.assertEqual(self.frame(2.55, "two_fingers")["action"]["name"], "switch_mode")

    def test_two_hand_zoom_requires_both_pinches(self):
        self.engine.update([hand("pinch", dx=-.1), hand("pinch", dx=.1)], 0)
        result = self.engine.update([hand("pinch", dx=-.2), hand("pinch", dx=.2)], .2)
        self.assertEqual(result["gesture"], "two_hand_zoom")
        self.assertEqual(result["action"]["name"], "zoom_in")

    def test_remaining_hand_after_two_hand_zoom_cannot_click_or_drag(self):
        self.engine.update([hand("pinch", dx=-.1), hand("pinch", dx=.1)], 0)
        self.engine.update([hand("pinch", dx=-.2), hand("pinch", dx=.2)], .2)
        for time in (.3, .5, .8, 1.1):
            self.assertIsNone(self.frame(time, "pinch")["action"])
        self.assertIsNone(self.frame(1.2)["action"])
        self.assertIsNone(self.frame(1.5)["action"])
        # A deliberate new pinch after release can click again.
        self.frame(1.6, "pinch")
        self.frame(1.75, "pinch")
        self.frame(1.8)
        self.assertEqual(self.frame(2.17)["action"]["name"], "left_click")

    def test_reading_pinch_only_zooms_out_and_opening_does_not_zoom_in(self):
        results = [self.frame(t, "pinch", "reading") for t in (0, .1, .27)]
        opened = hand("pinch")
        opened["landmarks"][8]["x"] += .15
        results.append(self.engine.update([opened], .4, "reading"))
        self.assertEqual([r["action"]["name"] for r in results if r["action"]], ["zoom_out"])

    def test_index_motion_scrolls_in_reading(self):
        self.frame(0, "index_point", "reading")
        self.frame(.2, "index_point", "reading")
        result = self.frame(.3, "index_point", "reading", dy=-.06)
        self.assertEqual(result["gesture"], "scroll_up")
        self.assertGreater(result["action"]["value"], 0)

    def test_browser_index_only_scrolls_without_cursor_movement(self):
        self.frame(0, "index_point", "browser")
        self.assertIsNone(self.frame(.2, "index_point", "browser")["action"])
        result = self.frame(.3, "index_point", "browser", dy=-.06)
        self.assertEqual(result["action"]["name"], "scroll")

    def test_browser_l_pose_moves_cursor_without_scrolling(self):
        def l_pose(dy=0):
            sample = hand("index_point", dy=dy)
            thumb = hand("open_palm", dy=dy)["landmarks"]
            for i in range(1, 5):
                sample["landmarks"][i] = thumb[i]
            return sample
        self.engine.update([l_pose()], 0, "browser")
        first = self.engine.update([l_pose()], .2, "browser")
        result = self.engine.update([l_pose(-.1)], .3, "browser")
        self.assertEqual(first["action"]["name"], "cursor_move")
        self.assertEqual(result["action"]["name"], "cursor_move")
        self.assertLess(result["action"]["value"][1], first["action"]["value"][1])
        # Tucking the thumb establishes a fresh scroll origin, avoiding a jump.
        self.assertIsNone(self.frame(.4, "index_point", "browser", dy=-.1)["action"])

    def test_circle_changes_media_volume(self):
        results = []
        for i in range(19):
            angle = 2 * math.pi * i / 18
            results.append(self.frame(i * .06, "index_point", "media", dx=.1 * math.cos(angle), dy=.1 * math.sin(angle)))
        actions = [r["action"]["name"] for r in results if r["action"]]
        self.assertEqual(actions, ["volume_up"])

    def test_invalid_geometry_never_executes(self):
        malformed = hand()
        malformed["landmarks"][8]["x"] = math.nan
        self.assertIsNone(self.engine.update([malformed], 0)["action"])

    def test_high_confidence_threshold_allows_stable_gestures(self):
        cfg = {**DEFAULT_SETTINGS, "confidence_threshold": .95}
        self.assertIsNone(self.engine.update([hand(confidence=.99)], 0, "mouse", cfg)["action"])
        self.engine.update([hand(confidence=.99)], .3, "mouse", cfg)
        result = self.engine.update([hand(confidence=.99)], .7, "mouse", cfg)
        self.assertEqual(result["action"]["name"], "activate")
        self.assertGreaterEqual(result["confidence"], .95)

    def test_jpeg_dimension_parser_rejects_non_images(self):
        with self.assertRaises(ValueError):
            _jpeg_dimensions(b"not an image")
        marker = b"\xff\xd8\xff\xc0\x00\x0b\x08\x01\xe0\x02\x80\x01\x01\x11\x00\xff\xd9"
        self.assertEqual(_jpeg_dimensions(marker), (640, 480))


if __name__ == "__main__":
    unittest.main()
