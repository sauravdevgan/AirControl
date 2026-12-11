# AirControl

Control your Windows laptop with hand gestures. AirControl uses your webcam for hand tracking, a local Python companion for desktop actions, and a PDF reader for books and documents. No account is required.

## What you can do

- Move and click the mouse, drag, scroll, and zoom.
- Navigate presentations and control Windows media.
- Use browser gestures and read PDFs in single-page, double-page, or scrolling view.
- See the camera and hand tracking in a small floating window when you switch away from the browser tab.

## Requirements

- Windows 10 or 11, 64-bit Python 3.12 or 3.13, and Node.js 22 or newer.
- A webcam and a current version of Chrome or Edge.
- Internet access for the first setup, which downloads dependencies and the hand-tracking model.

## Install and start

Open PowerShell in the project folder and run:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\setup.ps1
powershell -ExecutionPolicy Bypass -File .\scripts\start.ps1
```

Keep the companion terminal open. Then open **http://127.0.0.1:8000** and choose **Open AirControl**.

In AirControl:

1. Choose **Connect companion** and enter the session token printed in the terminal.
2. Start the camera and allow camera access if asked.
3. Try **Test gestures** and open the gesture guide.
4. Enable controls when you are ready. Desktop actions go to whichever Windows application is focused.

Press **Esc** or use the stop control to stop gestures. Press **Ctrl+C** in the companion terminal to shut it down. A new session token is printed each time the companion starts.

## Development mode

Open two PowerShell terminals in the project folder.

Terminal 1 — start the companion:

```powershell
.\.venv\Scripts\python.exe -m backend
```

Terminal 2 — start the web app:

```powershell
npm.cmd run dev
```

Open **http://localhost:5173**. Connect with the token from Terminal 1.

## Common gestures

Gesture meanings depend on the selected mode. Use the in-app gesture guide for the full list.

| Gesture | Common action |
| --- | --- |
| Point with your index finger | Move the cursor in Air Mouse |
| Pinch thumb and index, then release | Click in Air Mouse; zoom out once in Reading |
| Pinch twice quickly | Double-click in Air Mouse |
| Hold a pinch | Drag in Air Mouse; release to drop |
| Swipe three fingers left or right | Turn PDF pages in Reading |
| Expand all five fingers from a compact bud | Zoom in in Reading |
| Swipe left or right with two fingers | Pan the PDF horizontally in Reading |
| Swipe an open hand left or right | Navigate, depending on the selected mode |
| Open palm | Play or pause media; other modes may use it to resume controls |

## Privacy

Webcam frames are processed by the local companion on your laptop. PDF files stay in the browser. AirControl does not require a cloud account or upload your documents.

## Troubleshooting

- **Cannot connect:** make sure the companion is running, use the latest token printed in its terminal, and close any other connected AirControl tab.
- **Camera unavailable:** allow camera access in the browser and Windows privacy settings, then close other apps using the webcam.
- **Hand tracking model missing:** run `\.venv\Scripts\python.exe scripts/download_model.py` from the project folder.

## Tests

```powershell
.\.venv\Scripts\python.exe -m pytest tests -q
npx playwright test
```

See [ARCHITECTURE.md](ARCHITECTURE.md) for implementation details.
