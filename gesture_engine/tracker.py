"""MediaPipe Tasks inference. Import native dependencies only when used."""

from pathlib import Path
import time


class HandTracker:
    """Decode mirrored JPEGs and return normalized landmarks for up to two hands.

    Each instance must be called sequentially (MediaPipe VIDEO timestamps increase).
    Webcam ownership stays in the browser so camera switching and permission prompts
    work normally. No frames are saved to disk.
    """

    def __init__(self, model_path: str | Path | None = None):
        path = Path(model_path) if model_path else Path(__file__).parent / "models" / "hand_landmarker.task"
        if not path.is_file():
            raise RuntimeError("Hand tracking model is missing. Run: python scripts/download_model.py")
        try:
            import cv2
            import mediapipe as mp
            import numpy as np
        except ImportError as exc:
            raise RuntimeError("Computer vision dependencies are missing. Run: python -m pip install -r requirements.txt") from exc
        self.cv2, self.mp, self.np = cv2, mp, np
        options = mp.tasks.vision.HandLandmarkerOptions(
            base_options=mp.tasks.BaseOptions(model_asset_path=str(path)),
            running_mode=mp.tasks.vision.RunningMode.VIDEO,
            num_hands=2,
            min_hand_detection_confidence=0.5,
            min_hand_presence_confidence=0.5,
            min_tracking_confidence=0.5,
        )
        self.landmarker = mp.tasks.vision.HandLandmarker.create_from_options(options)
        self._timestamp = 0

    def process(self, jpeg_bytes: bytes) -> list[dict]:
        if not jpeg_bytes or len(jpeg_bytes) > 512_000:
            raise ValueError("Camera frame is empty or exceeds the 500 KB frame limit.")
        # Check dimensions before decoding so compressed oversized images cannot
        # allocate arbitrary native image buffers through this endpoint.
        width, height = _jpeg_dimensions(jpeg_bytes)
        if not 16 <= width <= 640 or not 16 <= height <= 480:
            raise ValueError("Camera frames must be JPEG images no larger than 640 × 480.")
        decoded = self.cv2.imdecode(self.np.frombuffer(jpeg_bytes, dtype=self.np.uint8), self.cv2.IMREAD_COLOR)
        if decoded is None or decoded.ndim != 3:
            raise ValueError("Camera frame is not a valid JPEG image.")
        rgb = self.cv2.cvtColor(decoded, self.cv2.COLOR_BGR2RGB)
        timestamp = max(self._timestamp + 1, int(time.monotonic() * 1000))
        self._timestamp = timestamp
        result = self.landmarker.detect_for_video(self.mp.Image(image_format=self.mp.ImageFormat.SRGB, data=rgb), timestamp)
        hands = []
        for landmarks, categories in zip(result.hand_landmarks, result.handedness):
            handedness = categories[0] if categories else None
            hands.append({
                "landmarks": [{"x": float(p.x), "y": float(p.y), "z": float(p.z)} for p in landmarks],
                "handedness": handedness.category_name if handedness else "Unknown",
                # MediaPipe Tasks exposes handedness classification scores, not
                # per-landmark detection confidence. UI labels this explicitly.
                "confidence": float(handedness.score) if handedness else 0.0,
                "confidence_kind": "handedness",
            })
        return hands

    def close(self):
        self.landmarker.close()


def _jpeg_dimensions(data: bytes) -> tuple[int, int]:
    if data[:2] != b"\xff\xd8":
        raise ValueError("Only JPEG camera frames are accepted.")
    offset = 2
    while offset + 3 < len(data):
        if data[offset] != 0xFF:
            raise ValueError("Invalid JPEG marker.")
        while offset < len(data) and data[offset] == 0xFF:
            offset += 1
        if offset >= len(data):
            break
        marker = data[offset]
        offset += 1
        if marker in (0xD8, 0xD9) or 0xD0 <= marker <= 0xD7 or marker == 0x01:
            continue
        if marker == 0xDA:
            break
        length = int.from_bytes(data[offset:offset + 2], "big")
        if length < 2 or offset + length > len(data):
            break
        if marker in (0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCB, 0xCD, 0xCE, 0xCF):
            if length < 8:
                break
            return int.from_bytes(data[offset + 5:offset + 7], "big"), int.from_bytes(data[offset + 3:offset + 5], "big")
        offset += length
    raise ValueError("JPEG dimensions could not be read.")
