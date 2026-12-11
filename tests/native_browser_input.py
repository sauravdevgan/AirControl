"""Input only to the uniquely titled browser window owned by the live smoke test."""
import json
import sys
import time
import win32gui
from system_controller.controller import SystemController

title, action = sys.argv[1:3]
assert title.startswith('AirControl browser acceptance ')
assert action in {'browser_back', 'browser_forward', 'scroll_up', 'scroll_down', 'zoom_in', 'zoom_out'}
windows = []
win32gui.EnumWindows(lambda hwnd, _: windows.append(hwnd) if win32gui.IsWindowVisible(hwnd) and title in win32gui.GetWindowText(hwnd) else None, None)
if len(windows) != 1:
    print(json.dumps({'executed': False, 'reason': 'No unique test browser window found.'}))
    sys.exit(2)
target = windows[0]
try:
    win32gui.ShowWindow(target, 9)
    win32gui.SetForegroundWindow(target)
except Exception:
    pass
time.sleep(.15)
if win32gui.GetForegroundWindow() != target:
    print(json.dumps({'executed': False, 'reason': 'Windows refused to focus the test browser. No input sent.'}))
    sys.exit(2)
controller = SystemController()
original_pointer = controller.gui.position()
try:
    if action.startswith('scroll_'):
        left, top, right, bottom = win32gui.GetWindowRect(target)
        controller.gui.moveTo((left + right) // 2, (top + bottom) // 2)
    assert win32gui.GetForegroundWindow() == target, 'Focus changed; refusing input.'
    executed = controller.execute('scroll', 4 if action == 'scroll_up' else -4) if action.startswith('scroll_') else controller.execute(action)
    print(json.dumps({'executed': executed, 'action': action}))
finally:
    if action.startswith('scroll_'):
        controller.gui.moveTo(*original_pointer)
    controller.close()
