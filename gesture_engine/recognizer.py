"""Temporal, mode-aware gestures over real 21-point hand landmarks.

No model inference lives here: deterministic geometry makes temporal behavior
testable. The reported confidence is a conservative *heuristic* combining the
MediaPipe handedness score with pose persistence, not a calibrated probability.
"""

from collections import deque
from math import atan2, degrees, hypot, isfinite, pi
from statistics import median
from .expansion_zoom import ExpansionZoom

GESTURES = (
    "open_palm", "index_point", "scroll_up", "scroll_down", "swipe_left", "swipe_right", "circle",
    "pinch", "double_pinch", "pinch_hold", "three_fingers", "closed_fist", "pinch_in", "pinch_out",
    "two_hand_zoom", "fist_up", "fist_down", "two_finger_swipe_left", "two_finger_swipe_right",
    "thumbs_up", "two_fingers", "five_finger_expansion",
)

DEFAULT_SETTINGS = {
    "sensitivity": 1.0, "scroll_speed": 3, "cursor_speed": 1.0,
    "pinch_threshold": 0.3, "cooldown_ms": 650, "confidence_threshold": 0.7,
    "smoothing": 0.35, "enabled_gestures": list(GESTURES), "mappings": {},
}

DISCRETE_ACTIONS = {
    "activate", "pause", "previous_page", "next_page", "browser_back", "browser_forward",
    "zoom_in", "zoom_out", "left_click", "double_click", "right_click", "volume_up", "volume_down",
    "media_play_pause", "media_previous", "media_next", "confirm", "switch_mode", "next_slide",
    "previous_slide", "start_presentation", "pause_presentation", "switch_window",
}


def _distance(a, b):
    return hypot(a["x"] - b["x"], a["y"] - b["y"])


def _angle(a, b, c):
    ax, ay, bx, by = a["x"] - b["x"], a["y"] - b["y"], c["x"] - b["x"], c["y"] - b["y"]
    delta = abs(atan2(ay, ax) - atan2(by, bx))
    return degrees(min(delta, 2 * pi - delta))


def _thumb_extended(points):
    return (_angle(points[1], points[2], points[4]) > 145
            and _distance(points[4], points[17]) > _distance(points[3], points[17]) * 1.06)


def _features(points):
    scale = max(_distance(points[0], points[9]), _distance(points[5], points[17]), 0.04)
    fingers = []
    for mcp, pip, tip in ((5, 6, 8), (9, 10, 12), (13, 14, 16), (17, 18, 20)):
        fingers.append(_angle(points[mcp], points[pip], points[tip]) > 150
                       and _distance(points[tip], points[0]) > _distance(points[pip], points[0]) * 1.12)
    thumb = _thumb_extended(points)
    aperture = _distance(points[4], points[8]) / scale
    if all(fingers):
        pose = "open_palm"
    elif not any(fingers):
        pose = "thumbs_up" if thumb and points[4]["y"] < points[2]["y"] - scale * .35 else "closed_fist"
    elif fingers == [True, False, False, False]:
        pose = "index_point"
    elif fingers == [True, True, False, False]:
        pose = "two_fingers"
    elif fingers == [True, True, True, False]:
        pose = "three_fingers"
    else:
        pose = None
    return pose, aperture, scale, fingers


def _pinch_shape(points, scale, fingers):
    # Project along the palm axis, rather than radial wrist distance: the index
    # finger naturally sits farther sideways than the middle finger in a fist.
    ax, ay = points[9]["x"] - points[0]["x"], points[9]["y"] - points[0]["y"]
    length = max(hypot(ax, ay), .01)
    index_ahead = ((points[8]["x"] - points[12]["x"]) * ax
                   + (points[8]["y"] - points[12]["y"]) * ay) / length
    return any(fingers[1:]) or index_ahead > scale * .20


class GestureRecognizer:
    """At most one action per frame, with cooldown, dwell and edge latches.

    mouse: point moves, two-finger vertical movement scrolls, pinch clicks/drags;
    browser: index-only point scrolls,
    thumb+index L pose moves the cursor, three fingers right-click, pinch clicks
    and an open three-finger pinch aperture zooms;
    reading: point scrolls, five-finger expansion zooms in, pinch zooms out.
    Two-hand zoom requires both hands to pinch, avoiding accidental zoom when
    another person enters the camera. Two fingers held still switch mode; quick
    two-finger swipes change tracks. Open palms must settle before activation.
    """

    def __init__(self):
        self.reset()

    def reset(self):
        self._pose = None
        self._pose_since = 0.0
        self._last_time = None
        self._frame_intervals = deque(maxlen=5)
        self._mode = None
        self._latched = set()
        self._history = deque(maxlen=40)
        self._circle_history = deque(maxlen=40)
        self._last_discrete = -100.0
        self._last_continuous = -100.0
        self._pinch_since = None
        self._pinch_released = None
        self._double_pinch_window = .36
        self._pinch_valid = False
        self._dragging = False
        self._pinch_confirmed = False
        self._expansion_zoom = ExpansionZoom()
        self._cursor = None
        self._last_point_y = None
        self._browser_posture = None
        self._browser_posture_since = 0.0
        self._aperture = None
        self._zoom_active = False
        self._zoom_arm = None
        self._reading_motion = deque(maxlen=40)
        self._reading_motion_kind = None
        self._two_hand_distance = None
        self._bimanual_active = False
        self._handedness = None
        self._last_movement = -100.0

    @staticmethod
    def _result(gesture=None, confidence=0.0, action=None):
        return {"gesture": gesture, "confidence": round(confidence, 4), "action": action,
                "confidence_kind": "temporal_heuristic"}

    def update(self, hands, timestamp_seconds, mode="mouse", settings=None):
        cfg = {**DEFAULT_SETTINGS, **(settings or {})}
        now = float(timestamp_seconds)
        if not isfinite(now):
            return self._result()
        if self._mode is not None and self._mode != mode:
            self.reset()
        if self._last_time is not None and (now <= self._last_time or now - self._last_time > .7):
            was_dragging = self._dragging
            self.reset()
            if was_dragging:
                return self._result(action={"name": "drag_end"})
        if self._last_time is not None:
            self._frame_intervals.append(now - self._last_time)
        self._mode = mode
        self._last_time = now
        valid = [hand for hand in hands if self._valid_hand(hand, cfg["confidence_threshold"])]
        if not valid:
            was_dragging = self._dragging
            # A single occluded/low-confidence frame must not erase a reader
            # swipe. Reset all click/hold state immediately; retain only recent
            # reading motion, its hand identity, and the action cooldown.
            motion, handedness, last_discrete = self._reading_motion, self._handedness, self._last_discrete
            motion_kind = self._reading_motion_kind
            self.reset()
            if mode == "reading" and motion and now - motion[-1][0] <= .25:
                self._mode = mode
                self._reading_motion = motion
                self._reading_motion_kind = motion_kind
                self._handedness = handedness
                self._last_discrete = last_discrete
            return self._result(action={"name": "drag_end"} if was_dragging else None)
        hand = next((h for h in valid if h.get("handedness") == self._handedness), valid[0])
        if self._handedness is not None and hand.get("handedness") != self._handedness:
            self._reading_motion.clear()
            self._expansion_zoom.reset()
        self._handedness = hand.get("handedness")
        points = hand["landmarks"]
        pose, aperture, scale, fingers = _features(points)
        raw_confidence = float(hand["confidence"])
        enabled = set(cfg["enabled_gestures"])
        sensitivity = cfg["sensitivity"]
        threshold = cfg["pinch_threshold"]
        # A folded fist can put thumb and index close together. Require the
        # index tip to be isolated from curled fingers, or other fingers open.
        pinch_shape = _pinch_shape(points, scale, fingers)
        pinching = pinch_shape and aperture < threshold * (1.25 if self._pinch_since is not None else 1)

        # The pinch geometry overrides finger extension; other fingers may be open.
        current = "pinch" if pinching else pose
        if current != self._pose:
            self._pose, self._pose_since = current, now
            self._latched.clear()
            self._history.clear()
            self._last_point_y = None
        dwell = now - self._pose_since
        browser_posture = ("pointer" if _thumb_extended(points) else "scroll") if mode == "browser" and current == "index_point" else None
        if browser_posture != self._browser_posture:
            self._browser_posture = browser_posture
            self._browser_posture_since = now
            self._last_point_y = None
        confidence = raw_confidence * min(1.0, 0.65 + dwell * 2)
        self._history.append((now, points[0]["x"], points[0]["y"], current))
        self._circle_history.append((now, points[8]["x"], points[8]["y"], current))
        while self._history and now - self._history[0][0] > 1.3:
            self._history.popleft()
        gesture = current if current in enabled else None

        def emit(name, value=None, *, continuous=False, cooldown=None, latch=False, as_gesture=None):
            selected = as_gesture or gesture
            if selected not in enabled:
                return self._result(gesture, confidence)
            if confidence < cfg["confidence_threshold"]:
                return self._result(selected, confidence)
            if continuous:
                if now - self._last_continuous < (cooldown or .08):
                    return self._result(selected, confidence)
                self._last_continuous = now
            else:
                if latch and selected in self._latched:
                    return self._result(selected, confidence)
                if now - self._last_discrete < (cooldown if cooldown is not None else cfg["cooldown_ms"] / 1000):
                    return self._result(selected, confidence)
                if name in DISCRETE_ACTIONS:
                    custom = cfg["mappings"].get(selected)
                    if custom in DISCRETE_ACTIONS:
                        name, value = custom, None
                self._last_discrete = now
                if latch:
                    self._latched.add(selected)
            action = {"name": name}
            if value is not None:
                action["value"] = value
            return self._result(selected, confidence, action)

        if mode == "reading" and "five_finger_expansion" in enabled and len(valid) == 1:
            owns_frame, increment = self._expansion_zoom.update(
                points, now, fully_open=pose == "open_palm" and _thumb_extended(points), pinching=pinching,
                navigation_pose=not pinching and pose in ("index_point", "two_fingers", "three_fingers", "thumbs_up"))
            if owns_frame:
                self._reading_motion.clear()
                self._history.clear()
                self._circle_history.clear()
                self._pinch_since = None
                self._pinch_released = None
                self._zoom_active = False
                self._aperture = None
                confidence = raw_confidence
                if increment:
                    result = emit("zoom_in", increment, continuous=True, cooldown=.025, as_gesture="five_finger_expansion")
                    if result["action"]:
                        self._expansion_zoom.commit(increment)
                    return result
                return self._result("five_finger_expansion", confidence)
        else:
            self._expansion_zoom.reset()

        # Reading swipes tolerate finger-pose flicker but never a pinched hand.
        # Track the palm independently of the pose-specific history above.
        if mode == "reading":
            both_index = fingers[0] and any(
                _features(other["landmarks"])[3][0] for other in valid if other is not hand
            )
            if not pinching and (sum(fingers) >= 2 or both_index):
                kind = "pan" if sum(fingers) == 2 or (both_index and sum(fingers) < 2) else "page"
                if kind != self._reading_motion_kind:
                    self._reading_motion.clear()
                    self._reading_motion_kind = kind
                swipe_x = sum(points[i]["x"] for i in (0, 8, 12)) / 3
                swipe_y = sum(points[i]["y"] for i in (0, 8, 12)) / 3
                if self._reading_motion and now - self._reading_motion[-1][0] > .3:
                    self._reading_motion.clear()
                self._reading_motion.append((now, swipe_x, swipe_y))
                while self._reading_motion and now - self._reading_motion[0][0] > 1.0:
                    self._reading_motion.popleft()
                start = self._reading_motion[0]
                dx, dy = swipe_x - start[1], swipe_y - start[2]
                if now - start[0] >= .12 and abs(dx) > (.025 if kind == "pan" else .12) / sensitivity and abs(dy) < abs(dx) * .7:
                    confidence = raw_confidence
                    if kind == "pan":
                        result = emit("scroll_horizontal", max(-480, min(480, dx * cfg["scroll_speed"] * 1200)),
                                      continuous=True, cooldown=.08,
                                      as_gesture="two_finger_swipe_left" if dx < 0 else "two_finger_swipe_right")
                    else:
                        result = emit("next_page" if dx < 0 else "previous_page",
                                      as_gesture="swipe_left" if dx < 0 else "swipe_right")
                    if result["action"]:
                        self._reading_motion.clear()
                        self._history.clear()
                        self._zoom_active = False
                        self._aperture = None
                        self._last_movement = now
                    return result
            elif pinching or (self._reading_motion and now - self._reading_motion[-1][0] > .2):
                self._reading_motion.clear()

        # Bimanual zoom owns the frame while both hands pinch.
        if len(valid) >= 2 and "two_hand_zoom" in enabled:
            other = next(h for h in valid if h is not hand)
            other_points = other["landmarks"]
            _, other_aperture, other_scale, other_fingers = _features(other_points)
            other_pinch_shape = _pinch_shape(other_points, other_scale, other_fingers)
            if pinching and other_pinch_shape and other_aperture < threshold * 1.25:
                self._bimanual_active = True
                separation = _distance(points[0], other["landmarks"][0])
                previous = self._two_hand_distance
                self._two_hand_distance = separation if previous is None else previous
                self._pinch_since = None
                self._pinch_released = None
                confidence = min(raw_confidence, other["confidence"])
                if self._dragging:
                    self._dragging = False
                    return self._result("two_hand_zoom", confidence, {"name": "drag_end"})
                if previous is not None and abs(separation - previous) > .045 / sensitivity:
                    self._two_hand_distance = separation
                    return emit("zoom_in" if separation > previous else "zoom_out", continuous=True,
                                cooldown=.15, as_gesture="two_hand_zoom")
                return self._result("two_hand_zoom", confidence)
        if self._bimanual_active:
            # When one hand leaves after bimanual zoom, its partner must release
            # before it can become a mouse click or drag. A tracking transition
            # should never click the foreground application.
            any_pinching = False
            for candidate in valid:
                candidate_points = candidate["landmarks"]
                _, gap, candidate_scale, candidate_fingers = _features(candidate_points)
                any_pinching |= gap < threshold * 1.25 and _pinch_shape(candidate_points, candidate_scale, candidate_fingers)
            if any_pinching:
                return self._result("two_hand_zoom", raw_confidence)
            self._bimanual_active = False
            self._aperture = None
            self._pinch_since = None
            self._pinch_released = None
        self._two_hand_distance = None

        # Browser aperture zoom is unchanged; Reading uses expansion + pinch.
        zoom_pose = mode == "browser" and all(fingers[1:])
        if zoom_pose:
            previous = self._aperture
            self._aperture = aperture if previous is None else previous
            if previous is not None and abs(aperture - previous) > .18 / sensitivity:
                self._pinch_released = None
                if .05 < aperture < 1.8:
                    confidence = raw_confidence
                    result = emit("zoom_in" if aperture > previous else "zoom_out", continuous=True,
                                  cooldown=.15, as_gesture="pinch_out" if aperture > previous else "pinch_in")
                    if result["action"]:
                        self._aperture = aperture
                    return result
        else:
            self._aperture = None

        if pinching and any(g in enabled for g in ("pinch", "pinch_hold", "double_pinch")):
            if self._pinch_since is None:
                self._pinch_since = now
                self._pinch_valid = False
                self._pinch_confirmed = False
            duration = now - self._pinch_since
            self._pinch_valid |= duration >= .09 and raw_confidence >= cfg["confidence_threshold"]
            if mode == "reading":
                if duration >= .12 and not self._pinch_confirmed:
                    confidence = raw_confidence
                    result = emit("zoom_out", latch=True, as_gesture="pinch")
                    self._pinch_confirmed = result["action"] is not None
                    return result
                return self._result("pinch", confidence)
            if not zoom_pose and mode in ("mouse", "browser"):
                # A slow second pinch must not swallow the first pending click.
                # Once its double-click window expires, commit that first click
                # while retaining the current pinch's own duration/state.
                if self._pinch_released is not None and now - self._pinch_released >= self._double_pinch_window and duration < .5:
                    self._pinch_released = None
                    confidence = raw_confidence
                    return emit("left_click", as_gesture="pinch")
                if duration >= .5 and "pinch_hold" in enabled:
                    self._pinch_released = None
                    if not self._dragging:
                        result = emit("drag_start", as_gesture="pinch_hold")
                        self._dragging = result["action"] is not None
                        return result
                    return emit("cursor_move", self._smooth_cursor(points[8], cfg),
                                continuous=True, cooldown=.025, as_gesture="pinch_hold")
                return self._result("pinch", confidence)
        elif self._pinch_since is not None:
            pinch_started = self._pinch_since
            duration = now - pinch_started
            pinch_confirmed = self._pinch_confirmed
            self._pinch_since = None
            self._pinch_confirmed = False
            if self._dragging:
                self._dragging = False
                self._pinch_released = None
                return self._result("pinch_hold", raw_confidence, {"name": "drag_end"})
            if mode == "reading":
                valid_tap = self._pinch_valid and duration < .5 and not pinch_confirmed
                self._pinch_valid = False
                if valid_tap:
                    confidence = raw_confidence
                    return emit("zoom_out", as_gesture="pinch")
                return self._result(gesture, confidence)
            if self._pinch_valid and duration < .5 and mode in ("mouse", "browser") and not zoom_pose:
                if "double_pinch" not in enabled:
                    self._pinch_released = None
                    confidence = raw_confidence
                    return emit("left_click", as_gesture="pinch")
                if self._pinch_released is not None and now - self._pinch_released < self._double_pinch_window and "double_pinch" in enabled:
                    self._pinch_released = None
                    confidence = raw_confidence
                    return emit("double_click", as_gesture="double_pinch")
                if self._pinch_released is not None:
                    self._pinch_released = now
                    self._double_pinch_window = self._sampled_double_window()
                    confidence = raw_confidence
                    return emit("left_click", as_gesture="pinch")
                self._pinch_released = now
                self._double_pinch_window = self._sampled_double_window()
            self._pinch_valid = False

        if self._pinch_released is not None and now - self._pinch_released >= self._double_pinch_window:
            self._pinch_released = None
            confidence = raw_confidence
            return emit("left_click", as_gesture="pinch")

        # Freeze the target while fingers close and while the deferred click waits.
        if pinching or self._pinch_released is not None or (mode in ("mouse", "browser") and pinch_shape and aperture < threshold * 2.2 and not zoom_pose):
            return self._result(gesture, confidence)

        # A moving palm is a swipe; a stationary held palm is activation.
        history = [p for p in self._history if p[3] == current and now - p[0] <= (.65 if mode == "reading" else .45)]
        if history and now - history[0][0] >= .12:
            dx, dy = points[0]["x"] - history[0][1], points[0]["y"] - history[0][2]
            if hypot(dx, dy) > .035:
                self._last_movement = now
            if mode == "mouse" and current == "two_fingers" and hypot(dx, dy) > .025 / sensitivity:
                # Once a two-finger pose is used for motion, resting afterward
                # must not unexpectedly switch modes. Relax/reform the pose
                # before invoking the one-second stationary mode-switch hold.
                self._latched.add("two_fingers")
            if mode != "reading" and current in ("open_palm", "two_fingers") and abs(dx) > .2 / sensitivity and abs(dy) < abs(dx) * .55:
                is_left = dx < 0
                selected = ("two_finger_swipe_" if current == "two_fingers" else "swipe_") + ("left" if is_left else "right")
                confidence = raw_confidence
                if mode == "reading":
                    action = "next_page" if is_left else "previous_page"
                    selected = "swipe_left" if is_left else "swipe_right"
                elif current == "two_fingers":
                    action = "media_previous" if is_left else "media_next"
                elif mode == "presentation":
                    action = "previous_slide" if is_left else "next_slide"
                elif mode == "browser":
                    action = "browser_back" if is_left else "browser_forward"
                elif mode == "media":
                    action = "media_previous" if is_left else "media_next"
                else:
                    action = "previous_page" if is_left else "next_page"
                result = emit(action, as_gesture=selected)
                if result["action"]:
                    self._history.clear()
                return result
            if mode == "mouse" and current == "two_fingers" and abs(dy) > .035 / sensitivity and abs(dy) > abs(dx) * 1.2:
                confidence = raw_confidence
                self._last_movement = now
                result = emit("scroll", cfg["scroll_speed"] * (1 if dy < 0 else -1), continuous=True,
                              as_gesture="scroll_up" if dy < 0 else "scroll_down")
                if result["action"]:
                    self._history.clear()
                return result
            if mode == "media" and current == "closed_fist" and abs(dy) > .055 / sensitivity and abs(dy) > abs(dx):
                confidence = raw_confidence
                result = emit("volume_up" if dy < 0 else "volume_down", continuous=True,
                              cooldown=.18, as_gesture="fist_up" if dy < 0 else "fist_down")
                if result["action"]:
                    self._history.clear()
                return result

        circular = self._circle_direction(now, current, sensitivity)
        if circular and mode in ("media", "browser", "reading"):
            confidence = raw_confidence
            action = ("volume_up" if circular > 0 else "volume_down") if mode == "media" else ("next_page" if circular > 0 else "previous_page")
            result = emit(action, as_gesture="circle")
            if result["action"]:
                self._history.clear()
                self._circle_history.clear()
            return result

        if current == "index_point" and dwell >= .12:
            if mode == "browser" and now - self._browser_posture_since < .15:
                return self._result(gesture, confidence)
            if mode == "mouse" or self._browser_posture == "pointer":
                self._last_point_y = None
                return emit("cursor_move", self._smooth_cursor(points[8], cfg), continuous=True, cooldown=.025)
            if mode in ("browser", "reading"):
                y = points[8]["y"]
                previous = self._last_point_y
                if previous is None:
                    self._last_point_y = y
                elif abs(y - previous) > .018 / sensitivity:
                    self._last_point_y = y
                    return emit("scroll", cfg["scroll_speed"] * (1 if y < previous else -1), continuous=True,
                                as_gesture="scroll_up" if y < previous else "scroll_down")

        if now - self._last_movement < .2:
            return self._result(gesture, confidence)
        if current == "open_palm" and (mode != "reading" or cfg.get("reading_palm_pause", False)) and dwell >= (1.5 if mode == "reading" else .65) and (mode != "reading" or now - self._last_movement >= 1.2):
            action = "media_play_pause" if mode == "media" else "pause" if mode == "reading" else "activate"
            return emit(action, latch=True)
        if current == "closed_fist" and dwell >= (1.5 if mode == "reading" else .9 if mode == "media" else .45):
            return emit("pause_presentation" if mode == "presentation" else "pause", latch=True)
        if current == "three_fingers" and dwell >= .45 and mode != "reading":
            return emit("right_click", latch=True)
        if current == "two_fingers" and dwell >= 1.0 and mode != "reading":
            return emit("switch_mode", latch=True)
        if current == "thumbs_up" and dwell >= .45:
            return emit("start_presentation" if mode == "presentation" else "confirm", latch=True)
        return self._result(gesture, confidence)

    def _sampled_double_window(self):
        # A second pinch needs onset, a validated closed sample, then release.
        # At 8 FPS those three intervals take 375 ms, beyond the normal 360 ms
        # window. Allow that sampling budget with a small boundary guard, capped
        # at 500 ms. Freeze it on first release so later stalls cannot extend it.
        interval = median(self._frame_intervals) if self._frame_intervals else 0
        return min(.5, max(.36, 3 * interval + .01))

    def _smooth_cursor(self, point, cfg):
        # A central working region lets users reach screen edges comfortably.
        x = min(.995, max(.005, ((point["x"] - .12) / .76 - .5) * cfg["cursor_speed"] + .5))
        y = min(.995, max(.005, ((point["y"] - .12) / .76 - .5) * cfg["cursor_speed"] + .5))
        alpha = 1 - cfg["smoothing"]
        if self._cursor is None:
            self._cursor = [x, y]
        else:
            self._cursor = [self._cursor[0] + alpha * (x - self._cursor[0]), self._cursor[1] + alpha * (y - self._cursor[1])]
        return self._cursor[:]

    def _circle_direction(self, now, current, sensitivity):
        if current != "index_point":
            return 0
        samples = [p for p in self._circle_history if p[3] == current and now - p[0] <= 1.2]
        if len(samples) < 9 or samples[-1][0] - samples[0][0] < .55:
            return 0
        xs, ys = [p[1] for p in samples], [p[2] for p in samples]
        if min(max(xs) - min(xs), max(ys) - min(ys)) < .10 / sensitivity:
            return 0
        cx, cy = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2
        angles = [atan2(y - cy, x - cx) for x, y in zip(xs, ys)]
        deltas = [(b - a + pi) % (2 * pi) - pi for a, b in zip(angles, angles[1:])]
        total = sum(deltas)
        consistent = abs(total) / max(sum(abs(d) for d in deltas), .001)
        if abs(total) > 5.2 and consistent > .85 and hypot(xs[-1] - xs[0], ys[-1] - ys[0]) < .09:
            return 1 if total > 0 else -1
        return 0

    @staticmethod
    def _valid_hand(hand, threshold):
        points = hand.get("landmarks", [])
        score = hand.get("confidence", 0)
        return (isinstance(score, (float, int)) and isfinite(score) and threshold <= score <= 1
                and len(points) == 21
                and all(isinstance(p, dict) and all(isinstance(p.get(k), (float, int)) and isfinite(p[k])
                                                    and -2 <= p[k] <= 2 for k in ("x", "y")) for p in points))
