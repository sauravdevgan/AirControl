# Browser Controls redesign

The redesigned Browser Controls page uses the existing light design tokens, shared webcam/landmark component, gesture settings, history, authenticated WebSocket and desktop actions. No companion, gesture-engine, protocol or OS-integration changes were made.

## Supported controls

- Scroll up/down: existing `scroll` action, using the configured scroll speed.
- Back/forward: existing `browser_back` / `browser_forward` actions (Alt+Left / Alt+Right).
- Zoom in/out: existing `zoom_in` / `zoom_out` actions (Ctrl+Plus / Ctrl+Minus).
- Existing cursor, click, drag and other gestures remain available. The reference reflects saved custom mappings and disabled gestures, while continuous gestures retain their engine-defined behavior.

Manual quick actions wait three seconds so the user can focus the target browser. No command is sent if AirControl still has focus. Pending commands are cancelled when controls stop, test mode starts, tracking becomes stale, the camera stops, or the user leaves this page. Scrolling requires the pointer over the intended browser content. The companion cannot verify the focused application, so the user must select the correct target.

## Preview and unavailable capabilities

The optional preview uses an actual user-selected `getDisplayMedia` stream with no audio. Its source label comes from the selected video track. It is explicitly distinguished from active-window detection, which the companion does not provide. Sharing is independent of the webcam and is cleaned up on Stop, track termination, page exit, or a late share-picker response after unmount.

The current integration does not support new/close/switch-tab or refresh commands. The page explains this without presenting nonfunctional buttons. No active browser title, tab URL, zoom percentage, screenshot or preview is invented.

## Validation

```powershell
npm run build
.venv\Scripts\python.exe -m pytest tests -q
npx playwright test tests/browser/browser-controls.spec.cjs
node tests/live_browser_controls.cjs
```

- Production build passed.
- All 24 selected browser tests passed in the final run: five Browser Controls tests plus existing Dashboard, Air Mouse, Presentation, Media, camera-backgrounding and real-companion transport regressions. An earlier Air Mouse transient click assertion passed on rerun without source or test changes. The development server was restarted after the interrupted session before the final run.
- All 143 Python tests passed, including browser action dispatch, gates, gesture mappings and existing gesture regressions. The existing Starlette/httpx deprecation warning remains.
- Browser-specific tests cover all six quick actions, focus cancellation, stop/test/pause/stale-frame behavior, custom mappings, settings updates, camera reuse across navigation, preview denial and lifecycle, unsupported capabilities, and 360–1440px layouts.
- The actual Windows/Chrome acceptance test passed all six actions: back, forward, scroll down, scroll up, zoom in, zoom out. It used an isolated Chrome window and temporary localhost pages, checked foreground-window identity before input, restored the pointer after scrolling and closed the test browser afterward. Results are in `artifacts/browser-controls/live-results.json`.
- Automated preview tests replace only the OS picker with a real test MediaStream. The production preview uses the native picker. A manual OS-picker session and physical hand gestures were not tested in this redesign.

## Changed files

- `frontend/src/App.tsx` — route the existing Browser section to the redesigned page; completed page functions and sidebar are unchanged.
- `frontend/src/components/BrowserPage.tsx` — Browser Controls layout, supported actions, gesture reference, activation and existing settings.
- `frontend/src/components/BrowserPreview.tsx` — optional real window-sharing preview and cleanup.
- `frontend/src/browser.css` — styles scoped to Browser Controls.
- `tests/test_browser_controls.py` — action and gesture mapping regressions.
- `tests/browser/browser-controls.spec.cjs` — browser UI/integration, preview and responsive tests.
- `tests/native_browser_input.py` — guarded native-input helper for the isolated Windows test.
- `tests/live_browser_controls.cjs` — actual Windows Chrome acceptance test.
- `tests/BROWSER_VALIDATION.md` — this report.

Build output is regenerated under `frontend/dist`; inspection snapshots and screenshots are under `artifacts/browser-controls`.
