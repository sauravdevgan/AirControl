"""Small Core Audio adapter for the Media page's absolute volume and mute controls."""
from contextlib import contextmanager
import math


@contextmanager
def output_device():
    import comtypes
    from pycaw.pycaw import AudioUtilities
    comtypes.CoInitialize()
    try:
        device = AudioUtilities.GetSpeakers()
        if device is None:
            raise RuntimeError("No Windows playback device found.")
        yield device
    finally:
        comtypes.CoUninitialize()


def unavailable():
    return dict(volume=None, muted=None, device=None,
                error="Windows audio output is unavailable. Check your playback device and PyCaw installation.")


def status():
    try:
        with output_device() as device:
            level = float(device.EndpointVolume.GetMasterVolumeLevelScalar())
            if not math.isfinite(level) or not 0 <= level <= 1:
                return unavailable()
            return dict(volume=round(level * 100), muted=bool(device.EndpointVolume.GetMute()),
                        device=str(device.FriendlyName), error=None)
    except Exception:
        return unavailable()


def execute(name, value):
    if type(value) not in (int, float) or not math.isfinite(value):
        raise ValueError("Audio control requires a finite numeric value.")
    if name == "set_volume" and not 0 <= value <= 100:
        raise ValueError("Volume must be between 0 and 100.")
    if name == "set_mute" and value not in (0, 1):
        raise ValueError("Mute must be 0 or 1.")
    if name not in {"set_volume", "set_mute"}:
        raise ValueError("Unsupported audio control.")
    try:
        with output_device() as device:
            if name == "set_volume":
                device.EndpointVolume.SetMasterVolumeLevelScalar(value / 100, None)
            else:
                device.EndpointVolume.SetMute(int(value), None)
    except Exception as exc:
        raise RuntimeError("Windows audio output could not be changed. Check your playback device.") from exc
    return True
