import { useEffect, useState } from 'react';
import type { CSSProperties } from 'react';
import { Camera, Check, CircleHelp, Copy, Fingerprint, Info, RotateCcw, ScanLine, Settings2, ShieldCheck, SlidersHorizontal, Wifi } from 'lucide-react';
import type { AirControl } from '../useAirControl';
import { defaultSettings, gestures, label } from '../types';
import { customizableGestures, currentGestureAction, mappingActions, numericSettings } from '../settingsSchema';
import CameraPreview from './CameraPreview';
import packageInfo from '../../package.json';
import '../settings.css';

const sections = [['general', 'General'], ['camera', 'Camera'], ['sensitivity', 'Sensitivity'], ['gestures', 'Gestures'], ['connection', 'Connection'], ['diagnostics', 'About & diagnostics']];

export default function SettingsPage({ air, onGuide, onConnect, onCalibrate }: { air: AirControl; onGuide: () => void; onConnect: () => void; onCalibrate: () => void }) {
  const [permission, setPermission] = useState<string>('unknown');
  const [search, setSearch] = useState('');
  const [copyState, setCopyState] = useState('');
  const [report, setReport] = useState('');
  const connected = air.status === 'connected';
  const track = air.stream?.getVideoTracks().find(item => item.readyState === 'live');
  const dimensions = track?.getSettings();
  const syncText = !connected ? 'Will sync when connected' : air.settingsSync === 'confirmed' ? 'Companion confirmed' : air.settingsSync === 'pending' ? 'Waiting for companion' : 'Companion has not confirmed these settings';
  useEffect(() => {
    let alive = true;
    let result: PermissionStatus | undefined;
    const update = () => { if (alive && result) setPermission(result.state); };
    void navigator.permissions?.query({ name: 'camera' as PermissionName }).then(value => {
      if (!alive) return;
      result = value; update(); result.addEventListener('change', update);
    }).catch(() => { /* Some browsers expose permission only through getUserMedia. */ });
    return () => { alive = false; result?.removeEventListener('change', update); };
  }, []);
  const cameraPermission = track ? 'Granted · camera in use' : permission === 'granted' ? 'Granted' : permission === 'denied' ? 'Blocked in browser settings' : permission === 'prompt' ? 'Permission needed' : 'Not reported by this browser';
  const safeDiagnostics = () => JSON.stringify({
    application: 'AirControl', version: packageInfo.version,
    connection: air.status, mode: air.mode, controls_enabled: air.enabled, test_mode: air.testMode, paused: air.paused,
    settings_saved_locally: air.settingsSaved, settings_sync: connected ? air.settingsSync : 'offline',
    camera_running: Boolean(track), camera_permission: permission,
    capture: track ? { width: dimensions?.width ?? null, height: dimensions?.height ?? null, frame_rate: dimensions?.frameRate ?? null } : null,
    capabilities: connected ? { desktop_input: air.capabilities.system, volume: air.capabilities.volume, floating_preview: air.capabilities.desktop_preview } : null,
    gestures_enabled: air.settings.enabled_gestures.length, has_error: Boolean(air.error),
  }, null, 2);
  const copyDiagnostics = async () => {
    const value = safeDiagnostics(); setReport(value); setCopyState('');
    try { await navigator.clipboard.writeText(value); setCopyState('Diagnostics copied.'); }
    catch { setCopyState('Could not copy. Select the diagnostic text below to copy it manually.'); }
  };
  const visibleGestures = gestures.filter(([id, name, description]) => `${name} ${description} ${air.settings.mappings[id] || ''}`.toLowerCase().includes(search.toLowerCase()));
  return <div className="preferences-page">
    <header className="preferences-heading"><div><h1>Settings</h1><p>Fine-tune how AirControl responds to you.</p></div><button className="btn secondary" onClick={() => air.configure({ ...defaultSettings, enabled_gestures: [...defaultSettings.enabled_gestures], mappings: {} })}><RotateCcw size={16}/>Reset defaults</button></header>
    <div className="preferences-save-status" role="status"><span className={air.settingsSaved ? 'is-saved' : ''}>{air.settingsSaved ? <Check size={15}/> : <Info size={15}/>} {air.settingsSaved ? 'Saved on this device' : 'Current settings are not saved on this device'}</span><span>{syncText}</span>{!air.settingsSaved && <button className="text-button" onClick={() => air.configure(air.settings)}>Save again</button>}</div>
    {!air.settingsSaved && <p className="preferences-storage-note">Changes apply to this session, but may be lost on reload. Browser storage may be blocked or saved preferences may be invalid. Save again to store the current values.</p>}
    <nav className="preferences-nav" aria-label="Settings sections">{sections.map(([id, name]) => <a key={id} href={`#preferences-${id}`}>{name}</a>)}</nav>
    <div className="preferences-sheet">
      <section className="preferences-section" id="preferences-general" aria-labelledby="general-title"><div className="preferences-section-intro"><Settings2 size={19}/><h2 id="general-title">General</h2><p>A consistent workspace, with preferences kept on this device.</p></div><div className="preferences-content">
        <div className="preferences-info-row"><div><strong>Appearance</strong><p>AirControl uses the Premium & Elegant light theme.</p></div><span>Light</span></div>
        <div className="preferences-info-row"><div><strong>Saving preferences</strong><p>Gesture settings save automatically when browser storage is available. Each save is checked before confirmation.</p></div><span>Local browser storage</span></div>
        <p className="preferences-note">Theme switching and automatic launch at Windows startup are not supported. Reset defaults restores gesture settings and mappings.</p>
      </div></section>

      <section className="preferences-section" id="preferences-camera" aria-labelledby="camera-title"><div className="preferences-section-intro"><Camera size={19}/><h2 id="camera-title">Camera</h2><p>Use your existing webcam feed to find a comfortable working position.</p></div><div className="preferences-content"><div className="preferences-camera-grid"><div>
        <label className="preferences-field" htmlFor="settings-camera">Webcam<select id="settings-camera" value={air.deviceId} disabled={air.cameraBusy} onChange={event => { air.setDeviceId(event.target.value); if (air.stream) void air.startCamera(event.target.value); }}><option value="">Default camera</option>{air.deviceId && !air.devices.some(device => device.deviceId === air.deviceId) && <option value={air.deviceId}>Selected camera unavailable</option>}{air.devices.filter(device => device.deviceId).map((device, index) => <option key={device.deviceId} value={device.deviceId}>{device.label || `Camera ${index + 1}`}</option>)}</select></label>
        <p className="preferences-note">Camera selection lasts for this session. Switching an active camera stops live controls.</p>
        {!air.devices.length && <p className="preferences-inline-message">No cameras listed. Connect a webcam or allow camera access, then try Start camera.</p>}
        <dl className="preferences-facts"><div><dt>Permission</dt><dd>{cameraPermission}</dd></div><div><dt>Capture</dt><dd>{track ? dimensions?.width && dimensions?.height ? `${dimensions.width} × ${dimensions.height}${dimensions.frameRate ? ` · ${Math.round(dimensions.frameRate)} fps` : ''}` : 'Camera running' : 'Camera stopped'}</dd></div></dl>
        <p className="preferences-note">Quality is automatic: the app requests 640 × 480 video, ideally 15 fps. Manual resolution controls are not available.</p>
        <div className="preferences-button-row">{track && <button className="btn secondary" onClick={air.stopCamera}>Stop camera</button>}<button className="btn secondary" onClick={onCalibrate}><ScanLine size={15}/>Calibrate hand</button></div>
      </div><div className="preferences-camera-preview"><CameraPreview air={air} dashboard/></div></div></div></section>

      <section className="preferences-section" id="preferences-sensitivity" aria-labelledby="sensitivity-title"><div className="preferences-section-intro"><SlidersHorizontal size={19}/><h2 id="sensitivity-title">Gesture sensitivity</h2><p>Changes apply immediately. Start with small adjustments and test your gestures.</p><button className="text-button" onClick={() => !connected ? onConnect() : air.control(!(air.enabled && air.testMode), true)}>{air.enabled && air.testMode ? 'Stop gesture test' : 'Test gestures'}</button></div><div className="preferences-content">
        {numericSettings.map(rule => <label className="preferences-range" key={rule.key}><div><strong>{rule.title}</strong><output>{Number(air.settings[rule.key].toFixed(2))}{rule.unit}</output></div><p>{rule.detail}</p><input type="range" aria-label={rule.title} min={rule.min} max={rule.max} step={rule.step} value={air.settings[rule.key]} onChange={event => air.configure({ [rule.key]: Number(event.target.value) })} style={{ '--range-progress': `${(air.settings[rule.key] - rule.min) / (rule.max - rule.min) * 100}%` } as CSSProperties}/><span><small>{rule.min}{rule.unit}</small><small>{rule.max}{rule.unit}</small></span></label>)}
      </div></section>

      <section className="preferences-section" id="preferences-gestures" aria-labelledby="gestures-title"><div className="preferences-section-intro"><Fingerprint size={19}/><h2 id="gestures-title">Gesture configuration</h2><p>Use mode defaults or assign an override to a supported discrete gesture.</p><button className="text-button" onClick={onGuide}><CircleHelp size={14}/>Open gesture guide</button></div><div className="preferences-content">
        <div className="preferences-library-heading"><label className="preferences-field" htmlFor="settings-gesture-search">Find a gesture<input id="settings-gesture-search" type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search gestures or actions"/></label><span>{air.settings.enabled_gestures.length} of {gestures.length} enabled</span></div>
        <p className="preferences-note">Actions below reflect {label(air.mode)} mode. Continuous movement and drag use fixed mode behavior. Reading has dedicated gestures, so some overrides do not apply there.</p>
        <div className="preferences-gesture-list">{visibleGestures.map(([id, name, description]) => <div className="preferences-gesture-row" key={id}><div><strong>{name}</strong><p>{description}</p><small className="preferences-current-action">{air.settings.enabled_gestures.includes(id) ? currentGestureAction(id, air.mode, air.settings.mappings, air.settings.reading_palm_pause) : "Disabled"}</small></div><label><span className="preferences-small-label">{customizableGestures.has(id) ? 'Action override' : 'Mode behavior'}</span><select aria-label={`Action for ${name}`} disabled={!customizableGestures.has(id)} value={customizableGestures.has(id) ? air.settings.mappings[id] || '' : ''} onChange={event => { const mappings = { ...air.settings.mappings }; if (event.target.value) mappings[id] = event.target.value; else delete mappings[id]; air.configure({ mappings }); }}><option value="">Mode default</option>{mappingActions.map(action => <option key={action} value={action}>{label(action)}</option>)}</select></label><button className={`switch ${air.settings.enabled_gestures.includes(id) ? 'on' : ''}`} role="switch" aria-label={`Enable ${name}`} aria-checked={air.settings.enabled_gestures.includes(id)} onClick={() => air.configure({ enabled_gestures: air.settings.enabled_gestures.includes(id) ? air.settings.enabled_gestures.filter(gesture => gesture !== id) : [...air.settings.enabled_gestures, id] })}><span/></button></div>)}</div>
        {!visibleGestures.length && <p className="preferences-inline-message">No gestures match your search.</p>}
        <div className="preferences-palm-option"><div><strong>Pause reading with an open palm</strong><p>Optional PDF-reader behavior. It starts off each time you enter Reading mode.</p></div><button className={`switch ${air.settings.reading_palm_pause ? 'on' : ''}`} role="switch" aria-label="Pause reading with an open palm" aria-checked={air.settings.reading_palm_pause} onClick={() => air.configure({ reading_palm_pause: !air.settings.reading_palm_pause })}><span/></button></div>
      </div></section>

      <section className="preferences-section" id="preferences-connection" aria-labelledby="connection-title"><div className="preferences-section-intro"><Wifi size={19}/><h2 id="connection-title">Desktop companion</h2><p>The local connection that turns gestures into Windows actions.</p></div><div className="preferences-content">
        <div className="preferences-info-row"><div><strong>Connection</strong><p>{connected ? 'Paired with this browser on the local computer.' : 'Connect the Python companion to enable desktop controls.'}</p></div><span className={connected ? 'is-connected' : ''}>{connected ? 'Connected' : air.status === 'connecting' ? 'Connecting' : 'Disconnected'}</span></div>
        <dl className="preferences-facts"><div><dt>Control mode</dt><dd>{label(air.mode)}</dd></div><div><dt>Settings sync</dt><dd>{syncText}</dd></div></dl>
        <div className="preferences-button-row"><button className="btn secondary" onClick={onConnect}>{connected ? 'Reconnect companion' : 'Connect companion'}</button>{connected && <button className="btn secondary" onClick={air.disconnect}>Disconnect</button>}{connected && air.settingsSync === 'unconfirmed' && <button className="btn secondary" onClick={() => air.configure(air.settings)}>Retry settings sync</button>}</div>
        <details className="preferences-restart"><summary>Restart and reconnect</summary><ol><li>Stop the companion in its terminal with <kbd>Ctrl+C</kbd>.</li><li>From the project folder, run <code>python -m backend</code>.</li><li>Choose Connect or Reconnect here and enter the new token in the protected connection dialog.</li></ol><p>The token stays out of this page and copied diagnostics. Restarting the companion requires pairing again.</p></details>
      </div></section>

      <section className="preferences-section" id="preferences-diagnostics" aria-labelledby="diagnostics-title"><div className="preferences-section-intro"><Info size={19}/><h2 id="diagnostics-title">About & diagnostics</h2><p>A small, safe snapshot for troubleshooting.</p></div><div className="preferences-content">
        <div className="preferences-info-row"><div><strong>AirControl</strong><p>Hand tracking and desktop control, processed locally.</p></div><span>Version {packageInfo.version}</span></div>
        <dl className="preferences-facts"><div><dt>Desktop input</dt><dd>{connected ? air.capabilities.system ? 'Available' : 'Unavailable' : 'Connect to check'}</dd></div><div><dt>Camera</dt><dd>{track ? 'Running' : 'Stopped'}</dd></div><div><dt>Error state</dt><dd>{air.error ? 'An error needs attention' : 'No error reported'}</dd></div></dl>
        {air.error && <p className="preferences-inline-message">Check the application notification for details, then retry the affected camera or companion connection.</p>}
        <p className="preferences-note"><ShieldCheck size={14}/>Diagnostics contain status and capture dimensions. They exclude tokens, device identifiers, file paths, images and raw error messages.</p>
        <div className="preferences-button-row">{typeof navigator.clipboard?.writeText === 'function' && <button className="btn secondary" onClick={() => void copyDiagnostics()}><Copy size={15}/>Copy diagnostics</button>}<button className="text-button" onClick={() => { setReport(safeDiagnostics()); setCopyState(''); }}>View diagnostics</button></div>
        {copyState && <p className="preferences-copy-status" role="status">{copyState}</p>}{report && <pre className="preferences-diagnostic-text" tabIndex={0} aria-label="Safe diagnostic details">{report}</pre>}
      </div></section>
    </div>
  </div>;
}
