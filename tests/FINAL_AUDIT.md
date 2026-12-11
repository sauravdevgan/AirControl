# AirControl final integration audit

Date: December 4, 2026 (Asia/Calcutta). The initial audit preserved gesture recognition behavior. A subsequent code-only follow-up fixed the reproduced low-frame-rate double-pinch timing issue described below. No pages were redesigned.

## Resumed code-only follow-up

At the user's request, this follow-up did not open the physical webcam or send desktop input.

New geometric replay tests reproduced four failures: two valid quick pinches at 7.5 and 8 FPS emitted a single click in both Mouse and Browser modes. Onset, a validated closed sample, and release of the second pinch require three frame intervals. At 8 FPS that is 375 ms, exceeding the existing 360 ms double-pinch window.

The recognizer now freezes a frame-aware window on the first release: the greater of 360 ms or three median frame intervals plus a 10 ms boundary allowance, capped at 500 ms. Only the five most recent intervals are used. Normal-rate timing stays at 360 ms; at 8 FPS the window is 385 ms. Later stalls cannot stretch a pending deadline. Pinch geometry, the 90 ms closed-pose validation, drag threshold, confidence gates, configured cooldowns, disabled gestures and custom mappings are preserved. Single-frame pinch noise still cannot click.

Whole-hand browser/presentation/media swipes and browser zoom-out passed replay checks at the tested camera cadences. Their recognition logic was not changed; their earlier physical acceptance gaps remain. These geometric tests establish timing/dispatch behavior, not physical detection accuracy.

Validation executed after this fix:

- Full Python suite: **186 passed**, including 37 new camera-cadence and preservation cases.
- Real-companion browser integration subset: **3 passed**, covering authentication rejection, settings confirmation/persistence, and generated video through WebSockets and native MediaPipe. No physical camera or OS input was used.
- The frontend was unchanged; the 40-test full browser run and production build documented below belong to the preceding audit, not a new full-suite run after this timing fix.

Files changed in this follow-up: `gesture_engine/recognizer.py`, `tests/test_camera_cadence.py`, and `tests/FINAL_AUDIT.md`. Restart the companion to load the recognizer update, then pair with its new token. Physical double-pinch reliability still needs a human retest.

## Targeted production fixes

1. **Disconnect cleanup could be cancelled.** Starlette's WebSocket test context cancels its ASGI scope on exit. The endpoint awaited preview cleanup before releasing input, closing the tracker or clearing ownership. Cancellation could skip those operations. Five deterministic delayed-cleanup cases failed before the fix. Cleanup now releases owned input immediately, cancels the watchdog, and shields native resource disposal before clearing the session lock. These cases pass without extending their timeout.
2. **Tracker close could overlap native inference.** Cancelling an `asyncio.to_thread` await does not stop the native worker. A separate deterministic regression reproduced `tracker.close()` running while `process()` was active. Initialization/inference now remain owned across disconnect cancellation until they finish. The new regression passes. Recognition logic is unchanged.
3. **PDF streaming scroll deltas were lost.** Both reader views restarted native smooth scrolling for every gesture delta. An isolated Chrome measurement at the actual 80 ms action cadence moved only 146 of 240 requested pixels. Applying streaming deltas immediately moved all 240. Discrete page navigation keeps its smooth animation; StPageFlip and the intentional wheel-to-page-turn threshold are unchanged. Regression checks cover repeated small horizontal inputs in single, double and standard views.
4. **Failed-worker close left a stale connected indicator.** The two-second close fallback terminated an unresponsive worker without notifying React. Fault injection reproduced a permanently connected indicator. Close completion now runs once through a shared notifier, clearing state and allowing pairing again. The new browser regression passes.

The reported native floating-camera **Connect companion click timeout did not reproduce** in five consecutive dedicated runs or the full-suite runs. An initial reproduction attempt failed because port 5173 had no development server. Playwright now starts or reuses the existing Vite server and waits for readiness. This addresses the missing-server prerequisite; it is not evidence that the historical click timeout's exact cause was identified.

## Production build

`npm run build` passed after the final production changes: TypeScript and Vite completed successfully.

## Python and gesture regression checks

`.venv\Scripts\python.exe -m pytest -q`: **149 passed** after both cancellation fixes. This includes geometric gesture recognition, expansion zoom, browser/media mappings, presentation telemetry/End, input gates, lost-hand release, watchdog behavior, authentication, settings validation and preview cleanup.

The eight preview tests also passed separately after the final backend changes. The existing Starlette/httpx deprecation warning remains. Earlier deliberately failing reproductions are described above; they are not counted as successful validation.

## Browser and PDF regression checks

- Final full `npx playwright test` run: **40 passed in 6.6 minutes** after the production fixes. Includes Dashboard, Air Mouse, Reading, Presentation, Media, Browser and Settings; activation/test/pause/stop gates; navigation; shared capture; stale-state handling; connection failures; persistence/reset; permission denial; unsupported states; and desktop/tablet/mobile widths from 360 to 1440 pixels.
- An earlier full run passed all 39 tests before the additional failed-worker regression was added.
- `npx playwright test tests/browser/desktop-preview.spec.cjs --repeat-each=5 --trace=retain-on-failure`: **5 passed** with the server running. Covers native Chrome tab hiding, minimize, page transitions and stopping preview.
- `node tests/pdf-reader.mjs`: **passed** actual PDF rendering, single/double/scroll navigation, search, outline, bookmark/position persistence, zoom, themes, brightness, responsive resize, fullscreen, corrupt-file recovery, rapid replacement and repeated mount/unmount without animation-frame leaks.
- `node tests/reader-resize.mjs tests/artifacts/reader-fixture.pdf`: **passed**, retaining page 3 when the viewport resizes during a turn.
- New worker-failure regression: **passed**, including pairing again after forced close fallback.
- The strengthened PDF small-delta test also **passed separately** after stopping the manually started Vite server, verifying that Playwright starts/waits for its own development server successfully.

Browser fixtures use synthetic camera input and/or controlled companion events where specified by the tests. The companion integration tests use real FastAPI, WebSockets, OpenCV and MediaPipe. Test fixtures were not added to the production application.

## Physical webcam and hand recognition

The user participated in two prompted physical-webcam sessions using real OpenCV capture, MediaPipe and the existing recognizer. Only counters/timings were saved, not images or landmarks. OS input was disabled during these recognition checks.

| Mode | Recognition observed with physical hands | Not confirmed in these sessions |
| --- | --- | --- |
| Air Mouse | Cursor movement, left click, right click, drag start/end, two-finger vertical scroll | Double-pinch double-click |
| Reading | Three-finger next/previous page; pinch zoom-out; five-finger expansion zoom-in; vertical scroll; horizontal pan | Two-hand zoom was not deliberately validated |
| Browser | Cursor/click/drag and zoom-in events | Reliable back/forward swipes and zoom-out |
| Presentation | Thumbs-up start and fist pause | Reliable next/previous swipes |
| Media | Open-palm playback toggle and fist volume up/down | Reliable previous/next track swipes |

The dedicated empty-camera stage processed 90 frames with no hands and no actions. A hand-loss transition elsewhere emitted a drag release, consistent with the recognizer's cleanup behavior. The camera reopened successfully after release in both sessions.

Some pose transitions were classified as other supported gestures. These sessions do **not** establish zero accidental activations, an accuracy rate, or consistent performance for every person/light level. Fast swipes and double-pinch need a further guided human acceptance pass; their existing thresholds were not loosened to produce a passing result. End Presentation and mute are manual commands, not newly invented gestures.

The first session lasted 157.9 seconds; the follow-up lasted 103.7 seconds. Capture was 640×480, approximately 7.5–10 frames/second. Process CPU averaged 18.3% and 16.3% of one logical core respectively, including capture and inference. These figures are local observations, not a performance guarantee.

`node tests/live_webcam_browser.cjs` additionally exercised the physical webcam through the actual React capture worker and authenticated companion pipeline: **89 frames**, **one getUserMedia request**, 640×480 capture, approximately **50.4 ms mean inference latency**, no browser exceptions, and tracks ended after stopping. No hand was present during this short pipeline check; it is not additional physical gesture evidence.

## Real Windows desktop checks

These used owned temporary windows/documents; input helpers verify the intended foreground window before sending mouse/keyboard actions.

- `python tests/live_powerpoint.py`: **passed** with a real four-slide PowerPoint deck. Reported slide positions 1 → 2 → 1 → 4, totals of 4, progress 25% → 50% → 25% → 100%, actual next/previous keyboard input, and remote COM End. The owned deck/application was closed.
- `node tests/live_desktop_audit.cjs`: **passed** actual cursor movement, left/right/double click and drag/drop. Also passed End/Escape against an owned browser fullscreen presentation surface, and play/pause/next/previous against a real playing Chrome audio session with two generated local audio sources. The window closed afterward. This does not certify Spotify, VLC, native Windows Media Player, Google Slides or PowerPoint Online.
- `python -m tests.live_media_audio`: **passed** Windows absolute volume, mute and unmute. Original output level and mute state were restored exactly.
- `node tests/live_browser_controls.cjs`: **passed** actual Chrome back, forward, scroll up/down and zoom in/out through the system controller. The test used isolated local pages, restored the pointer and closed its window. Focus countdown/cancellation is additionally exercised by browser regression tests.
- `python tests/live_companion_lifecycle.py`: **passed** real uvicorn startup, built-frontend serving, protected status, same-token reconnect, native preview creation/teardown, shutdown with a connected client, new token generation and rejection of the previous token after restart. Controls were never armed. Tokens remained in memory and were not written to the report.

Physical recognition, actual desktop dispatch and UI integration were tested in separate controlled passes. Do not interpret this as a complete physical hand → live application acceptance test for every action.

## Sustained use and resources

The final 180-second browser soak uses native test video through the real capture worker, FastAPI and MediaPipe, with OS input blocked. It visits all seven modes with one shared camera, keeps inference active, disconnects/reconnects without reopening the webcam, verifies controls return off, and verifies camera stop/restart and ended tracks.

Final measured interval:

- Approximately **9.64 inference frames/second**, 1,696 frames between the first/last samples.
- Companion CPU: **13.43% of one logical core** on a 12-logical-CPU machine.
- Companion working set: **171.49 → 173.18 MiB**.
- Native handles: **465 → 457**; threads: **39 → 34**.
- Browser JS heap: **19.45 → 31.26 MiB** before explicit collection; **14.45 MiB** afterward. The test also records frame messages, so raw pre-GC heap growth is not treated as proof of a production leak.
- No browser exceptions, stale capture interruption or duplicate camera acquisition; reconnect and track-release checks passed.

Metrics target the actual Python server PID, not the Windows virtual-environment launcher. An earlier sample targeted the launcher and was discarded. The evidence supports short-session stability; hours-long operation, sleep/resume and every camera/audio driver remain untested.

## Remaining limitations

- The physical gestures listed as unconfirmed above remain a human acceptance gap. No claim of universal gesture reliability is made.
- Browser presentation slide counts/progress remain unsupported. Browser End sends Escape to the foreground browser and requires the presentation to honor Escape; it does not identify Google Slides decks.
- Media title/artist/artwork and authoritative playback state are not exposed by the current companion. Honest unavailable states remain. The active audio test verified playback keys, not new metadata functionality.
- Browser tab management, refresh, automatic browser title/URL detection and background-targeted actions remain unsupported. Foreground focus still matters for keyboard shortcuts.
- Settings retain fixed light appearance, no automatic Windows startup preference, automatic camera quality, and session-only camera selection. Saved gesture settings, reset and companion confirmation are verified. Physical calibration accuracy and switching among multiple hardware webcams were not tested.
- The historical Connect-button timeout was not reproduced under the working environment; do not label it definitively root-caused.
- Existing nonfatal MediaPipe native diagnostic messages and Starlette/httpx deprecation warnings were observed.

## Changed files

Production:

- `backend/app.py` — cancellation-safe resource ownership/cleanup.
- `frontend/src/CompanionConnection.ts` — close notification when a worker fails to respond.
- `pdf_reader/ReaderViews.tsx` — immediate streaming scroll deltas; page-turn animation preserved.

Tests and configuration:

- `playwright.config.cjs` — start/reuse Vite and wait for readiness.
- `tests/test_floating_preview.py` — delayed-cleanup and busy-inference regressions.
- `tests/browser/reading-guards.spec.cjs` — small repeated scroll deltas.
- `tests/browser/connection-recovery.spec.cjs` — failed-worker close/re-pair regression.
- `tests/browser/companion.spec.cjs` — shared-camera/mode navigation and sustained-use audit.
- `tests/companion_harness.py` — actual server PID for test-only process measurements.
- `tests/live_webcam_audit.py` — prompted physical recognition audit.
- `tests/live_webcam_browser.cjs` — physical camera through the actual browser/companion pipeline.
- `tests/native_audit_input.py` — foreground-gated input for owned audit windows.
- `tests/live_desktop_audit.cjs` — actual mouse, browser End and playing-media checks.
- `tests/live_companion_lifecycle.py` — real server startup/shutdown and token rotation checks.
- `tests/FINAL_AUDIT.md` — this report.

Generated evidence is in `artifacts/audit/`; existing browser/PDF screenshot outputs were regenerated by their tests. The original audit did not change page styling, gesture-engine source, system-controller source or application defaults. The later recognizer timing fix and its separate file list are documented in the resumed follow-up above.

## Restart and launch

Stop any old companion in its own terminal with **Ctrl+C**, then run:

```powershell
Set-Location 'D:\1projects1\AirControl-AI'
npm run build
.\.venv\Scripts\python.exe -m backend
```

Open **http://127.0.0.1:8000**. Choose **Connect companion**, paste the new token printed in that terminal into the protected pairing field, and connect. Start the camera, test gestures, then enable live control in the intended mode. Keep the companion terminal open. Each restart invalidates the old token. **Esc in AirControl** or **Stop controls** disables control; Ctrl+C stops the companion.

For frontend development, keep the companion running and use a second terminal:

```powershell
Set-Location 'D:\1projects1\AirControl-AI'
npm run dev
```

Open **http://127.0.0.1:5173** and pair there. Disconnect another paired tab first; the companion permits one owner. The existing `.\scripts\start.ps1` is an alternative production launcher once the build exists.
