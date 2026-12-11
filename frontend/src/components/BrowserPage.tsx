import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Camera, Fingerprint, Hand, MousePointer2, Pause, Play, ScanLine, Wifi, ZoomIn, ZoomOut } from 'lucide-react';
import CameraPreview from './CameraPreview';
import BrowserPreview from './BrowserPreview';
import type { AirControl } from '../useAirControl';
import { label } from '../types';
import '../browser.css';

const actions = [
  { name: 'browser_back', title: 'Go back', icon: ArrowLeft },
  { name: 'browser_forward', title: 'Go forward', icon: ArrowRight },
  { name: 'scroll', title: 'Scroll up', direction: 1, icon: ArrowUp },
  { name: 'scroll', title: 'Scroll down', direction: -1, icon: ArrowDown },
  { name: 'zoom_out', title: 'Zoom out', icon: ZoomOut },
  { name: 'zoom_in', title: 'Zoom in', icon: ZoomIn },
];
const actionNames: Record<string, string> = {
  browser_back: 'Go back', browser_forward: 'Go forward', scroll: 'Scroll', cursor_move: 'Move cursor',
  left_click: 'Left click', double_click: 'Double click', right_click: 'Right click', drag_start: 'Start dragging', drag_end: 'Release drag',
  zoom_in: 'Zoom in', zoom_out: 'Zoom out', activate: 'Resume controls', pause: 'Pause controls',
};
const primaryGestures = [
  { id: 'index_point', title: 'Point with an L shape', detail: 'Extend thumb and index; move your index to guide the cursor.', action: 'cursor_move', fixed: true },
  { id: 'scroll_up', title: 'Index finger upward', detail: 'Tuck your thumb, then move your pointing index upward.', action: 'scroll', text: 'Scroll up', fixed: true },
  { id: 'scroll_down', title: 'Index finger downward', detail: 'Keep your thumb tucked and move your index downward.', action: 'scroll', text: 'Scroll down', fixed: true },
  { id: 'swipe_left', title: 'Open hand · swipe left', detail: 'Move your open hand to the left.', action: 'browser_back' },
  { id: 'swipe_right', title: 'Open hand · swipe right', detail: 'Move your open hand to the right.', action: 'browser_forward' },
  { id: 'pinch', title: 'Pinch and release', detail: 'Touch thumb and index briefly, with the other fingers curled.', action: 'left_click' },
  { id: 'pinch_out', title: 'Open-finger pinch · expand', detail: 'Extend the other three fingers; widen the thumb–index gap.', action: 'zoom_in', fixed: true },
  { id: 'pinch_in', title: 'Open-finger pinch · contract', detail: 'Keep the other three fingers extended; narrow the gap.', action: 'zoom_out', fixed: true },
];
type Reference = { id: string; title: string; detail: string; action: string; text?: string; fixed?: boolean };
const moreGestures: Reference[] = [
  { id: 'double_pinch', title: 'Double pinch', detail: 'Pinch and release twice quickly.', action: 'double_click' },
  { id: 'pinch_hold', title: 'Pinch and hold', detail: 'Hold for half a second, move, then release to drop.', action: 'drag_start', text: 'Drag and drop', fixed: true },
  { id: 'three_fingers', title: 'Three fingers', detail: 'Hold index, middle and ring fingers extended.', action: 'right_click' },
  { id: 'two_hand_zoom', title: 'Two-hand pinch', detail: 'Pinch with both hands; move them apart or together.', action: 'zoom_in', text: 'Zoom in / out', fixed: true },
  { id: 'open_palm', title: 'Open palm · hold still', detail: 'Hold still briefly to resume already-enabled controls.', action: 'activate' },
  { id: 'closed_fist', title: 'Closed fist', detail: 'Hold still briefly to pause gesture controls.', action: 'pause' },
  { id: 'circle', title: 'Circular index motion', detail: 'Clockwise sends Page Down; counterclockwise sends Page Up.', action: 'next_page', text: 'Page down / up' },
  { id: 'two_fingers', title: 'Two fingers · hold still', detail: 'Hold index and middle fingers still for one second.', action: 'switch_mode' },
  { id: 'two_finger_swipe_left', title: 'Two fingers · swipe left', detail: 'Changes the media track, not the browser tab.', action: 'media_previous' },
  { id: 'two_finger_swipe_right', title: 'Two fingers · swipe right', detail: 'Changes the media track, not the browser tab.', action: 'media_next' },
  { id: 'thumbs_up', title: 'Thumb up', detail: 'Sends Enter to the focused control.', action: 'confirm' },
];

export default function BrowserPage({ air, onConnect }: { air: AirControl; onConnect: () => void }) {
  const [now, setNow] = useState(() => performance.now());
  const [pending, setPending] = useState<{ title: string; deadline: number } | null>(null);
  const [notice, setNotice] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastFrameAt = useRef(-Infinity);
  const currentAir = useRef(air);
  currentAir.current = air;
  useEffect(() => { if (air.frame) { lastFrameAt.current = performance.now(); setNow(lastFrameAt.current); } }, [air.frame]);
  useEffect(() => {
    const tick = setInterval(() => setNow(performance.now()), 250);
    return () => { clearInterval(tick); if (timer.current) clearTimeout(timer.current); };
  }, []);
  const connected = air.status === 'connected';
  const cameraOn = Boolean(air.stream?.getVideoTracks().some(track => track.readyState === 'live'));
  const tracking = connected && cameraOn && air.frame?.mode === 'browser' && !air.frame.error && now - lastFrameAt.current < 3000;
  const frame = tracking ? air.frame : null;
  const active = air.enabled && !air.testMode;
  const live = Boolean(tracking && active && !air.paused && air.capabilities.system && air.mode === 'browser');
  const cancel = () => { if (timer.current) clearTimeout(timer.current); timer.current = null; setPending(null); };
  useEffect(() => { if (!live) cancel(); }, [live]);
  const queue = (action: typeof actions[number]) => {
    if (!live || timer.current) return;
    const value = action.direction ? action.direction * air.settings.scroll_speed : undefined;
    setPending({ title: action.title, deadline: performance.now() + 3000 }); setNotice('');
    timer.current = setTimeout(() => {
      cancel();
      const current = currentAir.current;
      if (current.status !== 'connected' || current.mode !== 'browser' || !current.enabled || current.testMode || current.paused || !current.capabilities.system || !current.stream?.getVideoTracks().some(track => track.readyState === 'live') || current.frame?.error || performance.now() - lastFrameAt.current >= 3000) return;
      if (document.hasFocus()) { setNotice('No command sent. Try again and focus your target browser before the countdown ends.'); return; }
      current.manualAction(action.name, value);
      setNotice(`${action.title} requested. Check Last command for the companion’s response.`);
    }, 3000);
  };
  const guidance = !connected ? 'Connect the companion to use browser controls.' : !cameraOn ? 'Start your camera, then enable browser controls.'
    : !air.capabilities.system ? 'Desktop input is unavailable. You can still test gesture recognition.'
    : air.paused ? 'Controls are paused. Resume when you are ready.' : !tracking ? 'Waiting for fresh tracking from the gesture engine.'
    : air.enabled && air.testMode ? 'Test mode recognizes gestures without sending desktop actions.'
    : !active ? 'Enable controls, then focus the browser you want to use.' : 'Keep your target browser focused. Scrolling follows your pointer.';
  const lastAction = air.history.find(entry => entry.mode === 'browser' && entry.action in actionNames);
  const toggle = () => !connected ? onConnect() : air.control(!active, false);
  const renderReference = (item: Reference) => {
    const enabled = air.settings.enabled_gestures.includes(item.id);
    const custom = !item.fixed && air.settings.mappings[item.id];
    return <li key={item.id}><span className="browser-gesture-mark"><Hand size={16}/></span><div><strong>{item.title}</strong><p>{custom && item.id === 'circle' ? 'Draw a full circle with your index finger.' : item.detail}</p></div><span className={!enabled ? 'is-disabled' : ''}>{!enabled ? 'Disabled' : custom ? actionNames[custom] || label(custom) : item.text || actionNames[item.action] || label(item.action)}</span></li>;
  };
  return <div className="browser-page">
    <header className="browser-heading"><div><h1>Browser Controls</h1><p>Navigate and interact with your browser using hand gestures.</p></div><div className="browser-enable"><span>Browser controls</span><button className={`switch ${active ? 'on' : ''}`} role="switch" aria-label="Enable browser controls" aria-checked={active} disabled={connected && (!cameraOn || !air.capabilities.system)} onClick={toggle}><span/></button></div></header>
    <div className="browser-status-strip" aria-label="Browser control status"><span className={`browser-status ${connected ? 'is-ready' : ''}`}><i/>{connected ? 'Companion connected' : air.status === 'connecting' ? 'Connecting companion' : 'Companion disconnected'}</span><span className={`browser-status ${tracking ? 'is-ready' : ''}`}><i/>{tracking ? 'Gesture engine running' : connected && cameraOn ? 'Waiting for gesture engine' : 'Gesture engine stopped'}</span><span className="browser-status-tail">Controls the focused app</span></div>
    <div className="browser-workspace"><div className="browser-main"><BrowserPreview/>
      <section className="browser-actions" aria-label="Browser actions"><div className="browser-section-heading"><h2><MousePointer2 size={17}/>Quick actions</h2><span>3-second focus delay</span></div>
        <div className="browser-action-buttons">{actions.map(action => <button key={action.title} className="btn secondary" disabled={!live || Boolean(pending)} onClick={() => queue(action)}><action.icon size={16}/>{action.title}</button>)}</div>
        <div className="browser-command-feedback" role="status">{pending ? <><span><strong>{pending.title} in {Math.max(1, Math.ceil((pending.deadline - now) / 1000))}s.</strong> Switch to your target browser. For scrolling, place your pointer over the page.</span><button className="btn secondary" onClick={() => { cancel(); setNotice('Command cancelled.'); }}>Cancel command</button></> : <p>{notice || (live ? 'Choose an action, then focus your browser within 3 seconds. Commands are cancelled if AirControl keeps focus.' : guidance)}</p>}</div>
        <p className="browser-unsupported">New tab, close tab, tab switching and refresh are not supported by this companion.</p>
      </section>
      <section className="browser-reference" aria-label="Browser gesture reference"><div className="browser-section-heading"><h2><Hand size={17}/>Navigate naturally</h2><span>Your current mappings</span></div><ul>{primaryGestures.map(renderReference)}</ul><details><summary>More gestures and control shortcuts</summary><ul>{moreGestures.map(renderReference)}</ul></details><p className="browser-reference-note">Curl your other fingers to click; extend them to zoom. Two-finger swipes control media, while holding two fingers still switches modes.</p></section>
    </div>
    <aside className="browser-inspector" aria-label="Browser gesture controls"><CameraPreview air={{ ...air, frame }} dashboard/>
      <section className="browser-detection" aria-label="Current browser gesture"><span><Fingerprint size={14}/>Current gesture</span><h2>{frame?.gesture ? label(frame.gesture) : 'Waiting for your hand'}</h2><div><span>{frame?.hands.length ? `${frame.hands.length} hand${frame.hands.length > 1 ? 's' : ''} detected` : 'No hand detected'}</span><span title="Temporal landmark heuristic, not a calibrated probability">{frame?.gesture ? `${Math.round(frame.confidence * 100)}% confidence` : '—'}</span></div><p>{frame?.action ? `${actionNames[frame.action.name] || label(frame.action.name)} · ${frame.executed ? 'Executed' : 'Not executed'}` : 'Your detected action appears here.'}</p></section>
      <section className="browser-activation"><h2>{air.paused ? 'Controls paused' : active ? 'Browser controls enabled' : air.enabled && air.testMode ? 'Testing gestures' : 'Ready when you are'}</h2><p>{guidance}</p>
        {!connected ? <button className="btn secondary full" onClick={onConnect}><Wifi size={15}/>Connect companion</button> : air.paused ? <button className="btn secondary full" onClick={() => air.control(true, air.testMode)}><Play size={15}/>Resume gestures</button> : !cameraOn ? <button className="btn secondary full" disabled={air.cameraBusy} onClick={() => void air.startCamera()}><Camera size={15}/>Start camera for controls</button> : <button className="btn secondary full" onClick={() => air.control(!(air.enabled && air.testMode), true)}><ScanLine size={15}/>{air.enabled && air.testMode ? 'Stop gesture test' : 'Test gestures'}</button>}
        <label className="browser-slider"><span>Sensitivity <output>{air.settings.sensitivity.toFixed(1)}×</output></span><input type="range" aria-label="Browser gesture sensitivity" min={.2} max={2} step={.1} value={air.settings.sensitivity} onChange={event => air.configure({ sensitivity: Number(event.target.value) })} style={{ '--range-progress': `${(air.settings.sensitivity - .2) / 1.8 * 100}%` } as CSSProperties}/><span><small>Precise</small><small>Responsive</small></span></label>
        <label className="browser-slider"><span>Scroll speed <output>{air.settings.scroll_speed}</output></span><input type="range" aria-label="Browser scroll speed" min={1} max={10} step={1} value={air.settings.scroll_speed} onChange={event => air.configure({ scroll_speed: Number(event.target.value) })} style={{ '--range-progress': `${(air.settings.scroll_speed - 1) / 9 * 100}%` } as CSSProperties}/></label>
      </section>
      <section className="browser-last-command" aria-label="Last browser command"><span>Last command</span><strong>{lastAction ? actionNames[lastAction.action] : 'No commands yet'}</strong><p>{lastAction ? `${lastAction.executed ? 'Executed' : 'Not executed'} · ${new Date(lastAction.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : 'Confirmed actions will appear here.'}</p></section>
    </aside></div>
    <footer className="browser-footer"><span><kbd>Esc</kbd> Stop controls while AirControl is focused.</span><span>Move your physical mouse to a screen corner for the desktop fail-safe.</span></footer>
  </div>;
}
