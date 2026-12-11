"""Protocol and safety tests: fake hardware is injected, never desktop input."""
from threading import Event

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from backend.app import ControlSession, create_app
from shared.contracts import Settings
from system_controller.controller import SystemController

TOKEN = "integration-test-token"
ORIGIN = {"origin": "http://localhost:5173", "host": "localhost"}
JPEG = b"\xff\xd8\xff\xd9"
HAND = {"landmarks": [{"x": 0.5, "y": 0.5, "z": 0}] * 21, "confidence": 0.99, "handedness": "Right"}


class FakeController:
    capabilities = {"system": True, "volume": False}

    def __init__(self):
        self.calls = []
        self.releases = 0

    def execute(self, action, value=None, settings=None):
        self.calls.append((action, value))
        return True

    def release_all(self):
        self.releases += 1

    def close(self):
        self.release_all()


class FakeTracker:
    def __init__(self):
        self.hands = [HAND]

    def process(self, data):
        return self.hands

    def close(self):
        pass


class FakeRecognizer:
    def __init__(self):
        self.action = {"name": "left_click"}
        self.resets = 0

    def update(self, hands, timestamp, mode, settings):
        return {"gesture": "pinch", "confidence": 0.99, "action": self.action}

    def reset(self):
        self.resets += 1


@pytest.fixture
def rig():
    controller, tracker, recognizer = FakeController(), FakeTracker(), FakeRecognizer()
    app = create_app(token=TOKEN, controller_factory=lambda: controller,
                     tracker_factory=lambda: tracker, recognizer_factory=lambda: recognizer)
    with TestClient(app, base_url="http://localhost") as client:
        yield client, controller, tracker, recognizer, app


def authenticate(ws):
    ws.send_json({"type": "auth", "token": TOKEN})
    ready = ws.receive_json()
    assert ready["type"] == "ready"
    assert not ready["enabled"]
    assert ready["test_mode"]
    return ready


def arm(ws, test=False):
    ws.send_json({"type": "control", "enabled": True, "test_mode": test})
    return ws.receive_json()


def test_health_does_not_expose_token_and_status_is_authenticated(rig):
    client, *_ = rig
    assert client.get("/api/health").json()["protocol"] == 1
    assert client.get("/api/health").json()["reading_gestures_revision"] == 4
    assert TOKEN not in client.get("/api/health").text
    assert client.get("/api/status").status_code == 401
    assert client.get("/api/status", headers={"Authorization": f"Bearer {TOKEN}"}).status_code == 200
    assert client.get("/api/health", headers={"Host": "attacker.example"}).status_code == 400


def test_presentation_telemetry_and_end_use_authenticated_channel(rig):
    client, controller, *_ = rig
    controller.presentation_status = lambda: dict(provider='powerpoint', current_slide=2, total_slides=4, progress=50)
    with client.websocket_connect('/ws', headers=ORIGIN) as ws:
        authenticate(ws)
        ws.send_json(dict(type='mode', mode='presentation'))
        assert ws.receive_json()['mode'] == 'presentation'
        ws.send_json(dict(type='presentation_status'))
        status = ws.receive_json()
        assert status['type'] == 'presentation_status' and status['total_slides'] == 4
        assert controller.calls == []
        arm(ws)
        ws.send_json(dict(type='action', action='end_presentation', value=1))
        assert ws.receive_json()['executed'] is True
        ws.receive_json()
        assert controller.calls == [('end_presentation', 1)]


def test_telemetry_failure_clears_numbers_without_disabling_tracking(rig):
    client, controller, *_ = rig
    def failed(): raise RuntimeError('Office busy')
    controller.presentation_status = failed
    with client.websocket_connect('/ws', headers=ORIGIN) as ws:
        authenticate(ws)
        ws.send_json(dict(type='mode', mode='presentation'))
        ws.receive_json()
        arm(ws)
        ws.send_json(dict(type='presentation_status'))
        status = ws.receive_json()
        assert status['current_slide'] is None and status['total_slides'] is None
        ws.send_json(dict(type='configure', settings={'sensitivity': 1.1}))
        assert ws.receive_json()['enabled'] is True


@pytest.mark.parametrize("origin", ["https://attacker.example", "null", "http://localhost:5173.evil.test", "http://localhost:9999", ""])
def test_untrusted_websocket_origins_are_rejected(rig, origin):
    client, *_ = rig
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect("/ws", headers={"origin": origin, "host": "localhost"}):
            pass


def test_wrong_token_never_constructs_controlling_session(rig):
    client, controller, _, _, app = rig
    with client.websocket_connect("/ws", headers=ORIGIN) as ws:
        ws.send_json({"type": "auth", "token": "wrong"})
        with pytest.raises(WebSocketDisconnect):
            ws.receive_json()
    assert not app.state.active
    assert not controller.calls


def test_binary_before_authentication_is_cleanly_rejected(rig):
    client, controller, _, _, app = rig
    with client.websocket_connect("/ws", headers=ORIGIN) as ws:
        ws.send_bytes(JPEG)
        with pytest.raises(WebSocketDisconnect) as failure:
            ws.receive_json()
        assert failure.value.code == 1008
    assert not app.state.active
    assert not controller.calls


def test_non_ascii_token_is_rejected_without_server_error(rig):
    client, *_ = rig
    with client.websocket_connect("/ws", headers=ORIGIN) as ws:
        ws.send_json({"type": "auth", "token": "\u0939\u093f\u0928\u094d\u0926\u0940"})
        with pytest.raises(WebSocketDisconnect) as failure:
            ws.receive_json()
        assert failure.value.code == 1008


def test_only_one_authenticated_tab_controls_at_a_time(rig):
    client, *_ = rig
    with client.websocket_connect("/ws", headers=ORIGIN) as first:
        authenticate(first)
        with client.websocket_connect("/ws", headers=ORIGIN) as second:
            second.send_json({"type": "auth", "token": TOKEN})
            with pytest.raises(WebSocketDisconnect):
                second.receive_json()


def test_disabled_and_test_modes_never_execute_desktop_actions(rig):
    client, controller, *_ = rig
    with client.websocket_connect("/ws", headers=ORIGIN) as ws:
        authenticate(ws)
        ws.send_bytes(JPEG)
        assert not ws.receive_json()["executed"]
        arm(ws, test=True)
        ws.send_bytes(JPEG)
        assert not ws.receive_json()["executed"]
        assert not controller.calls
        arm(ws)
        ws.send_bytes(JPEG)
        assert ws.receive_json()["executed"]
    assert controller.calls == [("left_click", None)]
    assert controller.releases > 0


def test_reading_actions_are_forwarded_without_os_input(rig):
    client, controller, _, recognizer, _ = rig
    recognizer.action = {"name": "next_page"}
    with client.websocket_connect("/ws", headers=ORIGIN) as ws:
        authenticate(ws)
        ws.send_json({"type": "mode", "mode": "reading"})
        assert ws.receive_json()["mode"] == "reading"
        arm(ws)
        ws.send_bytes(JPEG)
        assert ws.receive_json()["executed"]
        recognizer.action = {"name": "switch_window"}
        ws.send_bytes(JPEG)
        assert not ws.receive_json()["executed"]
    assert not controller.calls


def test_pause_resume_never_arms_disabled_session():
    controller, recognizer = FakeController(), FakeRecognizer()
    session = ControlSession(controller, recognizer)
    assert not session.dispatch({"name": "activate"})
    assert not session.enabled
    session.enabled, session.test_mode = True, False
    assert session.dispatch({"name": "pause"})
    assert session.paused
    assert not session.dispatch({"name": "left_click"})
    assert session.dispatch({"name": "activate"})
    assert not session.paused
    assert session.dispatch({"name": "left_click"})


def test_stop_clears_state_even_when_os_release_fails():
    class FailedController(FakeController):
        def release_all(self):
            raise RuntimeError("Device disconnected")
    recognizer = FakeRecognizer()
    session = ControlSession(FailedController(), recognizer)
    session.enabled = True
    session.paused = True
    with pytest.raises(RuntimeError):
        session.stop()
    assert not session.enabled
    assert not session.paused
    assert recognizer.resets == 1


def test_lost_hand_releases_input_and_discards_action(rig):
    client, controller, tracker, _, _ = rig
    with client.websocket_connect("/ws", headers=ORIGIN) as ws:
        authenticate(ws)
        arm(ws)
        tracker.hands = []
        before = controller.releases
        ws.send_bytes(JPEG)
        assert not ws.receive_json()["executed"]
        assert controller.releases > before
        assert not controller.calls


def test_unknown_action_or_invalid_settings_disables_control(rig):
    client, controller, *_ = rig
    with client.websocket_connect("/ws", headers=ORIGIN) as ws:
        authenticate(ws)
        arm(ws)
        ws.send_json({"type": "action", "action": "execute_shell", "value": "anything"})
        assert ws.receive_json()["type"] == "error"
        assert not ws.receive_json()["enabled"]
        arm(ws)
        ws.send_json({"type": "configure", "settings": {"confidence_threshold": 0.1}})
        assert ws.receive_json()["type"] == "error"
        assert not ws.receive_json()["enabled"]
    assert not controller.calls


def test_malformed_frame_is_not_accepted_as_tracking(rig):
    client, controller, *_ = rig
    with client.websocket_connect("/ws", headers=ORIGIN) as ws:
        authenticate(ws)
        arm(ws)
        ws.send_bytes(b"this is not a camera image")
        reply = ws.receive_json()
        assert reply["error"]
        assert not reply["enabled"]
    assert not controller.calls


def test_stale_camera_disables_and_releases():
    controller = FakeController()
    app = create_app(token=TOKEN, controller_factory=lambda: controller,
                     tracker_factory=FakeTracker, recognizer_factory=FakeRecognizer, frame_timeout=0.05)
    with TestClient(app, base_url="http://localhost") as client:
        with client.websocket_connect("/ws", headers=ORIGIN) as ws:
            authenticate(ws)
            arm(ws)
            assert ws.receive_json()["type"] == "error"
            assert not ws.receive_json()["enabled"]
    assert controller.releases > 0
    assert not controller.calls


def test_watchdog_disarms_while_inference_is_blocked_and_drops_late_action():
    entered, resume = Event(), Event()

    class SlowTracker(FakeTracker):
        def process(self, data):
            entered.set()
            resume.wait(timeout=3)
            return self.hands

    controller = FakeController()
    app = create_app(token=TOKEN, controller_factory=lambda: controller,
                     tracker_factory=SlowTracker, recognizer_factory=FakeRecognizer, frame_timeout=0.1)
    with TestClient(app, base_url="http://localhost") as client:
        with client.websocket_connect("/ws", headers=ORIGIN) as ws:
            authenticate(ws)
            arm(ws)
            ws.send_bytes(JPEG)
            try:
                assert entered.wait(timeout=1)
                # Receive the watchdog response before permitting inference to finish.
                assert ws.receive_json()["type"] == "error"
                assert not ws.receive_json()["enabled"]
            finally:
                resume.set()
            reply = ws.receive_json()
            assert reply["type"] == "frame"
            assert not reply["executed"]
            assert not reply["enabled"]
    assert not controller.calls


def test_mode_change_releases_drag_and_clears_gesture_pause(rig):
    client, controller, _, recognizer, app = rig
    with client.websocket_connect("/ws", headers=ORIGIN) as ws:
        authenticate(ws)
        arm(ws)
        app.state.session.paused = True
        before = controller.releases
        ws.send_json({"type": "mode", "mode": "reading"})
        reply = ws.receive_json()
        assert reply["enabled"]
        assert not reply["paused"]
        assert reply["mode"] == "reading"
        assert controller.releases > before
        assert recognizer.resets > 0


@pytest.mark.parametrize("value", ["1", True, {}, [1, 2]])
def test_manual_actions_reject_non_numeric_values(rig, value):
    client, controller, *_ = rig
    with client.websocket_connect("/ws", headers=ORIGIN) as ws:
        authenticate(ws)
        arm(ws)
        ws.send_json({"type": "action", "action": "left_click", "value": value})
        assert ws.receive_json()["type"] == "error"
        assert not ws.receive_json()["enabled"]
    assert not controller.calls


def test_configuration_rejects_arbitrary_action_mappings():
    with pytest.raises(ValueError):
        Settings(mappings={"pinch": "shell"})
    with pytest.raises(ValueError):
        Settings(enabled_gestures=["pinch", "pinch"])
    with pytest.raises(ValueError):
        Settings(sensitivity=float("nan"))
    with pytest.raises(ValueError):
        Settings(sensitivity=True)


class FakeGUI:
    FAILSAFE = True

    def __init__(self):
        self.calls = []

    def size(self):
        return (1920, 1080)

    def mouseDown(self, **kwargs):
        self.calls.append(("down", kwargs))

    def mouseUp(self, **kwargs):
        self.calls.append(("up", kwargs))

    def moveTo(self, x, y):
        self.calls.append(("move", (x, y)))


def test_controller_drag_release_and_normalized_cursor_validation():
    gui = FakeGUI()
    controller = SystemController(gui=gui)
    controller.execute("drag_start")
    controller.execute("drag_start")
    assert len(gui.calls) == 1
    controller.release_all()
    assert gui.calls[-1][0] == "up"
    assert gui.FAILSAFE
    assert not controller.dragging
    with pytest.raises(ValueError):
        controller.execute("cursor_move", [float("nan"), 0.5])
    with pytest.raises(ValueError):
        controller.execute("cursor_move", [2, 0.5])
    with pytest.raises(ValueError):
        controller.execute("arbitrary_key")
    controller.execute("cursor_move", [0, 0])
    assert gui.calls[-1] == ("move", (2, 2))


def test_reading_mode_cannot_be_left_by_gesture_action():
    controller = FakeController()
    session = ControlSession(controller, FakeRecognizer())
    session.mode = "reading"
    session.enabled = True
    session.test_mode = False
    assert session.dispatch({"name": "switch_mode"}) is False
    assert session.mode == "reading"
    assert session.enabled
    assert controller.calls == []


def test_horizontal_pan_is_reader_only_without_desktop_input():
    controller = FakeController()
    session = ControlSession(controller, FakeRecognizer())
    session.enabled, session.test_mode = True, False
    session.mode = "reading"
    assert session.dispatch({"name": "scroll_horizontal", "value": 180})
    session.mode = "mouse"
    assert not session.dispatch({"name": "scroll_horizontal", "value": 180})
    assert controller.calls == []


def test_reading_default_ignores_palm_pause_from_custom_mapping(rig):
    client, controller, tracker, recognizer, app = rig
    recognizer.update = lambda *args: {"gesture": "open_palm", "confidence": .99, "action": {"name": "pause"}}
    with client.websocket_connect("/ws", headers=ORIGIN) as ws:
        authenticate(ws)
        ws.send_json({"type": "mode", "mode": "reading"})
        ws.receive_json()
        arm(ws)
        ws.send_bytes(JPEG)
        frame = ws.receive_json()
        assert frame["enabled"] and not frame["paused"]
        assert frame["action"] is None
        assert not frame["executed"]


def test_media_audio_status_and_manual_volume_use_authenticated_socket(rig):
    client, controller, _, _, _ = rig
    controller.audio_status = lambda: dict(volume=32, muted=False, device='Output', error=None)
    with client.websocket_connect('/ws', headers=ORIGIN) as ws:
        authenticate(ws)
        ws.send_json({'type': 'mode', 'mode': 'media'})
        ws.receive_json()
        ws.send_json({'type': 'audio_status'})
        status = ws.receive_json()
        assert status['type'] == 'audio_status' and status['volume'] == 32
        assert controller.calls == []
        arm(ws)
        ws.send_json({'type': 'action', 'action': 'set_volume', 'value': 63})
        assert ws.receive_json()['executed']
        ws.receive_json()
        assert controller.calls == [('set_volume', 63)]


def test_audio_status_failure_does_not_stop_controls(rig):
    client, controller, _, _, app = rig
    def unavailable(): raise OSError('Audio device removed')
    controller.audio_status = unavailable
    with client.websocket_connect('/ws', headers=ORIGIN) as ws:
        authenticate(ws)
        ws.send_json({'type': 'mode', 'mode': 'media'})
        ws.receive_json()
        arm(ws)
        ws.send_json({'type': 'audio_status'})
        result = ws.receive_json()
        assert result['volume'] is None and result['muted'] is None and result['error']
        assert app.state.session.enabled
