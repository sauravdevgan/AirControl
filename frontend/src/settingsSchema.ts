// Mirrors the existing shared/contracts.py ranges. No recognition defaults change.
export const numericSettings = [
  { key: 'sensitivity', title: 'Gesture sensitivity', detail: 'Higher values recognize smaller movements.', min: .2, max: 2, step: .1, unit: '×' },
  { key: 'scroll_speed', title: 'Scroll speed', detail: 'Amount moved by each scroll gesture.', min: 1, max: 10, step: 1, unit: '', integer: true },
  { key: 'cursor_speed', title: 'Cursor speed', detail: 'Screen movement relative to your fingertip.', min: .5, max: 2, step: .1, unit: '×' },
  { key: 'pinch_threshold', title: 'Pinch threshold', detail: 'Thumb-to-index gap relative to hand size. Higher values accept a wider pinch.', min: .15, max: .6, step: .01, unit: '' },
  { key: 'cooldown_ms', title: 'Gesture cooldown', detail: 'Minimum time between discrete actions. Higher values reduce repeated triggers.', min: 200, max: 2000, step: 50, unit: ' ms', integer: true },
  { key: 'confidence_threshold', title: 'Confidence threshold', detail: 'Minimum tracking and gesture confidence. Higher values require clearer detections.', min: .5, max: .95, step: .01, unit: '' },
  { key: 'smoothing', title: 'Cursor smoothing', detail: 'Higher values make the pointer steadier, with a slower response.', min: .1, max: .9, step: .05, unit: '' },
] as const;
export const mappingActions = ['activate','pause','left_click','double_click','right_click','previous_page','next_page','browser_back','browser_forward','zoom_in','zoom_out','volume_up','volume_down','media_play_pause','media_previous','media_next','confirm','switch_mode','next_slide','previous_slide','start_presentation','pause_presentation','switch_window'];
export const customizableGestures = new Set(['open_palm','swipe_left','swipe_right','circle','pinch','double_pinch','three_fingers','closed_fist','two_finger_swipe_left','two_finger_swipe_right','thumbs_up','two_fingers']);

/** Describes existing mode behavior; this never drives recognition or dispatch. */
export function currentGestureAction(id: string, mode: string, mappings: Record<string, string>, palmPause: boolean) {
  const unused = 'Not used in this mode';
  const reading = mode === 'reading';
  const pointer = mode === 'mouse' || mode === 'browser';
  const defaults: Record<string, string> = {
    open_palm: reading ? palmPause ? 'Pause controls' : 'Off in Reading' : mode === 'media' ? 'Play / pause media' : 'Resume controls',
    index_point: pointer ? 'Move cursor' : reading ? 'Use Scroll up / down settings' : unused,
    scroll_up: pointer || reading ? 'Scroll up' : unused,
    scroll_down: pointer || reading ? 'Scroll down' : unused,
    swipe_left: reading ? 'Next page' : mode === 'browser' ? 'Go back' : mode === 'presentation' ? 'Previous slide' : mode === 'media' ? 'Previous track' : 'Previous page',
    swipe_right: reading ? 'Previous page' : mode === 'browser' ? 'Go forward' : mode === 'presentation' ? 'Next slide' : mode === 'media' ? 'Next track' : 'Next page',
    circle: mode === 'media' ? 'Volume up / down' : mode === 'browser' || reading ? 'Page down / up' : unused,
    pinch: reading ? 'Zoom out' : pointer ? 'Left click' : unused,
    double_pinch: pointer ? 'Double click' : unused,
    pinch_hold: pointer ? 'Drag and drop' : reading ? 'Uses Pinch setting' : unused,
    three_fingers: reading ? 'Uses page-swipe settings' : 'Right click',
    closed_fist: mode === 'presentation' ? 'Pause presentation' : 'Pause controls',
    pinch_in: mode === 'browser' ? 'Zoom out' : unused,
    pinch_out: mode === 'browser' ? 'Zoom in' : unused,
    five_finger_expansion: reading ? 'Zoom in' : unused,
    two_hand_zoom: 'Zoom in / out',
    fist_up: mode === 'media' ? 'Volume up' : unused,
    fist_down: mode === 'media' ? 'Volume down' : unused,
    two_finger_swipe_left: reading ? 'Pan left' : 'Previous track',
    two_finger_swipe_right: reading ? 'Pan right' : 'Next track',
    thumbs_up: mode === 'presentation' ? 'Start presentation' : 'Confirm',
    two_fingers: reading ? 'Uses horizontal-pan settings' : 'Switch mode',
  };
  const base = defaults[id] || unused;
  const readingFixed = reading && ['two_fingers','three_fingers','two_finger_swipe_left','two_finger_swipe_right'].includes(id);
  if (customizableGestures.has(id) && mappings[id] && base !== unused && base !== 'Off in Reading' && !readingFixed) return mappings[id].replaceAll('_', ' ').replace(/^./, char => char.toUpperCase());
  return base;
}
