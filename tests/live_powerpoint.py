"""Explicit opt-in integration check; creates and closes only its own unsaved deck."""
import json
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import pythoncom
import win32com.client
import win32gui
from system_controller.controller import SystemController
from system_controller.presentation import foreground

pythoncom.CoInitialize()
app = deck = None
owned_app = False
evidence = []
try:
    try:
        app = win32com.client.GetActiveObject('PowerPoint.Application')
    except pythoncom.com_error:
        app = win32com.client.Dispatch('PowerPoint.Application')
        owned_app = True
    if app.Presentations.Count:
        print('SKIP: Existing PowerPoint documents are open; leaving them untouched.')
        sys.exit(0)
    app.Visible = True
    deck = app.Presentations.Add()
    for i in range(1, 5):
        slide = deck.Slides.Add(i, 12)
        slide.Shapes.AddTextbox(1, 50, 50, 600, 100).TextFrame.TextRange.Text = f'AirControl verification — slide {i}'
    deck.SlideShowSettings.ShowType = 2  # Windowed slideshow for an owned test surface.
    show = deck.SlideShowSettings.Run()
    controller = SystemController()
    time.sleep(.7)
    def check(number):
        status = controller.presentation_status()
        assert status['provider'] == 'powerpoint', status
        assert status['current_slide'] == number and status['total_slides'] == 4, status
        evidence.append(status)
    show.Activate()
    time.sleep(.2)
    windows = []
    win32gui.EnumWindows(lambda hwnd, _: windows.append((hwnd, win32gui.GetWindowText(hwnd))) if win32gui.IsWindowVisible(hwnd) and 'PowerPoint Slide Show' in win32gui.GetWindowText(hwnd) else None, None)
    if len(windows) == 1:
        try: win32gui.SetForegroundWindow(windows[0][0])
        except Exception: pass  # Windows may refuse foreground stealing.
        time.sleep(.2)
    native = foreground()['process'] == 'powerpnt.exe'
    show_hwnd = win32gui.GetForegroundWindow()
    check(1)
    for action, number in [('next_slide', 2), ('previous_slide', 1)]:
        if native:
            assert win32gui.GetForegroundWindow() == show_hwnd, 'Focus changed; stopping native keyboard check.'
            controller.execute(action)
        elif action == 'next_slide': show.View.Next()
        else: show.View.Previous()
        time.sleep(.4)
        check(number)
    show.View.GotoSlide(4)
    check(4)
    assert controller.execute('end_presentation', 1)
    assert app.SlideShowWindows.Count == 0
    status = controller.presentation_status()
    assert status['state'] in ('editing', 'unsupported') and status['current_slide'] is None, status
    print(json.dumps({'passed': True, 'slide_states': evidence, 'native_next_previous': native, 'remote_end': True}))
finally:
    if deck is not None:
        deck.Saved = True
        deck.Close()
    if owned_app and app is not None:
        app.Quit()
    pythoncom.CoUninitialize()
