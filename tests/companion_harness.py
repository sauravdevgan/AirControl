"""Browser-test server: real vision and transport, deliberately impossible OS input.

This module is never imported by the production application. Playwright starts
it with a synthetic Chromium camera; it does not open a physical webcam.
"""
from __future__ import annotations

import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import uvicorn

from backend.app import create_app
from gesture_engine import HandTracker

TOKEN = "aircontrol-browser-test-token-not-for-production"


class RefuseDesktopInput:
    capabilities = {"system": False, "volume": False, "error": "Browser-test harness: desktop input is permanently blocked."}

    def __init__(self):
        self.release_count = 0
        self.execute_attempts = 0

    def execute(self, *_args, **_kwargs):
        self.execute_attempts += 1
        raise RuntimeError("Browser tests must never execute desktop actions")

    def release_all(self):
        self.release_count += 1

    def close(self):
        self.release_all()


class ObservedRealTracker:
    def __init__(self, counters):
        self.tracker = HandTracker()
        self.counters = counters

    def process(self, jpeg):
        hands = self.tracker.process(jpeg)
        self.counters["native_frames"] += 1
        self.counters["last_hand_count"] = len(hands)
        return hands

    def close(self):
        self.tracker.close()


def main():
    if os.environ.get("AIRCONTROL_BROWSER_TEST") != "1":
        raise SystemExit("This test-only server must be started by tests/browser/companion.spec.cjs")
    controller = RefuseDesktopInput()
    counters = {"native_frames": 0, "last_hand_count": None}
    app = create_app(token=TOKEN, controller_factory=lambda: controller,
                     tracker_factory=lambda: ObservedRealTracker(counters))

    @app.get("/__test__/diagnostics")
    async def diagnostics():
        # create_app mounts its static frontend last. Insert the test route first
        # below so production static serving cannot swallow this test-only URL.
        return {"harness": "aircontrol-browser-test", "pid": os.getpid(), **counters,
                "release_count": controller.release_count,
                "execute_attempts": controller.execute_attempts,
                "connected": app.state.active,
                "session": app.state.session.state() if app.state.session else None}

    route = app.router.routes.pop()
    app.router.routes.insert(0, route)
    uvicorn.run(app, host="127.0.0.1", port=int(os.environ.get("AIRCONTROL_TEST_PORT", "8001")), workers=1,
                ws_max_size=1_048_576, access_log=False, log_level="warning")


if __name__ == "__main__":
    main()
