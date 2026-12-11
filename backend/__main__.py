import uvicorn

from backend.app import create_app


if __name__ == "__main__":
    app = create_app()
    print("\nAirControl desktop companion", flush=True)
    print("Open http://127.0.0.1:8000 (or http://localhost:5173 during development).", flush=True)
    print("Paste this session token into the app. It changes each time the companion starts:", flush=True)
    print(f"\n  {app.state.token}\n", flush=True)
    print("Control starts OFF. Close this terminal to stop the companion.\n", flush=True)
    uvicorn.run(app, host="127.0.0.1", port=8000, workers=1, ws_max_size=1_048_576, access_log=False)
