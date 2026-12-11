"""One-way, palm-normalized five-fingertip expansion; no camera ownership."""
from math import exp, hypot

TIP_IDS = (4, 8, 12, 16, 20)
PALM_IDS = (0, 5, 9, 13, 17)


def expansion_geometry(points):
    centre = [sum(points[i][axis] for i in PALM_IDS) / len(PALM_IDS) for axis in ("x", "y")]
    def distance(a, b):
        return hypot(a["x"] - b["x"], a["y"] - b["y"])
    scale = max(distance(points[0], points[9]), distance(points[5], points[17]), .04)
    tips = [points[i] for i in TIP_IDS]
    radii = [hypot(p["x"] - centre[0], p["y"] - centre[1]) / scale for p in tips]
    cluster = max(distance(a, b) / scale for a in tips for b in tips)
    # A compact cluster near the palm distinguishes a bud from a normal fist
    # (folded fingertips spread across the palm) or a thumb-index pinch.
    return radii, max(radii) < .8 and cluster < .55


class ExpansionZoom:
    def __init__(self):
        self.reset()

    def reset(self):
        self.phase = "idle"
        self.bud_since = None
        self.baseline = None
        self.filtered = None
        self.last_time = None
        self.peak = None
        self.committed = 0.0
        self.still_since = None
        self.open_since = None
        self.neutral_since = None

    def update(self, points, now, fully_open=False, pinching=False, navigation_pose=False):
        radii, compact = expansion_geometry(points)
        dt = min(.2, max(0, now - self.last_time)) if self.last_time is not None else 0
        self.last_time = now
        if compact:
            if self.bud_since is None:
                self.bud_since = now
            if now - self.bud_since >= .18:
                self.phase = "expanding"
                self.baseline = radii[:]
                self.filtered = radii[:]
                self.peak = radii[:]
                self.committed = 0.0
                self.open_since = None
                self.still_since = now
            return True, 0.0
        self.bud_since = None
        if self.phase == "idle":
            return False, 0.0

        if navigation_pose and self.phase in ("closing", "open"):
            self.neutral_since = now if self.neutral_since is None else self.neutral_since
            if now - self.neutral_since >= .2:
                self.reset()
                return False, 0.0
        else:
            self.neutral_since = None

        closing = all(peak - radius > .12 for peak, radius in zip(self.peak, radii))
        if closing:
            if self.phase != "closing":
                self.still_since = now
            self.phase = "closing"
            self.open_since = None
        # Once open, normal swipes and a deliberate two-finger pinch can take
        # over. Coordinated five-finger closing is consumed, never zoomed out.
        if self.phase == "open" and pinching:
            self.reset()
            return False, 0.0
        alpha = 1 - exp(-dt / .12)
        self.filtered = [old + alpha * (new - old) for old, new in zip(self.filtered, radii)]
        if self.phase == "closing":
            if fully_open:
                self.phase = "expanding"
                self.still_since = now
            return True, 0.0
        if self.phase == "open":
            return False, 0.0

        if fully_open:
            self.open_since = now if self.open_since is None else self.open_since
        else:
            self.open_since = None
        growth = [new - old for new, old in zip(self.filtered, self.baseline)]
        # Every fingertip, including the thumb, must expand before zoom starts.
        amount = min(1.0, max(0.0, sum(growth) / 5 * .65)) if min(growth) > .12 else 0.0
        if amount > self.committed + .015:
            self.peak = [max(old, new) for old, new in zip(self.peak, radii)]
            self.still_since = now
            return True, min(.12, amount - self.committed)
        if self.open_since is not None and now - self.open_since >= .35:
            self.phase = "open"
        elif self.still_since is not None and now - self.still_since > 2:
            self.reset()
        return True, 0.0

    def commit(self, amount):
        # Only acknowledge increments actually emitted by the recognizer.
        self.committed += amount
