"""Optional Windows smoke test: restore the exact output volume and mute state."""
import json
from system_controller.audio import output_device
from system_controller.controller import SystemController

controller = SystemController()
with output_device() as device:
    endpoint = device.EndpointVolume
    level, muted = endpoint.GetMasterVolumeLevelScalar(), endpoint.GetMute()
    try:
        target = max(0, round(level * 100) - 1)
        assert controller.execute('set_volume', target)
        assert controller.audio_status()['volume'] == target
        assert controller.execute('set_mute', 1)
        assert controller.audio_status()['muted'] is True
        assert controller.execute('set_mute', 0)
        assert controller.audio_status()['muted'] is False
        print(json.dumps(dict(absolute_volume=True, mute=True, unmute=True)))
    finally:
        endpoint.SetMasterVolumeLevelScalar(level, None)
        endpoint.SetMute(muted, None)
        controller.close()
    assert abs(endpoint.GetMasterVolumeLevelScalar() - level) < .001
    assert endpoint.GetMute() == muted
    print('Original Windows volume and mute state restored.')
