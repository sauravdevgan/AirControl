import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Activity, AudioLines, BookOpen, Camera, Check, ChevronDown, CircleHelp, Command, Cpu, Download, ExternalLink, Fingerprint, Gauge, Globe2, Hand, History, Info, Keyboard, LayoutDashboard, LoaderCircle, Maximize2, Menu, Monitor, MousePointer2, Pause, Play, Power, Presentation, Radio, RotateCcw, ScanLine, Settings2, ShieldCheck, SlidersHorizontal, Sparkles, Square, Volume2, VolumeX, Wifi, WifiOff, X, Zap, SkipBack, SkipForward, CircleStop } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ChevronsUpDown, Mouse, Volume1, ZoomIn, ZoomOut } from 'lucide-react';
import CameraPreview, { HandIllustration } from './components/CameraPreview';
import Dialog from './components/Dialog';
import Calibration from './components/Calibration';
import PresentationPreview from './components/PresentationPreview';
import MediaPage from './components/MediaPage';
import BrowserPage from './components/BrowserPage';
import SettingsPage from './components/SettingsPage';
import { useAirControl } from './useAirControl';
import type { AirControl } from './useAirControl';
import { defaultSettings, gestures, label } from './types';
import type { Mode, Page, Settings } from './types';
import './air-mouse.css';
import './presentation.css';

const PdfReader = lazy(() => import('../../pdf_reader/PdfReader'));
const navSections: { name: string; items: { id: Page; name: string; icon: LucideIcon }[] }[] = [
  { name: 'Workspace', items: [
    { id: 'dashboard', name: 'Dashboard', icon: LayoutDashboard },
    { id: 'mouse', name: 'Air Mouse', icon: MousePointer2 },
    { id: 'reading', name: 'PDF Book Reader', icon: BookOpen },
  ] },
  { name: 'Modes', items: [
    { id: 'presentation', name: 'Presentation Mode', icon: Presentation },
    { id: 'media', name: 'Media Controls', icon: AudioLines },
    { id: 'browser', name: 'Browser', icon: Globe2 },
  ] },
  { name: 'Preferences', items: [
    { id: 'settings', name: 'Gesture Settings', icon: Settings2 },
    { id: 'history', name: 'Activity History', icon: History },
  ] },
];

function Brand() { return <div className="brand"><div className="brand-mark"><i/><i/><i/></div><span>AirControl</span></div>; }
function Switch({ on, onChange, label: accessibleLabel, disabled = false }: { on: boolean; onChange: () => void; label: string; disabled?: boolean }) {
  return <button type="button" className={`switch ${on ? 'on' : ''}`} role="switch" aria-checked={on} aria-label={accessibleLabel} onClick={onChange} disabled={disabled}><span/></button>;
}
function Slider({ title, detail, value, min, max, step, unit = '', onChange }: { title: string; detail?: string; value: number; min: number; max: number; step: number; unit?: string; onChange: (value: number) => void }) {
  return <label className="slider-control"><div><span>{title}</span><output>{Number(value.toFixed(2))}{unit}</output></div>{detail && <p>{detail}</p>}<input type="range" aria-label={title} min={min} max={max} step={step} value={value} onChange={e => onChange(Number(e.target.value))} style={{ '--range-progress': `${(value - min) / (max - min) * 100}%` } as React.CSSProperties}/></label>;
}

function ConnectionDialog({ air, open, onClose }: { air: AirControl; open: boolean; onClose: () => void }) {
  const [token, setToken] = useState(() => { try { return sessionStorage.getItem('aircontrol.token') || ''; } catch { return ''; } });
  useEffect(() => { if (air.status === 'connected' && open) onClose(); }, [air.status, open, onClose]);
  return <Dialog open={open} onClose={onClose} title="Connect your desktop companion">
    <div className="connect-illustration"><Monitor size={30}/><span/><Hand size={30}/></div>
    <p className="dialog-copy">Your companion runs hand tracking and desktop actions privately on this laptop.</p>
    <ol className="setup-steps"><li><span>1</span><div>Start the Python companion from the project folder.<code>python -m backend</code></div></li><li><span>2</span><div>Copy the session token printed in its terminal.</div></li><li><span>3</span><div>Paste it below to pair this browser.</div></li></ol>
    <form onSubmit={e => { e.preventDefault(); air.connect(token); }}><label className="field-label" htmlFor="companion-token">Session token</label><input id="companion-token" type="password" autoComplete="off" placeholder="Paste your companion’s session token" value={token} onChange={e => setToken(e.target.value)} required minLength={16}/>
    {air.error && <p className="inline-error" role="alert">{air.error}</p>}
    <button className="btn primary full" disabled={token.trim().length < 16 || air.status === 'connecting'}>{air.status === 'connecting' ? <LoaderCircle size={17} className="spin"/> : <Wifi size={17}/>} {air.status === 'connecting' ? 'Connecting…' : 'Connect companion'}</button></form>
    <p className="privacy-caption"><ShieldCheck size={14}/> PDFs and camera frames never leave this device.</p>
  </Dialog>;
}

function Guide({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [selected, setSelected] = useState('open_palm');
  const current = gestures.find(g => g[0] === selected)!;
  return <Dialog open={open} onClose={onClose} title="A new kind of hands-on" wide>
    <p className="dialog-copy">Keep your hand in the camera frame, about an arm’s length away. Use good lighting and make one gesture at a time.</p>
    <div className="tutorial-layout"><div className="tutorial-visual"><HandIllustration/><span className="eyebrow">GESTURE GUIDE</span><h3>{current[1]}</h3><p>{current[2]}</p></div><div className="tutorial-list">{gestures.map(([id, name]) => <button key={id} className={id === selected ? 'selected' : ''} onClick={() => setSelected(id)}><Hand size={15}/>{name}{id === selected && <Check size={15}/>}</button>)}</div></div>
    <div className="tip"><ShieldCheck size={18}/><p>Start with <strong>Test gestures</strong>. You’ll see recognition feedback without sending desktop actions. Press <kbd>Esc</kbd> at any time to stop controls while this window is focused.</p></div>
  </Dialog>;
}

function ControlPanel({ air, onConnect, dashboard = false }: { air: AirControl; onConnect: () => void; dashboard?: boolean }) {
  const current = air.frame?.gesture;
  return <aside className="control-column">
    <section className="panel control-panel"><div className="panel-heading"><div><Radio size={17}/><h2>Gesture control</h2></div><Switch on={air.enabled && !air.testMode} label="Enable live gesture control" onChange={() => air.status !== 'connected' ? onConnect() : air.control(!(air.enabled && !air.testMode), false)}/></div>
      <div className={`control-state ${air.enabled && !air.testMode ? 'active' : ''}`}><span className="state-icon"><Hand size={21}/></span><div><strong>{air.enabled ? air.testMode ? 'Test mode is on' : air.paused ? 'Gestures paused' : 'You’re in control' : 'Ready when you are'}</strong><p>{air.enabled ? air.testMode ? 'Recognition only. No desktop actions.' : air.paused ? 'Resume when you’re ready.' : 'Your gestures become actions.' : 'Enable to start interacting.'}</p></div></div>
      {air.enabled && air.paused && <button className="btn secondary full test-button" onClick={() => air.control(true, air.testMode)}><Play size={16}/>Resume gestures</button>}
      <div className="divider"/>
      <label className="field-label" htmlFor="active-mode">CONTROL MODE</label><div className="select-wrap"><MousePointer2 size={16}/><select id="active-mode" value={air.mode} onChange={e => air.setMode(e.target.value as Mode)}><option value="mouse">Air Mouse</option><option value="browser">Browser</option><option value="presentation">Presentation</option><option value="media">Media Controls</option><option value="reading">Reading</option></select><ChevronDown size={15}/></div>
      <Slider title="Sensitivity" value={air.settings.sensitivity} min={0.2} max={2} step={0.1} unit="×" onChange={sensitivity => air.configure({ sensitivity })}/><div className="range-captions"><span>Precise</span><span>Responsive</span></div>
      <button className="btn secondary full test-button" onClick={() => air.status !== 'connected' ? onConnect() : air.control(!(air.enabled && air.testMode), true)}><ScanLine size={16}/>{air.enabled && air.testMode ? 'Stop gesture test' : 'Test gestures'}</button>
    </section>
    <section className="panel detection-panel"><div className="panel-heading"><div><Fingerprint size={17}/><h2>{dashboard ? 'Current gesture' : 'Live detection'}</h2></div><span className={dashboard ? `dashboard-gesture-state ${air.enabled && !air.testMode && !air.paused ? 'is-active' : ''}` : `dot ${air.frame?.hands.length ? 'green' : ''}`}>{dashboard && (air.enabled && !air.testMode && !air.paused ? 'Active' : 'Inactive')}</span></div>{!dashboard && <div className="detected-icon"><Hand size={33} strokeWidth={1.25}/></div>}<span className="eyebrow">CURRENT GESTURE</span><h3>{current ? label(current) : 'No gesture yet'}</h3><p>{current ? `${air.frame?.hands[0]?.handedness || ''} hand · ${air.mode} mode` : 'Your next move will appear here'}</p><div className="confidence-row"><span>Recognition confidence <abbr title="Temporal landmark heuristic, not a calibrated probability">ⓘ</abbr></span><strong>{current ? `${Math.round((air.frame?.confidence || 0) * 100)}%` : '—'}</strong></div><div className="confidence-track"><div style={{ width: `${current ? (air.frame?.confidence || 0) * 100 : 0}%` }}/></div><div className="action-readout"><Zap size={14}/><span>{air.frame?.action ? label(air.frame.action.name) : 'Waiting for an action'}</span>{air.frame?.action && <small>{air.frame.executed ? 'Executed' : 'Preview'}</small>}</div></section>
    {!dashboard && <div className="local-note"><ShieldCheck size={19}/><div><strong>Private by design</strong><p>On-device vision. No uploads.<br/>Your space stays yours.</p></div></div>}
  </aside>;
}

function ActivityList({ air, limit, expanded = false, dashboard = false }: { air: AirControl; limit?: number; expanded?: boolean; dashboard?: boolean }) {
  const items = limit ? air.history.slice(0, limit) : air.history;
  return items.length ? <div className={`activity-list ${expanded ? 'expanded' : ''}`}>{items.map(item => <div className="activity-row" key={item.id}><span className={`activity-icon ${item.executed ? 'executed' : ''}`}><Hand size={16}/></span><div><strong>{label(item.gesture)}</strong><span>{label(item.action)}{expanded ? ` · ${label(item.mode)} mode · ${Math.round(item.confidence * 100)}% confidence` : ''}</span></div><span className={`activity-badge ${item.executed ? 'executed' : ''}`}>{item.executed ? 'Executed' : 'Tested'}</span><time dateTime={new Date(item.time).toISOString()}>{new Date(item.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: expanded ? '2-digit' : undefined })}</time></div>)}</div>
    : <div className="activity-empty"><History size={24} strokeWidth={1.4}/><div><strong>{dashboard ? 'Your activity starts here' : 'A fresh start.'}</strong><p>{dashboard ? 'Recognized gestures and completed actions will appear as you use AirControl.' : 'Your recognized gestures will appear here as you interact.'}</p></div><span>No activity yet</span></div>;
}

function Dashboard({ air, navigate, onGuide, onConnect }: { air: AirControl; navigate: (page: Page) => void; onGuide: () => void; onConnect: () => void }) {
  const [freshFrame, setFreshFrame] = useState(false);
  const [actionCooling, setActionCooling] = useState(false);
  const lastActionAt = useRef(-Infinity);
  useEffect(() => {
    setFreshFrame(Boolean(air.frame && air.stream && air.status === 'connected'));
    const expiry = setTimeout(() => setFreshFrame(false), 3000);
    return () => clearTimeout(expiry);
  }, [air.frame, air.stream, air.status]);
  useEffect(() => {
    if (!actionCooling) return;
    const timer = setTimeout(() => setActionCooling(false), 250);
    return () => clearTimeout(timer);
  }, [actionCooling]);

  const cameraConnected = Boolean(air.stream?.getVideoTracks().some(track => track.readyState === 'live'));
  const engineRunning = cameraConnected && air.status === 'connected' && freshFrame && !air.frame?.error;
  const currentFrame = engineRunning ? air.frame : null;
  const dashboardAir = { ...air, frame: currentFrame };
  const handCount = currentFrame?.hands.length || 0;
  const desktopReady = engineRunning && air.enabled && !air.testMode && !air.paused && air.capabilities.system;
  const controlHint = air.status !== 'connected' ? 'Connect your companion, start the camera, and enable live control.'
    : !cameraConnected ? 'Start the camera, then enable live control to use desktop actions.'
    : !engineRunning ? 'Waiting for the gesture engine. Keep the camera running.'
    : !air.capabilities.system ? 'Desktop actions are unavailable on this companion.'
    : !air.enabled || air.testMode ? 'Enable live control to use desktop actions.'
    : air.paused ? 'Resume gesture control to use desktop actions.'
    : 'Actions go to the focused app. Use gestures when working in another window.';
  const modeName: Record<Mode, string> = { mouse: 'Air Mouse', browser: 'Browser', presentation: 'Presentation', media: 'Media', reading: 'Reading' };
  const runAction = (name: string, value?: number) => {
    if (!desktopReady || performance.now() - lastActionAt.current < 250) return;
    lastActionAt.current = performance.now();
    setActionCooling(true);
    air.manualAction(name, value);
  };
  const actionButton = (name: string, action: string, Icon: LucideIcon, value?: number, volume = false) => (
    <button className="dashboard-action-button" aria-label={name}
      title={!desktopReady ? controlHint : volume && !air.capabilities.volume ? 'Windows audio output is unavailable.' : name}
      disabled={!desktopReady || actionCooling || (volume && !air.capabilities.volume)} onClick={() => runAction(action, value)}>
      <Icon size={17} aria-hidden="true"/>
    </button>
  );

  return <div className="dashboard-page">
    <header className="dashboard-heading">
      <div><h1>Dashboard</h1><p>Your hands. Your laptop. Complete control.</p></div>
      <div className="dashboard-header-status">
        <span className={cameraConnected ? 'is-connected' : ''}><Camera size={15}/>{cameraConnected ? 'Camera connected' : 'Camera disconnected'}</span>
        <span className={engineRunning ? 'is-connected' : ''}><span className="dashboard-status-dot"/>{engineRunning ? 'Engine running' : air.status === 'connected' && cameraConnected ? 'Engine waiting' : 'Engine stopped'}</span>
        <button className="icon-button dashboard-settings-button" title="Gesture settings" aria-label="Open gesture settings" onClick={() => navigate('settings')}><Settings2 size={18}/></button>
      </div>
    </header>

    <div className="dashboard-workspace">
      <div className="dashboard-workspace-main">
        <CameraPreview air={dashboardAir} dashboard/>
        <section className="dashboard-quick-controls" aria-labelledby="dashboard-quick-title">
          <div className="dashboard-section-heading"><h2 id="dashboard-quick-title">Quick controls</h2><span>Desktop actions</span></div>
          <div className="dashboard-quick-grid">
            <div className="dashboard-quick-group">
              <span><Mouse size={16}/>Mouse Control</span>
              <button className={`dashboard-mode-shortcut ${air.mode === 'mouse' ? 'selected' : ''}`} aria-label="Select mouse control" aria-pressed={air.mode === 'mouse'} onClick={() => air.setMode('mouse')}><MousePointer2 size={16}/>{air.mode === 'mouse' ? 'Selected' : 'Select mode'}</button>
            </div>
            <div className="dashboard-quick-group"><span><ChevronsUpDown size={16}/>Scroll</span><div>{actionButton('Scroll up', 'scroll', ArrowUp, air.settings.scroll_speed)}{actionButton('Scroll down', 'scroll', ArrowDown, -air.settings.scroll_speed)}</div></div>
            <div className="dashboard-quick-group"><span><ZoomIn size={16}/>Zoom</span><div>{actionButton('Zoom out', 'zoom_out', ZoomOut)}{actionButton('Zoom in', 'zoom_in', ZoomIn)}</div></div>
            <div className="dashboard-quick-group"><span><Play size={16}/>Play / Pause</span><div>{actionButton('Play or pause media', 'media_play_pause', Play)}</div></div>
            <div className="dashboard-quick-group"><span><BookOpen size={16}/>Page</span><div>{actionButton('Previous page', 'previous_page', ArrowLeft)}{actionButton('Next page', 'next_page', ArrowRight)}</div></div>
            <div className="dashboard-quick-group"><span><Volume2 size={16}/>Volume</span><div>{actionButton('Lower volume', 'volume_down', Volume1, undefined, true)}{actionButton('Raise volume', 'volume_up', Volume2, undefined, true)}</div></div>
          </div>
          <p className="dashboard-control-hint">{controlHint}</p>
        </section>
      </div>
      <ControlPanel air={dashboardAir} onConnect={onConnect} dashboard/>
    </div>

    <section className="dashboard-engine-status" aria-label="Gesture engine status">
      <dl>
        <div><dt><Camera size={15}/>Webcam</dt><dd className={cameraConnected ? 'is-connected' : ''}><span className="dashboard-status-dot"/>{cameraConnected ? 'Connected' : 'Disconnected'}</dd></div>
        <div><dt><Hand size={15}/>Hand detection</dt><dd className={handCount ? 'is-connected' : ''}><span className="dashboard-status-dot"/>{handCount ? `${handCount} hand${handCount > 1 ? 's' : ''} detected` : 'No hand detected'}</dd></div>
        <div><dt><Cpu size={15}/>Gesture engine</dt><dd className={engineRunning ? 'is-connected' : ''}><span className="dashboard-status-dot"/>{engineRunning ? 'Running' : cameraConnected && air.status === 'connected' ? 'Waiting for frames' : 'Stopped'}</dd></div>
        <div><dt><MousePointer2 size={15}/>Control mode</dt><dd>{modeName[air.mode]}</dd></div>
      </dl>
    </section>

    <section className="dashboard-activity" aria-labelledby="dashboard-activity-title">
      <div className="dashboard-section-heading"><h2 id="dashboard-activity-title">Recent activity</h2><button className="text-button" onClick={() => navigate('history')}>View all activity<ArrowRight size={14}/></button></div>
      <ActivityList air={air} limit={4} dashboard/>
    </section>
    <footer className="dashboard-footer"><span><ShieldCheck size={14}/>Private by design. Processed on your device.</span><div><button className="text-button" onClick={onGuide}><CircleHelp size={14}/>Gesture guide</button><span><kbd>Esc</kbd> to stop controls</span></div></footer>
  </div>;
}

const modeDetail: Record<Exclude<Mode,'reading'>, { title: string; subtitle: string; items: [string,string,LucideIcon][] }> = {
  mouse: { title:'A pointer with a personal touch.',subtitle:'Turn a small movement into a precise click, scroll, or drag.',items:[['Point','Move your index finger to guide the cursor.',MousePointer2],['Pinch & release','A quick pinch clicks. Two quick pinches double-click.',Fingerprint],['Pinch & hold','Hold to drag. Release your fingers to drop.',Hand],['Three fingers','Show index, middle, and ring fingers to right-click.',Command]] },
  presentation: { title:'Stay in the moment.',subtitle:'Move through your presentation while keeping your audience in focus.',items:[['Swipe right','Advance to the next slide.',Presentation],['Swipe left','Return to the previous slide.',Presentation],['Thumbs up','Start your presentation with F5.',Play],['Closed fist','Pause the presentation with a black screen.',Pause]] },
  media: { title:'Set your own rhythm.',subtitle:'Playback, tracks, and volume. All a gesture away.',items:[['Open palm','Play or pause your media.',Play],['Move a fist','Raise or lower your hand to adjust the volume.',Volume2],['Two-finger swipe','Swipe left or right to change tracks.',AudioLines],['Draw a circle','Circle your index finger to adjust the volume.',RotateCcw]] },
  browser: { title:'Explore at your own pace.',subtitle:'Scroll, navigate, and zoom in your active browser window.',items:[['Point & move','Extend thumb and index in an L to move the cursor. Tuck your thumb and move your index vertically to scroll.',MousePointer2],['Swipe hand','Move left to go back, right to go forward.',Globe2],['Pinch','Pinch and release to click a link.',Fingerprint],['Open-finger pinch','Keep your other three fingers extended; vary the pinch gap to zoom.',Maximize2]] },
};

function AirMousePage({ air, onConnect }: { air: AirControl; onConnect: () => void }) {
  const [now, setNow] = useState(() => performance.now());
  const lastFrameAt = useRef(-Infinity);
  const lastFrame = useRef<AirControl['frame']>(null);
  const lastHistoryId = useRef(air.history[0]?.id);
  const [events, setEvents] = useState<Record<string, { at: number; executed: boolean }>>({});
  const [drag, setDrag] = useState<'active' | 'preview' | null>(null);
  useEffect(() => {
    setEvents({});
    setDrag(null);
  }, [air.enabled, air.testMode, air.paused, air.status, air.stream]);
  useEffect(() => {
    // History retains discrete events even if React batches several frames.
    const previous = air.history.findIndex(entry => entry.id === lastHistoryId.current);
    const incoming = previous < 0 ? air.history : air.history.slice(0, previous);
    lastHistoryId.current = air.history[0]?.id;
    for (const entry of [...incoming].reverse()) {
      if (entry.mode !== 'mouse' || Date.now() - entry.time > 1500) continue;
      const at = performance.now() - Math.max(0, Date.now() - entry.time);
      setEvents(current => ({ ...current, [entry.action]: { at, executed: entry.executed } }));
      if (entry.action === 'drag_start') setDrag(entry.executed ? 'active' : 'preview');
      if (entry.action === 'drag_end') setDrag(null);
    }
  }, [air.history]);
  useEffect(() => {
    const timer = setInterval(() => setNow(performance.now()), 250);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!air.frame) return;
    const at = performance.now();
    lastFrame.current = air.frame;
    lastFrameAt.current = at;
    setNow(at);
    const action = air.frame.action;
    if (action) {
      setEvents(previous => ({ ...previous, [action.name]: { at, executed: air.frame!.executed } }));
      if (action.name === 'drag_start') setDrag(air.frame.executed ? 'active' : 'preview');
      if (action.name === 'drag_end') setDrag(null);
    }
    if (!air.frame.hands.length) setDrag(null);
  }, [air.frame]);
  const cameraOn = Boolean(air.stream?.getVideoTracks().some(track => track.readyState === 'live'));
  const tracking = cameraOn && air.status === 'connected' && air.frame?.mode === 'mouse' && !air.frame.error && (air.frame !== lastFrame.current || now - lastFrameAt.current < 2500);
  const frame = tracking ? air.frame : null;
  const selected = air.enabled && !air.testMode;
  const live = selected && !air.paused && air.status === 'connected' && air.capabilities.system && cameraOn;
  useEffect(() => { if (!tracking) setDrag(null); }, [tracking]);

  const feedback = (action: string, executed: string, idle = 'Not detected', duration = 1200) => {
    const event = events[action];
    return tracking && event && now - event.at < duration
      ? { text: event.executed ? executed : 'Preview', tone: event.executed ? 'executed' : 'preview' }
      : { text: idle, tone: '' };
  };
  const cursor = feedback('cursor_move', 'Moving', !tracking ? 'Not tracking' : !frame?.hands.length ? 'Waiting for hand' : 'Ready', 500);
  const rows = [
    { title: 'Cursor movement', icon: MousePointer2, ...cursor },
    { title: 'Left click', icon: Mouse, ...feedback('left_click', 'Clicked') },
    { title: 'Right click', icon: Mouse, ...feedback('right_click', 'Clicked') },
    { title: 'Double click', icon: Fingerprint, ...feedback('double_click', 'Double-clicked') },
    { title: 'Drag & drop', icon: Hand, ...(drag && tracking && air.enabled && !air.paused
      ? { text: drag === 'active' ? 'Holding' : 'Preview drag', tone: drag === 'active' ? 'executed' : 'preview' }
      : feedback('drag_end', 'Released', 'Not dragging')) },
    { title: 'Scroll', icon: ChevronsUpDown, ...feedback('scroll', 'Scrolling') },
  ];
  const toggleControl = () => air.status !== 'connected' ? onConnect() : air.control(!selected, false);
  const guidance = air.status !== 'connected' ? 'Connect the desktop companion to control your mouse.'
    : !cameraOn ? 'Start your camera before enabling control.'
    : !air.capabilities.system ? 'Desktop input is unavailable. You can still test gesture detection.'
    : air.paused ? 'Mouse control is paused. Resume when you are ready.'
    : air.testMode && air.enabled ? 'Test mode: recognition only. Your cursor will not move.'
    : live ? 'Your gestures control the cursor across your laptop.' : 'Enable control when you are ready to move your cursor.';
  const references: { gesture: string; action: string; id?: string; icon: LucideIcon }[] = [
    { gesture: 'Point your index finger', action: 'Move cursor', icon: MousePointer2 },
    { gesture: 'Pinch thumb + index, then release', action: 'Left click', id: 'pinch', icon: Fingerprint },
    { gesture: 'Pinch and release twice', action: 'Double click', id: 'double_pinch', icon: Fingerprint },
    { gesture: 'Pinch and hold', action: 'Drag · release to drop', icon: Hand },
    { gesture: 'Raise three fingers', action: 'Right click', id: 'three_fingers', icon: Hand },
    { gesture: 'Move two fingers vertically', action: 'Scroll', icon: ChevronsUpDown },
  ];
  return <div className="air-mouse-page">
    <header className="air-mouse-heading">
      <div><h1>Air Mouse</h1><p>Control your cursor naturally with hand gestures.</p></div>
      <div className="air-mouse-header-controls">
        <span className={air.status === 'connected' && air.capabilities.system ? 'available' : ''}><Monitor size={15}/>{air.status === 'connected' ? air.capabilities.system ? 'Mouse connected' : 'Input unavailable' : 'Mouse disconnected'}</span>
        <span className={tracking ? 'available' : ''}><i/>{tracking ? 'Engine running' : 'Engine stopped'}</span>
        <label className="air-mouse-enable">Control<Switch on={selected} label="Enable mouse control" onChange={toggleControl} disabled={air.status === 'connected' && !air.capabilities.system && !selected}/></label>
      </div>
    </header>
    <div className="air-mouse-workspace">
      <div className="air-mouse-camera-column">
        <CameraPreview air={{ ...air, frame }} dashboard/>
        <div className="air-mouse-tracking-strip">
          <span><MousePointer2 size={16}/>Cursor tracking<strong>{cursor.text}</strong></span>
          <span><Fingerprint size={16}/>Current gesture<strong>{frame?.gesture ? label(frame.gesture) : 'No gesture detected'}</strong></span>
          <span>Confidence<strong>{frame?.gesture ? `${Math.round(frame.confidence * 100)}%` : '—'}</strong></span>
        </div>
        <section className="air-mouse-reference" aria-labelledby="mouse-reference-heading">
          <div className="air-mouse-section-heading"><h2 id="mouse-reference-heading">Gesture reference</h2><span>Small movements. Precise control.</span></div>
          <ul>{references.map(({gesture,action,id,icon:Icon}) => <li key={gesture}><Icon size={18}/><div><span>{gesture}</span><strong><ArrowRight size={13}/>{id && air.settings.mappings[id] ? label(air.settings.mappings[id]) : action}</strong></div></li>)}</ul>
          <p>Keep your full hand in view. Relax between clicks; hold a pinch to drag. Your saved gesture mappings apply.</p>
        </section>
      </div>
      <aside className="air-mouse-inspector">
        <section className="air-mouse-detection" aria-labelledby="mouse-feedback-heading">
          <div className="air-mouse-section-heading"><h2 id="mouse-feedback-heading">Mouse activity</h2><span className={live ? 'available' : ''}><i/>{live ? air.paused ? 'Paused' : 'Live control' : air.paused ? 'Paused' : air.enabled && air.testMode ? 'Test mode' : 'Inactive'}</span></div>
          <dl>{rows.map(({title,icon:Icon,text,tone}) => <div key={title}><dt><Icon size={16}/>{title}</dt><dd className={tone}><i/>{text}</dd></div>)}</dl>
          <p>Indicators reflect companion events. Preview actions do not send mouse input.</p>
        </section>
        <section className="air-mouse-settings" aria-labelledby="mouse-settings-heading">
          <div className="air-mouse-section-heading"><h2 id="mouse-settings-heading">Mouse settings</h2><Settings2 size={16}/></div>
          <Slider title="Cursor sensitivity" detail="Pointer travel relative to your hand movement." value={air.settings.cursor_speed} min={0.5} max={2} step={0.1} unit="×" onChange={cursor_speed => air.configure({cursor_speed})}/>
          <Slider title="Scroll speed" value={air.settings.scroll_speed} min={1} max={10} step={1} onChange={scroll_speed => air.configure({scroll_speed})}/>
          <Slider title="Pinch detection threshold" detail="Thumb-to-index distance relative to your palm." value={air.settings.pinch_threshold} min={0.15} max={0.6} step={0.01} onChange={pinch_threshold => air.configure({pinch_threshold})}/>
          <Slider title="Gesture cooldown" value={air.settings.cooldown_ms} min={200} max={2000} step={50} unit=" ms" onChange={cooldown_ms => air.configure({cooldown_ms})}/>
          <div className="air-mouse-activation"><label>Mouse control<Switch on={selected} label="Activate mouse control" onChange={toggleControl} disabled={air.status === 'connected' && !air.capabilities.system && !selected}/></label><p>{guidance}</p>
            {air.paused && <button className="btn secondary full" onClick={() => air.control(true, air.testMode)}><Play size={15}/>Resume mouse control</button>}
            <button className="btn secondary full" onClick={() => air.status !== 'connected' ? onConnect() : air.control(!(air.enabled && air.testMode), true)}><ScanLine size={15}/>{air.enabled && air.testMode ? 'Stop gesture test' : 'Test gestures'}</button>
          </div>
          <span className="air-mouse-saved"><Check size={13}/>Settings saved on this device</span>
        </section>
      </aside>
    </div>
    <footer className="air-mouse-footer"><span><ShieldCheck size={15}/>Private, on-device tracking</span><span><kbd>Esc</kbd> to stop · Move your physical mouse to a screen corner for the emergency stop.</span></footer>
  </div>;
}

function PresentationPage({ air, onConnect }: { air: AirControl; onConnect: () => void }) {
  type PendingAction = { name: string; title: string; deadline: number; target?: number };
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [notice, setNotice] = useState('');
  const [now, setNow] = useState(performance.now());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingRef = useRef<PendingAction | null>(null);
  const currentAir = useRef(air);
  currentAir.current = air;
  const lastFrameAt = useRef(-Infinity);
  const lastFrame = useRef(air.frame);
  useEffect(() => {
    if (!air.frame) return;
    lastFrame.current = air.frame;
    lastFrameAt.current = performance.now();
    setNow(lastFrameAt.current);
  }, [air.frame]);
  useEffect(() => {
    const tick = setInterval(() => setNow(performance.now()), 250);
    return () => { clearInterval(tick); if (timer.current) clearTimeout(timer.current); pendingRef.current = null; };
  }, []);

  const cameraOn = Boolean(air.stream?.getVideoTracks().some(track => track.readyState === 'live'));
  const tracking = cameraOn && air.status === 'connected' && air.frame?.mode === 'presentation' && !air.frame.error && (air.frame !== lastFrame.current || now - lastFrameAt.current < 3000);
  const frame = tracking ? air.frame : null;
  const selected = air.enabled && !air.testMode;
  const live = tracking && selected && !air.paused && air.capabilities.system;
  const actionNames: Record<string, string> = { previous_slide: 'Previous slide', next_slide: 'Next slide', start_presentation: 'Start presentation', pause_presentation: 'Pause / resume presentation', end_presentation: 'End presentation' };
  const lastAction = air.history.find(entry => entry.mode === 'presentation' && entry.action in actionNames);
  const cancelPending = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null; pendingRef.current = null; setPending(null);
  };
  useEffect(() => { if (!live) cancelPending(); }, [live]);

  const queueAction = (name: string) => {
    if (!live || pendingRef.current) return;
    const target = name === 'end_presentation' ? (air.presentation?.provider === 'powerpoint' && air.presentation.state === 'presenting' && Date.now() - air.presentation.receivedAt < 3500 ? 1 : 2) : undefined;
    const command = { name, title: actionNames[name], deadline: performance.now() + 3000, target };
    pendingRef.current = command; setPending(command); setNotice('');
    timer.current = setTimeout(() => {
      const current = currentAir.current;
      cancelPending();
      if (current.status !== 'connected' || current.mode !== 'presentation' || !current.enabled || current.testMode || current.paused || !current.capabilities.system || !current.stream?.getVideoTracks().some(track => track.readyState === 'live') || performance.now() - lastFrameAt.current >= 3000) return;
      // Manual buttons focus AirControl. Never send F5/B/arrows back into this
      // page; the delay lets the user focus their actual presentation window.
      if (document.hasFocus() && command.target !== 1) {
        setNotice('No key sent. Try again and switch to your presentation window before the countdown ends.');
        return;
      }
      current.manualAction(name, command.target);
      setNotice(`${command.title} requested. See Last command for the companion’s response.`);
    }, 3000);
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { cancelPending(); return; }
      const target = event.target as HTMLElement;
      if (event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || target.closest('input, textarea, select, [contenteditable="true"]')) return;
      const key = event.key.toLowerCase();
      const action = ({ arrowleft: 'previous_slide', arrowright: 'next_slide', f5: 'start_presentation', b: 'pause_presentation' } as Record<string, string>)[key];
      if (action && live) { event.preventDefault(); queueAction(action); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [live, air.manualAction]);

  const toggleControl = () => air.status !== 'connected' ? onConnect() : air.control(!selected, false);
  const guidance = air.status !== 'connected' ? 'Connect your desktop companion to send presentation controls.'
    : !cameraOn ? 'Start your camera, then enable gesture control.'
    : !air.capabilities.system ? 'Desktop input is unavailable on this companion. Gesture testing is still available.'
    : air.paused ? 'Gesture control is paused. Resume when you are ready.'
    : air.testMode && air.enabled ? 'Test mode recognizes gestures without sending presentation commands.'
    : !air.enabled ? 'Enable gesture control to use your presentation remote.'
    : !tracking ? 'Waiting for the gesture engine. Controls resume when tracking returns.'
    : 'Keep your presentation in the foreground while using gestures.';
  const references = [
    { gesture: 'swipe_right', title: 'Swipe right', description: 'Move your open hand to the right.', action: 'next_slide', icon: ArrowRight },
    { gesture: 'swipe_left', title: 'Swipe left', description: 'Move your open hand to the left.', action: 'previous_slide', icon: ArrowLeft },
    { gesture: 'thumbs_up', title: 'Thumb up', description: 'Raise your thumb and hold briefly.', action: 'start_presentation', icon: Play },
    { gesture: 'closed_fist', title: 'Closed fist', description: 'Close your hand and hold still.', action: 'pause_presentation', icon: Pause },
  ];
  const primaryButton = (name: string, title: string, Icon: LucideIcon, primary = false) => <button className={`btn ${primary ? 'primary' : 'secondary'}`} disabled={!live || Boolean(pending) || (name === 'end_presentation' && !air.capabilities.end_presentation)} title={!live ? guidance : 'Sends after 3 seconds. Focus your presentation window.'} onClick={() => queueAction(name)}><Icon size={16}/>{title}</button>;

  return <div className="presentation-page">
    <header className="presentation-heading"><div><h1>Presentation Mode</h1><p>Control your presentations with natural hand gestures.</p></div><div className="presentation-header-actions">
      {primaryButton('start_presentation', 'Start presentation', Play, true)}
      <button className="btn secondary" disabled={!air.enabled && !pending} onClick={() => { cancelPending(); air.stop(); }}><Square size={15}/>Stop controls</button>
    </div></header>
    <div className="presentation-connection-strip"><span className={`presentation-status ${air.status === 'connected' && air.capabilities.system ? 'is-ready' : ''}`}><Monitor size={14}/>{air.status === 'connected' ? air.capabilities.system ? 'Desktop connected' : 'Desktop input unavailable' : 'Desktop disconnected'}</span><span className={`presentation-status ${tracking ? 'is-ready' : ''}`}><i/>{tracking ? 'Gesture engine running' : cameraOn && air.status === 'connected' ? 'Gesture engine waiting' : 'Gesture engine stopped'}</span><span className="presentation-mode-label">Presentation remote</span></div>
    <div className="presentation-workspace">
      <div className="presentation-main-column">
        <PresentationPreview presentation={air.presentation}/>
        <section className="presentation-remote" aria-label="Presentation controls">
          <div className="presentation-remote-buttons">{primaryButton('previous_slide', 'Previous slide', ArrowLeft)}{primaryButton('next_slide', 'Next slide', ArrowRight, true)}<span/>{primaryButton('pause_presentation', 'Pause / resume', Pause)}{primaryButton('end_presentation', 'End presentation', Square)}</div>
          <div className="presentation-command-feedback" role="status">{pending ? <><span><span className="presentation-countdown">{Math.max(1, Math.ceil((pending.deadline - now) / 1000))}</span><strong>{pending.title}</strong> · Switch to your presentation now.</span><button className="btn secondary" onClick={cancelPending}>Cancel</button></> : <p>{notice || 'Buttons and keyboard shortcuts send after 3 seconds, giving you time to focus your presentation.'}</p>}</div>
          <p className="presentation-remote-note"><Info size={14}/>Start sends F5. Pause / resume sends B to toggle a black screen in compatible presentation apps.</p>
        </section>
        <section className="presentation-reference" aria-label="Presentation gesture reference"><div className="presentation-section-heading"><h2><Hand size={16}/>Gesture reference</h2><span>Keep your whole hand in view</span></div><ul>{references.map(({ gesture, title, description, action, icon: Icon }) => {
          const enabled = air.settings.enabled_gestures.includes(gesture);
          const mapping = air.settings.mappings[gesture] || action;
          return <li key={gesture}><span className="presentation-reference-icon"><Icon size={19}/></span><div><strong>{title}</strong><p>{description}</p></div><span className={!enabled ? 'is-disabled' : ''}>{enabled ? actionNames[mapping] || label(mapping) : 'Disabled in settings'}</span></li>;
        })}</ul></section>
      </div>
      <aside className="presentation-inspector">
        <section className="presentation-tracking"><div className="presentation-section-heading"><h2><Camera size={16}/>Hand tracking</h2><div><span className={`presentation-status ${cameraOn ? 'is-ready' : ''}`}><i/>{cameraOn ? 'Camera on' : 'Camera off'}</span>{cameraOn && <button className="icon-button" aria-label={air.floating ? 'Close mini camera' : 'Float camera over apps'} title="Mini camera over other apps" onClick={() => void air.floatCamera()}><ExternalLink size={15}/></button>}</div></div><CameraPreview air={{ ...air, frame }} dashboard compact/>
          <div className="presentation-gesture-readout"><span>Detected gesture</span><strong>{frame?.gesture ? label(frame.gesture) : 'Waiting for a gesture'}</strong><div><span>{frame?.hands.length ? `${frame.hands.length} hand${frame.hands.length > 1 ? 's' : ''} detected` : 'No hand detected'}</span><span>{frame?.hands.length && Number.isFinite(frame.confidence) ? `${Math.round(frame.confidence * 100)}% confidence` : '—'}</span></div></div>
          <dl className="presentation-live-status"><div><dt>Gesture recognition</dt><dd className={tracking ? 'is-ready' : ''}>{tracking ? 'Tracking' : cameraOn ? 'Waiting' : 'Stopped'}</dd></div><div><dt>Presentation control</dt><dd className={live ? 'is-ready' : ''}>{!air.enabled ? 'Disabled' : air.paused ? 'Paused' : air.testMode ? 'Test mode' : live ? 'Enabled' : 'Unavailable'}</dd></div></dl>
        </section>
        <section className="presentation-settings" aria-label="Presentation gesture settings"><label className="presentation-enable">Gesture control<Switch on={selected} label="Enable presentation gestures" onChange={toggleControl} disabled={air.status === 'connected' && !air.capabilities.system && !selected}/></label><p>{guidance}</p>
          {air.status !== 'connected' && <button className="btn secondary full" onClick={onConnect}><Wifi size={15}/>Connect companion</button>}
          {air.paused && <button className="btn secondary full" onClick={() => air.control(true, air.testMode)}><Play size={15}/>Resume gestures</button>}
          <Slider title="Gesture sensitivity" detail="Adjust how much hand movement triggers an action." value={air.settings.sensitivity} min={0.2} max={2} step={0.1} unit="×" onChange={sensitivity => air.configure({ sensitivity })}/>
          <button className="btn secondary full" onClick={() => air.status !== 'connected' ? onConnect() : air.control(!(air.enabled && air.testMode), true)}><ScanLine size={15}/>{air.enabled && air.testMode ? 'Stop gesture test' : 'Test gestures'}</button>
        </section>
        <section className="presentation-last-command" aria-label="Last presentation command"><span>Last command</span><strong>{lastAction ? actionNames[lastAction.action] : 'No commands yet'}</strong><p>{lastAction ? <>{lastAction.executed ? (lastAction.action === 'end_presentation' ? 'Command executed' : 'Key sent') : 'Not executed'} · {new Date(lastAction.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</> : 'Your presentation commands will appear here.'}</p></section>
      </aside>
    </div>
    <footer className="presentation-shortcuts"><span><Keyboard size={16}/>Keyboard shortcuts</span><div><kbd>←</kbd><kbd>→</kbd> Slides</div><div><kbd>F5</kbd> Start</div><div><kbd>B</kbd> Pause / resume</div><p><strong>End presentation:</strong> PowerPoint uses its native Exit command. For browser slides, focus the show before End sends <kbd>Esc</kbd>. In AirControl, <kbd>Esc</kbd> stops gesture control.</p></footer>
  </div>;
}

function ModePage({ mode, air, onConnect }: { mode: Exclude<Mode,'reading'>; air: AirControl; onConnect: () => void }) {
  if (mode === 'mouse') return <AirMousePage air={air} onConnect={onConnect}/>;
  if (mode === 'presentation') return <PresentationPage air={air} onConnect={onConnect}/>;
  if (mode === 'media') return <MediaPage air={air} onConnect={onConnect}/>;
  return <BrowserPage air={air} onConnect={onConnect}/>;
}

function HistoryPage({ air }: { air: AirControl }) {
  const [filter, setFilter] = useState('all');
  const filtered = { ...air, history: air.history.filter(h => filter === 'all' || (filter === 'executed' ? h.executed : !h.executed)) };
  function download() { const blob = new Blob([JSON.stringify(air.history, null, 2)],{type:'application/json'}); const url=URL.createObjectURL(blob); const link=document.createElement('a'); link.href=url; link.download='aircontrol-activity.json'; link.click(); setTimeout(()=>URL.revokeObjectURL(url),1000); }
  return <><div className="page-heading"><div><span className="eyebrow">YOUR MOVES, REMEMBERED</span><h1>A little history in motion<span>.</span></h1><p>The last 200 recognized actions, stored only on this device.</p></div><div className="button-row"><button className="btn secondary" disabled={!air.history.length} onClick={download}><Download size={16}/>Export</button><button className="btn secondary" disabled={!air.history.length} onClick={air.clearHistory}><RotateCcw size={16}/>Clear history</button></div></div><div className="stats-row"><div className="panel"><Activity/><strong>{air.history.length}</strong><span>Recorded actions</span></div><div className="panel"><Zap/><strong>{air.history.filter(h=>h.executed).length}</strong><span>Executed actions</span></div><div className="panel"><ScanLine/><strong>{air.history.filter(h=>!h.executed).length}</strong><span>Tested gestures</span></div></div><section className="panel"><div className="panel-heading"><div><History size={18}/><h2>Activity log</h2></div><select aria-label="Filter activity" value={filter} onChange={e=>setFilter(e.target.value)}><option value="all">All activity</option><option value="executed">Executed</option><option value="tested">Tested</option></select></div><ActivityList air={filtered} expanded/></section></>;
}

function AboutPage() { return <div className="about-page"><div className="about-hero"><Brand/><span className="eyebrow">A MORE NATURAL CONNECTION</span><h1>Technology should<br/>move with you.</h1><p>AirControl brings real hand tracking to your everyday workspace. Read, explore, present, and play—with a little less friction.</p><span className="version-pill">AIRCONTROL · VERSION 1.0</span></div><div className="about-grid"><section className="panel"><ShieldCheck/><h2>Your laptop. Your data.</h2><p>Video is processed by a Python companion on 127.0.0.1. PDFs stay in your browser. There are no cloud uploads or tracking analytics.</p></section><section className="panel"><Cpu/><h2>Real vision, real actions.</h2><p>MediaPipe detects 21 landmarks per hand. A temporal gesture engine stabilizes movement before sending authorized actions to Windows.</p></section><section className="panel"><BookOpen/><h2>A better reading ritual.</h2><p>PDF.js renders your own documents. StPageFlip adds paper folds and shadows. Bookmarks and reading progress are saved locally.</p></section><section className="panel"><Power/><h2>Always in your hands.</h2><p>Controls start disabled. Test gestures first, then enable live control. Disconnecting the companion releases held inputs. Gesture accuracy varies with lighting, framing, and hand posture.</p></section></div><div className="about-links"><a href="https://ai.google.dev/edge/mediapipe/solutions/vision/hand_landmarker" target="_blank" rel="noreferrer">MediaPipe documentation<ExternalLink size={14}/></a><a href="https://mozilla.github.io/pdf.js/" target="_blank" rel="noreferrer">PDF.js<ExternalLink size={14}/></a><a href="https://nodlik.github.io/StPageFlip/" target="_blank" rel="noreferrer">StPageFlip<ExternalLink size={14}/></a></div></div>; }

export default function App() {
  const air = useAirControl();
  const [page, setPage] = useState<Page>('dashboard');
  const [connectOpen, setConnectOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [calibrationOpen, setCalibrationOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const sidebarRef = useRef<HTMLElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!sidebarOpen) return;
    const sidebar = sidebarRef.current;
    const compact = window.matchMedia('(max-width: 960px)');
    if (!sidebar || !compact.matches) { setSidebarOpen(false); return; }

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const focusFrame = requestAnimationFrame(() => {
      sidebar.querySelector<HTMLButtonElement>('[aria-current="page"]')?.focus();
    });
    const closeOnResize = () => { if (!compact.matches) setSidebarOpen(false); };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setSidebarOpen(false); return; }
      if (event.key !== 'Tab') return;
      const buttons = Array.from(sidebar.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
      const first = buttons[0], last = buttons[buttons.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    compact.addEventListener('change', closeOnResize);
    document.addEventListener('keydown', handleKey);
    return () => {
      cancelAnimationFrame(focusFrame);
      document.body.style.overflow = previousOverflow;
      compact.removeEventListener('change', closeOnResize);
      document.removeEventListener('keydown', handleKey);
      if (sidebar.contains(document.activeElement) || document.activeElement === document.body) {
        menuButtonRef.current?.focus({ preventScroll: true });
      }
    };
  }, [sidebarOpen, page]);
  useEffect(() => {
    air.setCameraVisible(['dashboard', 'mouse', 'browser', 'presentation', 'media', 'reading', 'settings'].includes(page));
  }, [page, air.setCameraVisible]);
  useEffect(() => {
    setPage(current => current === 'reading' ? current : air.mode === 'reading' ? 'reading' : ['mouse','browser','presentation','media'].includes(current) ? air.mode : current);
  }, [air.mode]);
  useEffect(() => {
    // Every entry path starts with palm pausing off, including mode selection
    // and a gesture that enters Reading. It can be opted into in this session.
    if (page === 'reading') air.configure({ reading_palm_pause: false });
  }, [page, air.configure]);
  useEffect(() => {
    if (page === 'reading' && air.mode !== 'reading') {
      air.stop();
      air.setMode('reading');
      air.setError('The companion tried to leave Reading mode. Your PDF is still open. Restart the companion if this repeats, then enable gestures again.');
    }
  }, [page, air.mode, air.stop, air.setMode, air.setError]);
  function navigate(next: Page) {
    if (['mouse','browser','presentation','media','reading'].includes(next)) air.setMode(next as Mode);
    else if (page === 'reading') { air.stop(); air.setMode('mouse'); }
    setPage(next); setSidebarOpen(false); window.scrollTo({top:0});
  }
  const activeSection = navSections.find(section => section.items.some(item => item.id === page));
  const title = activeSection?.items.find(item => item.id === page)?.name || 'About AirControl';
  return <>
    {page === 'reading' ? <Suspense fallback={<div className="loading-screen"><LoaderCircle className="spin"/><p>Opening your reading space…</p></div>}><PdfReader stopControlSlot={air.enabled && <button className="reader-icon-button reader-stop-control" onClick={air.stop} aria-label={air.testMode ? "Stop test" : "Stop controls"} title="Stop controls (Esc)"><CircleStop size={20}/></button>} gestureFeedback={!air.frame?.hands.length ? 'No hand detected - keep your whole hand inside the camera' : air.frame.action && air.frame.executed ? `Action: ${label(air.frame.action.name)}` : `Detected: ${air.frame.gesture ? label(air.frame.gesture) : 'Hand visible'}`} gesturePaused={air.paused} palmPause={air.settings.reading_palm_pause} onPalmPauseChange={reading_palm_pause => air.configure({ reading_palm_pause })} onExit={() => navigate('dashboard')} action={air.readingAction.action} actionId={air.readingAction.id} gestureEnabled={air.mode === 'reading' && air.enabled && !air.testMode && !air.paused} onToggleGestures={() => { if (air.status !== 'connected') setConnectOpen(true); else if (!air.stream) { air.setError('Start the camera in Dashboard before enabling reading gestures.'); navigate('dashboard'); } else air.control(!(air.enabled && !air.testMode && !air.paused), false); }} cameraSlot={<div className="reader-camera-slot"><CameraPreview air={air} compact/>{air.status !== 'connected' && <button className="btn secondary full" onClick={() => setConnectOpen(true)}><Wifi size={14}/>Connect companion</button>}</div>}/></Suspense>
      : <div className="app-shell">
        <aside id="app-navigation" ref={sidebarRef} className={`sidebar ${sidebarOpen ? 'mobile-open' : ''}`} aria-label="Application navigation">
          <div className="sidebar-brand">
            <Brand/>
            <button className="mobile-close icon-button" onClick={() => setSidebarOpen(false)} aria-label="Close navigation"><X size={18}/></button>
          </div>
          <div className="sidebar-scroll">
            <nav className="sidebar-navigation" aria-label="Main navigation">
              {navSections.map(section => <section className="sidebar-group" key={section.name} aria-labelledby={`nav-${section.name.toLowerCase()}`}>
                <h2 className="sidebar-section-label" id={`nav-${section.name.toLowerCase()}`}>{section.name}</h2>
                <div className="nav-items">
                  {section.items.map(({id,name,icon:Icon}) => <button key={id} className={`nav-item ${page === id ? 'active' : ''}`} aria-current={page === id ? 'page' : undefined} onClick={() => navigate(id)}>
                    <Icon size={18} aria-hidden="true"/><span>{name}</span>
                  </button>)}
                </div>
              </section>)}
            </nav>
            <div className="sidebar-bottom">
              <div className={`companion-card ${air.status === 'connected' ? 'connected' : ''}`}>
                <div><span className="companion-icon"><Monitor size={17} aria-hidden="true"/></span><strong>Desktop companion</strong></div>
                <p><span className={`dot ${air.status === 'connected' ? 'green' : ''}`}/>{air.status === 'connected' ? 'Connected locally' : 'Ready to connect'}</p>
                <button onClick={() => { if (air.status === 'connected') air.disconnect(); else { setSidebarOpen(false); setConnectOpen(true); } }}>
                  {air.status === 'connected' ? 'Disconnect' : 'Connect companion'}<Wifi size={14} aria-hidden="true"/>
                </button>
              </div>
              <nav className="sidebar-utilities" aria-label="Utilities">
                <button className={`nav-item ${page === 'about' ? 'active' : ''}`} aria-current={page === 'about' ? 'page' : undefined} onClick={() => navigate('about')}>
                  <Info size={18} aria-hidden="true"/><span>About</span><small className="sidebar-version" aria-hidden="true">v1.0</small>
                </button>
              </nav>
            </div>
          </div>
        </aside>
        {sidebarOpen && <button className="sidebar-backdrop" aria-label="Close navigation" tabIndex={-1} onClick={() => setSidebarOpen(false)}/>}
      <div className="main-shell"><header className="topbar"><div className="topbar-location"><button ref={menuButtonRef} className="icon-button menu-button" aria-label="Open navigation" aria-expanded={sidebarOpen} aria-controls="app-navigation" onClick={() => setSidebarOpen(true)}><Menu size={20}/></button><nav className="breadcrumb-trail" aria-label="Breadcrumb"><span className="breadcrumb">{activeSection?.name || 'AirControl'}</span><span className="breadcrumb-divider" aria-hidden="true">/</span><strong aria-current="page" title={title}>{title}</strong></nav></div><div className="topbar-right"><span className="local-chip"><ShieldCheck size={14}/>100% on-device</span><span className="topbar-separator"/><button className={`connection-status ${air.status === 'connected' ? 'connected' : ''}`} onClick={() => setConnectOpen(true)}><span className="dot"/>{air.status === 'connected' ? 'System connected' : 'System offline'}</button><button className="help-button icon-button" aria-label="Open gesture guide" onClick={() => setGuideOpen(true)}><CircleHelp size={18}/></button></div></header>
      <main><AnimatePresence mode="wait"><motion.div key={page} initial={{opacity:0,y:8}} animate={{opacity:1,y:0}} exit={{opacity:0,y:-4}} transition={{duration:0.18}}>{page === 'dashboard' && <Dashboard air={air} navigate={navigate} onGuide={() => setGuideOpen(true)} onConnect={() => setConnectOpen(true)}/ >}{page === 'settings' && <SettingsPage air={air} onGuide={() => setGuideOpen(true)} onConnect={() => setConnectOpen(true)} onCalibrate={() => setCalibrationOpen(true)}/ >}{page === 'history' && <HistoryPage air={air}/ >}{page === 'about' && <AboutPage/>}{['mouse','presentation','media','browser'].includes(page) && <ModePage mode={page as Exclude<Mode,'reading'>} air={air} onConnect={() => setConnectOpen(true)}/>}</motion.div></AnimatePresence></main></div></div>}
    {air.enabled && page !== 'reading' && <button className="emergency-stop" onClick={air.stop}><CircleStop size={17}/>Stop {air.testMode ? 'test' : 'controls'}<kbd>Esc</kbd></button>}
    {air.error && !connectOpen && <div className="error-toast" role="alert"><Info size={20}/><p>{air.error}</p><button className="icon-button" aria-label="Dismiss error" onClick={() => air.setError('')}><X size={18}/></button></div>}
    <Calibration air={air} open={calibrationOpen} onClose={() => setCalibrationOpen(false)} onConnect={() => setConnectOpen(true)}/><ConnectionDialog air={air} open={connectOpen} onClose={() => setConnectOpen(false)}/><Guide open={guideOpen} onClose={() => setGuideOpen(false)}/>
  </>;
}
