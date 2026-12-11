# AirControl architecture

AirControl runs locally on Windows. React owns the webcam and PDF documents. Binary JPEG frames travel over an authenticated loopback WebSocket to FastAPI; OpenCV decodes them and MediaPipe detects real hand landmarks. A temporal recognizer chooses one gesture/action at a time. The system controller executes only an allowlist of actions after the user explicitly enables control. Reading actions return to the browser and never become desktop keystrokes.

The browser opens the webcam once. `CompanionConnection` transfers a `MediaStreamTrackProcessor` readable stream from a cloned track to `companion.worker.js`. The worker mirrors/scales frames with `OffscreenCanvas`, encodes JPEGs, owns the WebSocket and enforces one outstanding frame; React receives status/gesture events through messages. Capture advances on camera frames, not page timers. On Windows, `backend/floating_preview.py` paints a non-activating, always-on-top window using those same JPEGs and the corresponding MediaPipe landmarks. A bounded latest-frame queue and private subprocess stdin keep GUI painting off the inference path. Authenticated `preview` commands follow page visibility and internal navigation; no additional camera or inference runs. The helper exits when its companion pipe closes. Older/non-Windows companions retain browser video PiP as a fallback. Unsupported background capture APIs produce an actionable error instead of pretending background tracking is reliable. The backend watchdog is unchanged.

## Modules

- `frontend/`: Vite, React, TypeScript, Tailwind, Framer Motion, Lucide; camera transport, dashboard, settings and activity.
- `backend/`: FastAPI application, authenticated WebSocket, input validation, companion lifecycle.
- `gesture_engine/`: MediaPipe Tasks adapter and temporal landmark recognizer.
- `system_controller/`: Windows/PyAutoGUI action adapter and release-on-disconnect safety.
- `pdf_reader/`: React PDF.js reader, StPageFlip book views and local reading state.
- `shared/`: protocol documentation and shared contracts.

## Runtime boundary

The backend listens on 127.0.0.1:8000. Development frontend runs at http://localhost:5173. Production frontend is served by FastAPI. A random session token is printed by the companion and entered in the frontend, retained only in session storage. WebSocket authentication is the first message, never a URL parameter. Validate exact local origins and allow only one controlling client. Camera frames and PDFs never leave the device. Control starts disabled and test mode never performs desktop actions. Disconnection, loss of hand tracking, and emergency stop release held buttons.

## WebSocket protocol v1

Endpoint `/ws`. First text message: `{ "type": "auth", "token": "..." }`.
Server replies `{ "type": "ready", "version": 1, "capabilities": { "system": true, "volume": true }, "settings": {...} }`.

Client messages:

- `{ "type": "configure", "settings": { ...partialSettings } }`
- `{ "type": "control", "enabled": true, "test_mode": false }`
- `{ "type": "mode", "mode": "mouse" | "browser" | "presentation" | "media" | "reading" }`
- `{ "type": "stop" }` releases all held input and disables control.
- `{ "type": "preview", "visible": true | false }` shows/hides the Windows preview when `capabilities.desktop_preview` is true. The companion acknowledges with `preview_status`; preview errors do not authorize or execute desktop actions.
- `{ "type": "action", "action": "...", "value": number? }` for explicit manual mode buttons (still requires enabled control).
- Binary JPEG image, at most 640x480, at most 15 FPS, one outstanding frame.

Frame reply: `{ "type": "frame", "hands": [{ "landmarks": [{"x":0,"y":0,"z":0}], "handedness":"Right", "confidence":0.9 }], "gesture": "open_palm" | null, "confidence": 0.9, "action": {"name":"cursor_move","value": [0.5,0.5]} | null, "executed": false, "enabled": false, "test_mode": true, "mode":"mouse", "fps": 15, "latency_ms": 30, "timestamp": 123, "error": null }`.
Other server messages: `{ "type": "state", "enabled":false,"test_mode":true,"mode":"mouse","settings":{...} }`, `{ "type":"error","message":"..." }`.

Settings keys: sensitivity (0.2–2), scroll_speed (1–10), cursor_speed (0.5–2), pinch_threshold (0.15–0.6, hand-scale normalized), cooldown_ms (200–2000), confidence_threshold (0.5–0.95), smoothing (0.1–0.9), enabled_gestures (string[]), mappings (Record<gesture, action>). Defaults: 1, 3, 1, 0.3, 650, 0.7, 0.35, all gestures, {}. Mode-aware defaults resolve conflicting gestures; custom mappings override discrete actions only.

Gestures: open_palm, index_point, scroll_up, scroll_down, swipe_left, swipe_right, circle, pinch, double_pinch, pinch_hold, three_fingers, closed_fist, pinch_in, pinch_out, two_hand_zoom, fist_up, fist_down, two_finger_swipe_left, two_finger_swipe_right, thumbs_up, two_fingers, five_finger_expansion.

Actions: activate, pause, cursor_move, scroll, scroll_horizontal, previous_page, next_page, browser_back, browser_forward, zoom_in, zoom_out, left_click, double_click, drag_start, drag_end, right_click, volume_up, volume_down, media_play_pause, media_previous, media_next, confirm, switch_mode, next_slide, previous_slide, start_presentation, pause_presentation, end_presentation, switch_window. Continuous actions may include a numeric value or normalized x/y pair. Reading mode resolves page/zoom/scroll/confirm only in the frontend. All images are mirrored before transmission so landmark coordinates match the preview.

Presentation telemetry uses an authenticated `presentation_status` request/response on the existing WebSocket, only in Presentation mode. The frontend polls once per second when the companion advertises `presentation_telemetry`, and expires stale readings after 3.5 seconds. Responses contain provider, state, name, current_slide, total_slides, progress, can_end and reason. PowerPoint COM supplies actual deck positions; unavailable or browser-only telemetry uses null numbers. Progress includes hidden slides and is not a custom-show sequence estimate. The `end_presentation` capability enables a manual-only action with value 1 for PowerPoint COM Exit or 2 for Escape to the foreground browser. Target selection never falls back to a different application. Existing armed/test/paused gates still apply; End is restricted to Presentation mode and excluded from custom gesture mappings.

## Verification

Recognizer tests use explicit landmark fixtures to exercise classification, cooldowns and loss-of-hand cleanup; they are tests, never user-facing simulated tracking. Backend tests verify authentication, origin checks, arming and action allowlists. Frontend must pass TypeScript and a production build, with browser interaction checks where available. Physical camera accuracy and Windows application behavior require hardware acceptance testing.

Reading zoom uses existing landmarks: `five_finger_expansion` emits positive `zoom_in.value` increments after a compact five-tip dwell. The reader clamps zoom to 0.5–2.5 and uses 0.08 for zoom actions without a value. `scroll_horizontal.value` is a signed pixel delta consumed only by the PDF viewport (right positive, left negative). Two-finger motion pans; three-finger motion turns pages. Pinch zooms out once per contact; desktop click/drag behavior is unchanged.
