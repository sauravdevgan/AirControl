"""Native actions only inside the uniquely titled, audit-owned Chrome window."""
import ctypes
import json
import sys
import time
import win32gui
from system_controller.controller import SystemController

ctypes.windll.user32.SetProcessDPIAware()
title, action = sys.argv[1:3]
assert title.startswith('Gesture desktop audit ')
assert action in {'left_click', 'right_click', 'double_click', 'drag', 'media_play_pause', 'media_previous', 'media_next', 'end_presentation'}
windows = []
win32gui.EnumWindows(lambda hwnd, _: windows.append(hwnd) if win32gui.IsWindowVisible(hwnd) and title in win32gui.GetWindowText(hwnd) else None, None)
assert len(windows) == 1, 'No unique owned test window'
target = windows[0]
try: win32gui.SetForegroundWindow(target)
except Exception: pass
time.sleep(.15)
assert win32gui.GetForegroundWindow() == target, 'Test window is not focused; no input sent'
controller = SystemController()
original = controller.gui.position()
def move(point):
    assert win32gui.GetForegroundWindow() == target, 'Focus changed; refusing input'
    x, y, width, height = point
    left, top, right, bottom = win32gui.GetClientRect(target)
    origin = win32gui.ClientToScreen(target, (0,0))
    scale = right / width
    screen = (origin[0] + x*scale, origin[1] + bottom-height*scale + y*scale)
    assert origin[0] <= screen[0] <= origin[0]+right and origin[1] <= screen[1] <= origin[1]+bottom
    sw, sh = controller.gui.size()
    controller.execute('cursor_move', [screen[0]/(sw-1), screen[1]/(sh-1)])

try:
    points = json.loads(sys.argv[3]) if len(sys.argv) > 3 else []
    if points: move(points[0])
    if action == 'drag':
        controller.execute('drag_start')
        a, b = points
        for i in range(1, 11):
            move([a[0]+(b[0]-a[0])*i/10, a[1]+(b[1]-a[1])*i/10, a[2], a[3]])
            time.sleep(.04)
        controller.execute('drag_end')
    else:
        assert win32gui.GetForegroundWindow() == target
        controller.execute(action, 2 if action == 'end_presentation' else None)
    print(json.dumps({'executed': True, 'action': action}))
finally:
    controller.close()
    if points: controller.gui.moveTo(*original)
