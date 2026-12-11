"""Opt-in physical-camera audit; real inference, no desktop input or saved imagery."""
import json
import os
import sys
import time
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import cv2
from gesture_engine import HandTracker, GestureRecognizer

STAGES = [
    ('mouse', 'Open hand, then point and move index finger', 15),
    ('mouse', 'Pinch + release; twice quickly; then hold pinch and move', 18),
    ('mouse', 'Hold THREE fingers for right click; TWO fingers up/down to scroll', 15),
    ('reading', 'THREE fingers: swipe LEFT for next, RIGHT for previous', 15),
    ('reading', 'Pinch/release to zoom OUT; gather five fingertips then BLOOM to zoom IN', 18),
    ('reading', 'Point up/down to scroll; TWO fingers left/right to pan', 15),
    ('browser', 'Open palm swipe left/right; pinch gap wider/narrower for zoom', 15),
    ('presentation', 'Open palm swipe right/left; thumbs up to start; fist to pause', 15),
    ('media', 'Hold open palm; move FIST up/down; TWO fingers swipe left/right', 15),
    ('mouse', 'Remove hand completely, then keep camera view empty', 12),
]

def main():
    from shared.contracts import Settings
    tracker = camera = None
    result = {'physical_camera': False, 'stages': [], 'images_saved': False, 'desktop_actions_sent': False}
    process_start = time.process_time()
    started = time.monotonic()
    try:
        tracker = HandTracker()
        camera = cv2.VideoCapture(0, cv2.CAP_DSHOW)
        if not camera.isOpened():
            raise RuntimeError('Default physical webcam could not be opened; it may be busy or unavailable.')
        camera.set(cv2.CAP_PROP_FRAME_WIDTH, 640)
        camera.set(cv2.CAP_PROP_FRAME_HEIGHT, 480)
        result['physical_camera'] = True
        result['capture'] = [camera.get(cv2.CAP_PROP_FRAME_WIDTH), camera.get(cv2.CAP_PROP_FRAME_HEIGHT)]
        config = Settings().model_dump()
        stop = False
        stages = STAGES if '--follow-up' not in sys.argv else [
            ('mouse', 'Quick pinch-release twice within 0.36s; keep other fingers curled', 20),
            ('browser', 'MIDDLE+RING+LITTLE extended: change thumb-index gap for zoom', 20),
            ('browser', 'Open palm: swipe 1/4 frame LEFT/RIGHT within half a second', 20),
            ('presentation', 'Open palm: swipe 1/4 frame RIGHT/LEFT within half a second', 20),
            ('media', 'TWO fingers: swipe 1/4 frame LEFT/RIGHT within half a second', 20),
        ]
        for mode, prompt, seconds in stages:
            recognizer = GestureRecognizer()
            gestures, actions = Counter(), Counter()
            frames = hand_frames = no_hand_actions = 0
            latencies = []
            deadline = time.monotonic() + seconds
            print(json.dumps({'stage': mode, 'instruction': prompt, 'seconds': seconds}), flush=True)
            while time.monotonic() < deadline:
                tick = time.monotonic()
                ok, frame = camera.read()
                if not ok:
                    raise RuntimeError('Physical camera stopped delivering frames')
                frame = cv2.resize(cv2.flip(frame, 1), (640, 480))
                ok, encoded = cv2.imencode('.jpg', frame, [cv2.IMWRITE_JPEG_QUALITY, 75])
                hands = tracker.process(encoded.tobytes())
                detection = recognizer.update(hands, time.monotonic(), mode, config)
                if not hands and mode != 'reading':
                    recognizer.reset()
                frames += 1
                hand_frames += bool(hands)
                if detection.get('gesture'): gestures[detection['gesture']] += 1
                if detection.get('action'):
                    actions[detection['action']['name']] += 1
                    no_hand_actions += not bool(hands)
                latencies.append((time.monotonic() - tick) * 1000)
                for hand in hands:
                    for point in hand['landmarks']:
                        cv2.circle(frame, (int(point['x'] * 640), int(point['y'] * 480)), 3, (255, 180, 80), -1)
                canvas = cv2.copyMakeBorder(frame, 0, 100, 0, 0, cv2.BORDER_CONSTANT, value=(248, 248, 248))
                cv2.putText(canvas, f'{mode.upper()} | {int(deadline-time.monotonic())}s | Esc to finish', (12, 500), cv2.FONT_HERSHEY_SIMPLEX, .55, (40,40,40), 1)
                # Two lines keep the instructions readable in the camera window.
                words, line, lines = prompt.split(), '', []
                for word in words:
                    if len(line + word) > 70: lines.append(line); line = ''
                    line += word + ' '
                lines.append(line)
                for index, line in enumerate(lines): cv2.putText(canvas, line, (12, 525 + index * 21), cv2.FONT_HERSHEY_SIMPLEX, .43, (40,40,40), 1)
                cv2.imshow('AirControl physical webcam audit - no desktop actions', canvas)
                if cv2.waitKey(max(1, int((1 / 15 - (time.monotonic()-tick)) * 1000))) == 27:
                    stop = True
                    break
            result['stages'].append({'mode': mode, 'instruction': prompt, 'frames': frames, 'hand_frames': hand_frames, 'gestures': dict(gestures), 'actions': dict(actions), 'no_hand_actions': no_hand_actions, 'mean_frame_ms': round(sum(latencies)/max(1,len(latencies)), 2)})
            if stop: result['ended_early'] = True; break
    except Exception as error:
        result['error'] = str(error)
    finally:
        if camera: camera.release()
        if tracker: tracker.close()
        cv2.destroyAllWindows()
        result['duration_seconds'] = round(time.monotonic() - started, 2)
        result['process_cpu_seconds'] = round(time.process_time() - process_start, 2)
        result['cpu_one_core_percent'] = round(100 * result['process_cpu_seconds'] / max(.001,result['duration_seconds']), 1)
        if result['physical_camera']:
            probe = cv2.VideoCapture(0, cv2.CAP_DSHOW)
            result['camera_reopened_after_release'] = bool(probe.isOpened() and probe.read()[0])
            probe.release()
        path = Path('artifacts/audit/physical-webcam-follow-up.json' if '--follow-up' in sys.argv else 'artifacts/audit/physical-webcam.json')
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(result, indent=2), encoding='utf-8')
        print(json.dumps(result), flush=True)

if __name__ == '__main__': main()
