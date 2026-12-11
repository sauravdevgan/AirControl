"""Authenticated, single-owner WebSocket bridge for local desktop control."""
from __future__ import annotations

import asyncio
import contextlib
import hmac
import json
import math
import secrets
import time
import anyio
from collections import deque
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Callable

from fastapi import FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import ValidationError
from starlette.middleware.trustedhost import TrustedHostMiddleware

from shared.contracts import ACTIONS, MODES, READING_ACTIONS, Settings
from system_controller import SystemController
from backend.floating_preview import FloatingPreview

ROOT = Path(__file__).resolve().parent.parent
ORIGINS = frozenset({"http://localhost:5173", "http://127.0.0.1:5173", "http://localhost:8000", "http://127.0.0.1:8000"})
MAX_FRAME_BYTES = 512_000
FRAME_TIMEOUT = 2.0
READING_GESTURES_REVISION = 4


def default_tracker():
    from gesture_engine import HandTracker
    return HandTracker()


def default_recognizer():
    from gesture_engine import GestureRecognizer
    return GestureRecognizer()


class ControlSession:
    def __init__(self, controller: Any, recognizer: Any):
        self.controller = controller
        self.recognizer = recognizer
        self.settings = Settings()
        self.enabled = False
        self.test_mode = True
        self.paused = False
        self.mode = "mouse"
        self.last_frame_at = time.monotonic()
        self.last_manual_at = 0.0
        self.frame_times: deque[float] = deque(maxlen=30)

    def state(self) -> dict:
        return {"type": "state", "enabled": self.enabled, "test_mode": self.test_mode,
                "paused": self.paused, "mode": self.mode, "settings": self.settings.model_dump()}

    def stop(self) -> None:
        self.enabled = False
        self.paused = False
        try:
            self.controller.release_all()
        finally:
            self.recognizer.reset()

    def dispatch(self, action: dict | None) -> bool:
        if not action:
            return False
        name = action.get("name")
        if name not in ACTIONS:
            raise ValueError("Unrecognized action")
        if name == "drag_end":
            self.controller.release_all()
            return self.enabled and not self.test_mode and not self.paused
        if name == "end_presentation" and self.mode != "presentation":
            raise ValueError("End presentation is available only in Presentation mode")
        if name in {"set_volume", "set_mute"} and self.mode != "media":
            raise ValueError("Absolute audio controls are available only in Media mode")
        if not self.enabled or self.test_mode:
            return False
        if name == "activate":
            self.paused = False
            return True
        if name == "pause":
            self.paused = True
            self.controller.release_all()
            return True
        if self.paused:
            return False
        if name == "switch_mode":
            if self.mode == "reading":
                return False
            self.controller.release_all()
            self.mode = MODES[(MODES.index(self.mode) + 1) % len(MODES)]
            self.recognizer.reset()
            return True
        if self.mode == "reading":
            # The PDF viewer consumes these events. Never send desktop input while reading.
            return name in READING_ACTIONS
        if name == "scroll_horizontal":
            return False  # PDF viewport action, never desktop input.
        return self.controller.execute(name, action.get("value"), self.settings.model_dump())


def create_app(*, token: str | None = None, tracker_factory: Callable = default_tracker,
               recognizer_factory: Callable = default_recognizer,
               controller_factory: Callable = SystemController,
               preview_factory: Callable = FloatingPreview,
               frame_timeout: float = FRAME_TIMEOUT) -> FastAPI:
    @asynccontextmanager
    async def lifespan(application):
        yield
        session = application.state.session
        if session:
            with contextlib.suppress(Exception):
                session.stop()

    app = FastAPI(title="AirControl local companion", version="1.0.0", lifespan=lifespan,
                  docs_url=None, redoc_url=None, openapi_url=None)
    app.state.token = token or secrets.token_urlsafe(32)
    app.state.active = False
    app.state.session = None
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost"])

    @app.middleware("http")
    async def local_headers(request: Request, call_next):
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Cache-Control"] = "no-store" if request.url.path.startswith("/api/") else "no-cache"
        return response

    @app.get("/api/health")
    async def health():
        return {"status": "ok", "application": "AirControl", "protocol": 1,
                "reading_gestures_revision": READING_GESTURES_REVISION, "desktop_preview_revision": 1}

    @app.get("/api/status")
    async def status(request: Request):
        if not hmac.compare_digest(request.headers.get("authorization", "").encode(), f"Bearer {app.state.token}".encode()):
            raise HTTPException(401, "A session token is required")
        return {"connected": app.state.active, "state": app.state.session.state() if app.state.session else None}

    @app.websocket("/ws")
    async def websocket_endpoint(ws: WebSocket):
        if ws.headers.get("origin") not in ORIGINS:
            await ws.close(code=1008, reason="Only the local AirControl app may connect")
            return
        await ws.accept()
        try:
            initial = await asyncio.wait_for(ws.receive(), timeout=5)
            raw = initial.get("text")
            if initial["type"] != "websocket.receive" or not isinstance(raw, str):
                raise ValueError("Authentication must be the first text message")
            if len(raw) > 2048:
                raise ValueError("Authentication message too large")
            auth = json.loads(raw)
            if not isinstance(auth, dict) or auth.get("type") != "auth" or not isinstance(auth.get("token"), str):
                raise ValueError("Send the session token first")
            if not hmac.compare_digest(auth["token"].encode(), app.state.token.encode()):
                raise ValueError("Incorrect session token")
        except (ValueError, asyncio.TimeoutError, WebSocketDisconnect, RuntimeError):
            with contextlib.suppress(Exception):
                await ws.close(code=1008, reason="Authentication failed. Check the companion session token.")
            return
        if app.state.active:
            await ws.close(code=1008, reason="Another AirControl tab is connected. Disconnect it first.")
            return
        app.state.active = True
        tracker = None
        controller = None
        session = None
        watchdog = None
        preview = None
        send_lock = asyncio.Lock()

        async def send(payload):
            async with send_lock:
                await ws.send_json(payload)

        async def watch_frames():
            while True:
                await asyncio.sleep(min(frame_timeout / 2, 0.5))
                if session.enabled and time.monotonic() - session.last_frame_at > frame_timeout:
                    session.stop()
                    if preview:
                        preview.set_visible(False)
                    await send({"type": "error", "message": "Camera frames stopped. Controls were disabled; restart the camera and enable controls again."})
                    await send(session.state())

        try:
            controller = controller_factory()
            recognizer = recognizer_factory()
            session = ControlSession(controller, recognizer)
            app.state.session = session
            preview = preview_factory()
            await send({**session.state(), "type": "ready", "version": 1,
                        "reading_gestures_revision": READING_GESTURES_REVISION,
                        "capabilities": {**controller.capabilities, "desktop_preview": bool(preview and preview.available)}})
            watchdog = asyncio.create_task(watch_frames())
            while True:
                message = await ws.receive()
                if message["type"] == "websocket.disconnect":
                    break
                if message.get("bytes") is not None:
                    started = time.monotonic()
                    data = message["bytes"]
                    try:
                        if len(data) > MAX_FRAME_BYTES:
                            raise ValueError("Camera frame exceeds 512 KB")
                        if len(data) < 4 or not data.startswith(b"\xff\xd8"):
                            raise ValueError("Camera frames must be JPEG images")
                        # Browser waits for this reply, preventing an inference backlog.
                        # Cancelling an asyncio worker await does not stop its
                        # native thread. Keep initialization/inference owned until
                        # it finishes, so disconnect cannot close a busy tracker.
                        with anyio.CancelScope(shield=True):
                            if tracker is None:
                                tracker = await asyncio.to_thread(tracker_factory)
                            hands = await asyncio.to_thread(tracker.process, data)
                        if preview:
                            try:
                                preview.update(data, hands, "Paused" if session.paused else "Test mode" if session.test_mode else "Live tracking" if hands else "No hand detected")
                            except RuntimeError as exc:
                                await send({"type": "preview_status", "visible": False, "error": str(exc)})
                                preview.visible = False
                        session.last_frame_at = time.monotonic()
                        session.frame_times.append(session.last_frame_at)
                        result = recognizer.update(hands, session.last_frame_at, session.mode, session.settings.model_dump())
                        if not hands:
                            controller.release_all()
                            # The reader recognizer retains only a short swipe
                            # across a missing frame, never click/hold state.
                            if session.mode != "reading":
                                recognizer.reset()
                        action = result.get("action")
                        # Reader navigation must not inherit global palm-pause mappings.
                        if session.mode == "reading" and result.get("gesture") == "open_palm" and not session.settings.reading_palm_pause and action and action.get("name") == "pause":
                            action = None
                            result["action"] = None
                        executed = session.dispatch(action) if hands else False
                        times = session.frame_times
                        fps = (len(times) - 1) / (times[-1] - times[0]) if len(times) > 1 and times[-1] > times[0] else 0.0
                        await send({"type": "frame", "hands": hands, "gesture": result.get("gesture"),
                                    "confidence": result.get("confidence", 0), "confidence_kind": result.get("confidence_kind", "temporal_heuristic"), "action": result.get("action"),
                                    "executed": executed, "enabled": session.enabled, "test_mode": session.test_mode,
                                    "paused": session.paused, "mode": session.mode, "fps": round(fps, 1),
                                    "latency_ms": round((time.monotonic() - started) * 1000, 1),
                                    "timestamp": time.time() * 1000, "error": None})
                    except Exception as exc:
                        session.stop()
                        if preview:
                            with contextlib.suppress(Exception):
                                preview.set_visible(False)
                        await send({"type": "frame", "hands": [], "gesture": None, "confidence": 0,
                                    "action": None, "executed": False, "enabled": False,
                                    "test_mode": session.test_mode, "paused": False, "mode": session.mode,
                                    "fps": 0, "latency_ms": 0, "timestamp": time.time() * 1000,
                                    "error": f"Tracking stopped: {exc}"})
                    continue
                raw = message.get("text", "")
                try:
                    if len(raw) > 16_384:
                        raise ValueError("Message too large")
                    command = json.loads(raw, parse_constant=lambda _: (_ for _ in ()).throw(ValueError("Invalid numeric value")))
                    if not isinstance(command, dict):
                        raise ValueError("Expected a message object")
                    kind = command.get("type")
                    if kind == "audio_status":
                        if session.mode != "media":
                            continue
                        reader = getattr(controller, "audio_status", None)
                        if reader:
                            from system_controller.audio import unavailable
                            try:
                                audio_state = await asyncio.wait_for(asyncio.to_thread(reader), timeout=1)
                            except Exception:
                                audio_state = unavailable()
                            await send({"type": "audio_status", **audio_state})
                        continue
                    if kind == "presentation_status":
                        if session.mode != "presentation":
                            continue
                        reader = getattr(controller, "presentation_status", None)
                        if reader:
                            try:
                                status = await asyncio.wait_for(asyncio.to_thread(reader), timeout=1)
                            except Exception:
                                from system_controller.presentation import unavailable
                                status = unavailable("Presentation telemetry timed out or is unavailable.")
                            await send({"type": "presentation_status", **status})
                        continue
                    if kind == "preview":
                        if type(command.get("visible")) is not bool:
                            raise ValueError("preview visible must be a boolean")
                        try:
                            if not preview or not preview.available:
                                raise RuntimeError("Desktop mini camera is unavailable. Restart the updated Windows companion.")
                            preview.set_visible(command["visible"])
                            await send({"type": "preview_status", "visible": preview.visible})
                        except (RuntimeError, OSError) as exc:
                            await send({"type": "preview_status", "visible": False, "error": str(exc)})
                        continue
                    if kind == "configure":
                        patch = command.get("settings")
                        if not isinstance(patch, dict):
                            raise ValueError("Settings must be an object")
                        updated = Settings.model_validate({**session.settings.model_dump(), **patch})
                        controller.release_all()
                        recognizer.reset()
                        session.settings = updated
                    elif kind == "control":
                        if type(command.get("enabled")) is not bool or type(command.get("test_mode")) is not bool:
                            raise ValueError("enabled and test_mode must be booleans")
                        session.stop()
                        session.enabled = command["enabled"]
                        if not session.enabled and preview:
                            preview.set_visible(False)
                        session.test_mode = command["test_mode"]
                        session.last_frame_at = time.monotonic()
                    elif kind == "mode":
                        if command.get("mode") not in MODES:
                            raise ValueError("Unknown control mode")
                        controller.release_all()
                        recognizer.reset()
                        session.mode = command["mode"]
                        session.paused = False
                    elif kind == "stop":
                        session.stop()
                        if preview:
                            preview.set_visible(False)
                    elif kind == "action":
                        action = command.get("action")
                        if not isinstance(action, str) or action not in ACTIONS or action in {"cursor_move", "drag_start", "drag_end"}:
                            raise ValueError("Unsupported manual action")
                        value = command.get("value")
                        if value is not None and (type(value) not in (int, float) or not math.isfinite(value)):
                            raise ValueError("Manual action value must be a finite number")
                        now = time.monotonic()
                        if now - session.last_manual_at < 0.15:
                            raise ValueError("Action cooldown: wait a moment")
                        session.last_manual_at = now
                        executed = session.dispatch({"name": action, "value": value})
                        await send({"type": "action", "action": {"name": action, "value": value}, "executed": executed})
                    else:
                        raise ValueError("Unsupported message type")
                    await send(session.state())
                except (ValueError, ValidationError, TypeError, RuntimeError) as exc:
                    session.stop()
                    if preview:
                        with contextlib.suppress(Exception):
                            preview.set_visible(False)
                    await send({"type": "error", "message": str(exc)})
                    await send(session.state())
        except WebSocketDisconnect:
            pass
        except Exception as exc:
            with contextlib.suppress(Exception):
                await send({"type": "error", "message": f"Companion error: {exc}"})
        finally:
            # Stop owned input before any cancellable await. ASGI disconnect
            # cancellation must not skip native cleanup or leave ownership locked.
            if session:
                with contextlib.suppress(Exception):
                    session.stop()
            if watchdog:
                watchdog.cancel()
            with anyio.CancelScope(shield=True):
                try:
                    if watchdog:
                        with contextlib.suppress(asyncio.CancelledError, Exception):
                            await watchdog
                    if preview:
                        with contextlib.suppress(Exception):
                            await asyncio.to_thread(preview.close)
                    if tracker:
                        with contextlib.suppress(Exception):
                            await asyncio.to_thread(tracker.close)
                finally:
                    if controller:
                        with contextlib.suppress(Exception):
                            controller.close()
                    app.state.active = False
                    app.state.session = None
                with contextlib.suppress(Exception):
                    await ws.close()

    dist = ROOT / "frontend" / "dist"
    if dist.is_dir():
        app.mount("/", StaticFiles(directory=str(dist), html=True), name="frontend")
    else:
        @app.get("/")
        async def development_help():
            return JSONResponse({"application": "AirControl", "message": "Frontend build missing. Run npm run build in frontend, then restart the companion. For development, run npm run dev in frontend and open http://localhost:5173."})
    return app
