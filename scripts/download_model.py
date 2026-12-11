"""Download Google's official Hand Landmarker bundle once for local inference."""

from pathlib import Path
import hashlib
import os
import urllib.request
import zipfile

URL = "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task"
DESTINATION = Path(__file__).resolve().parents[1] / "gesture_engine" / "models" / "hand_landmarker.task"
EXPECTED_SHA256 = "fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1"


def main():
    if DESTINATION.is_file() and hashlib.sha256(DESTINATION.read_bytes()).hexdigest() == EXPECTED_SHA256:
        print(f"Hand Landmarker model already installed: {DESTINATION}")
        return
    DESTINATION.parent.mkdir(parents=True, exist_ok=True)
    temporary = DESTINATION.with_suffix(".download")
    print("Downloading official Google MediaPipe Hand Landmarker model (about 8 MB)...")
    try:
        request = urllib.request.Request(URL, headers={"User-Agent": "AirControl/1.0"})
        with urllib.request.urlopen(request, timeout=60) as response, temporary.open("wb") as output:
            count = 0
            while chunk := response.read(65536):
                count += len(chunk)
                if count > 20_000_000:
                    raise RuntimeError("Unexpected model size; download stopped.")
                output.write(chunk)
        if not zipfile.is_zipfile(temporary):
            raise RuntimeError("Downloaded file is not a MediaPipe model bundle.")
        if hashlib.sha256(temporary.read_bytes()).hexdigest() != EXPECTED_SHA256:
            raise RuntimeError("Downloaded model checksum did not match the expected Google model.")
        with zipfile.ZipFile(temporary) as bundle:
            names = bundle.namelist()
            if not any("hand_landmarks" in name for name in names):
                raise RuntimeError("Downloaded bundle does not contain hand landmarks.")
        os.replace(temporary, DESTINATION)
        digest = hashlib.sha256(DESTINATION.read_bytes()).hexdigest()
        print(f"Installed: {DESTINATION}\nSHA-256: {digest}")
    finally:
        temporary.unlink(missing_ok=True)


if __name__ == "__main__":
    main()
