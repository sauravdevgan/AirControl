from io import BytesIO
from threading import Event, Timer
import time
import pytest

from fastapi.testclient import TestClient
from PIL import Image

from backend.app import create_app
from backend.floating_preview import render_preview
from test_backend import FakeController, FakeRecognizer, FakeTracker, HAND, JPEG, ORIGIN, TOKEN, authenticate, arm


def test_preview_draws_landmarks_and_clears_them_on_hand_loss():
    source = BytesIO()
    Image.new("RGB", (640, 480), "#303030").save(source, format="JPEG")
    jpeg = source.getvalue()
    tracked = render_preview(jpeg, [HAND])
    clear = render_preview(jpeg, [])
    assert tracked.size == (320, 240)
    assert tracked.getpixel((160, 120)) == (238, 234, 255)
    assert clear.getpixel((160, 120)) == clear.getpixel((20, 20))
    assert tracked.getpixel((20, 20)) == clear.getpixel((20, 20))


class PreviewRecorder:
    available = True
    visible = False
    closed = False

    def __init__(self):
        self.frames = []
        self.close_finished = Event()

    def set_visible(self, visible):
        self.visible = visible

    def update(self, jpeg, hands, status):
        if self.visible:
            self.frames.append((jpeg, hands, status))

    def close(self):
        self.closed = True
        self.close_finished.set()


def test_preview_shares_inference_frames_and_stops_with_controls_and_disconnect():
    preview = PreviewRecorder()
    controller = FakeController()
    app = create_app(token=TOKEN, controller_factory=lambda: controller,
                     recognizer_factory=FakeRecognizer, tracker_factory=FakeTracker,
                     preview_factory=lambda: preview)
    with TestClient(app, base_url="http://localhost") as client:
        with client.websocket_connect("/ws", headers=ORIGIN) as ws:
            assert authenticate(ws)["capabilities"]["desktop_preview"]
            arm(ws, test=True)
            ws.send_json({"type": "preview", "visible": True})
            assert ws.receive_json() == {"type": "preview_status", "visible": True}
            ws.send_bytes(JPEG)
            assert ws.receive_json()["type"] == "frame"
            assert preview.frames[0][:2] == (JPEG, [HAND])
            assert controller.calls == []
            ws.send_json({"type": "stop"})
            assert not ws.receive_json()["enabled"]
            assert not preview.visible
        # Preview teardown runs in asyncio.to_thread; leaving the WebSocket
        # context can precede that worker completing under the full test suite.
        assert preview.close_finished.wait(1), 'Preview teardown did not complete'
        assert preview.closed


@pytest.mark.parametrize('attempt', range(5))
def test_disconnect_completes_all_cleanup_before_reconnect(attempt):
    class SlowPreview(PreviewRecorder):
        def close(self):
            time.sleep(.05)  # Force an await across TestClient's disconnect cancellation.
            super().close()

    class ClosingTracker(FakeTracker):
        closed = False
        def close(self):
            self.closed = True

    preview, tracker, controller = SlowPreview(), ClosingTracker(), FakeController()
    app = create_app(token=TOKEN, controller_factory=lambda: controller,
                     recognizer_factory=FakeRecognizer, tracker_factory=lambda: tracker,
                     preview_factory=lambda: preview)
    with TestClient(app, base_url='http://localhost') as client:
        with client.websocket_connect('/ws', headers=ORIGIN) as ws:
            authenticate(ws)
            arm(ws, test=True)
            ws.send_bytes(JPEG)
            assert ws.receive_json()['type'] == 'frame'
        assert preview.closed, 'Disconnect returned before preview cleanup'
        assert tracker.closed, 'Cancellation skipped tracker cleanup'
        assert not app.state.active and app.state.session is None
        assert controller.releases >= 2
        with client.websocket_connect('/ws', headers=ORIGIN) as ws:
            authenticate(ws)  # The previous owner's lock must be released.


def test_disconnect_does_not_close_tracker_during_native_inference():
    class BusyTracker(FakeTracker):
        entered = Event()
        finished = Event()
        finish = Event()
        closed_while_busy = False
        def process(self, data):
            self.entered.set()
            assert self.finish.wait(2)
            self.finished.set()
            return []
        def close(self):
            self.closed_while_busy = not self.finished.is_set()

    tracker = BusyTracker()
    app = create_app(token=TOKEN, controller_factory=FakeController,
                     recognizer_factory=FakeRecognizer, tracker_factory=lambda: tracker,
                     preview_factory=PreviewRecorder)
    with TestClient(app, base_url='http://localhost') as client:
        with client.websocket_connect('/ws', headers=ORIGIN) as ws:
            authenticate(ws)
            ws.send_bytes(JPEG)
            assert tracker.entered.wait(1)
            timer = Timer(.1, tracker.finish.set)
            timer.start()
        timer.join()
        assert not tracker.closed_while_busy, 'Native inference and tracker.close overlapped'
        assert not app.state.active
