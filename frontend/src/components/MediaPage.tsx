import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, AudioLines, Camera, Hand, Music2, Pause, Play, RotateCw, ScanLine, SkipBack, SkipForward, Volume1, Volume2, VolumeX, Wifi } from 'lucide-react';
import CameraPreview from './CameraPreview';
import type { AirControl } from '../useAirControl';
import { label } from '../types';
import '../media.css';

const references = [
  { id: 'open_palm', title: 'Open palm', detail: 'Hold open and still for a moment.', action: 'media_play_pause', icon: Hand },
  { id: 'two_finger_swipe_left', title: 'Two fingers · swipe left', detail: 'Move index and middle fingers to the left.', action: 'media_previous', icon: ArrowLeft },
  { id: 'two_finger_swipe_right', title: 'Two fingers · swipe right', detail: 'Move index and middle fingers to the right.', action: 'media_next', icon: ArrowRight },
  { id: 'fist_up', title: 'Fist upward', detail: 'Move a closed fist upward.', action: 'volume_up', icon: ArrowUp, continuous: true },
  { id: 'fist_down', title: 'Fist downward', detail: 'Move a closed fist downward.', action: 'volume_down', icon: ArrowDown, continuous: true },
  { id: 'circle', title: 'Circle your index finger', detail: 'Clockwise raises volume; counterclockwise lowers it.', action: 'volume_up', icon: RotateCw },
  { id: 'swipe_left', title: 'Open hand · swipe left', detail: 'Move your open hand to the left.', action: 'media_previous', icon: ArrowLeft },
  { id: 'swipe_right', title: 'Open hand · swipe right', detail: 'Move your open hand to the right.', action: 'media_next', icon: ArrowRight },
  { id: 'closed_fist', title: 'Hold a fist still', detail: 'Hold still for about one second.', action: 'pause', icon: Pause },
];
const actionNames: Record<string, string> = {
  media_play_pause: 'Play / pause', media_previous: 'Previous track', media_next: 'Next track',
  volume_up: 'Volume up', volume_down: 'Volume down', set_volume: 'Set volume', set_mute: 'Set mute', pause: 'Pause controls',
};

export default function MediaPage({ air, onConnect }: { air: AirControl; onConnect: () => void }) {
  const [now, setNow] = useState(() => performance.now());
  const lastFrame = useRef(air.frame);
  const lastFrameAt = useRef(0);
  const [draftVolume, setDraftVolume] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const volumeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cooldownTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastCommandAt = useRef(0);
  const currentAir = useRef(air);
  currentAir.current = air;
  useEffect(() => {
    if (air.frame !== lastFrame.current) {
      lastFrame.current = air.frame;
      lastFrameAt.current = performance.now();
      setNow(lastFrameAt.current);
    }
  }, [air.frame]);
  useEffect(() => {
    const timer = setInterval(() => setNow(performance.now()), 250);
    return () => {
      clearInterval(timer);
      if (volumeTimer.current) clearTimeout(volumeTimer.current);
      if (cooldownTimer.current) clearTimeout(cooldownTimer.current);
    };
  }, []);
  const connected = air.status === 'connected';
  const cameraOn = Boolean(air.stream?.getVideoTracks().some(track => track.readyState === 'live'));
  const tracking = connected && cameraOn && air.frame?.mode === 'media' && !air.frame.error && now - lastFrameAt.current < 3000;
  const frame = tracking ? air.frame : null;
  const active = air.enabled && !air.testMode;
  const live = Boolean(tracking && active && !air.paused && air.capabilities.system && air.mode === 'media');
  const audio = connected && air.audio && Date.now() - air.audio.receivedAt < 3500 ? air.audio : null;
  const hasVolume = Boolean(air.capabilities.audio_control && audio && audio.volume !== null && audio.muted !== null && !audio.error);
  const lastAction = air.history.find(entry => entry.mode === 'media' && entry.action in actionNames);
  const guidance = !connected ? 'Connect your desktop companion to control Windows media.'
    : !cameraOn ? 'Start your camera, then enable media controls.'
    : !air.capabilities.system ? 'Desktop input is unavailable on this companion.'
    : air.paused ? 'Controls are paused. Resume when you are ready.'
    : !tracking ? 'Waiting for the gesture engine. Keep your camera connected.'
    : air.enabled && air.testMode ? 'Test mode recognizes gestures without sending system commands.'
    : !active ? 'Enable media controls to use gestures and playback buttons.'
    : 'Playback commands go to the media app selected by Windows.';

  useEffect(() => {
    if (!live || !hasVolume) {
      if (volumeTimer.current) clearTimeout(volumeTimer.current);
      volumeTimer.current = null;
      setDraftVolume(null);
    }
  }, [live, hasVolume]);

  const sendAction = (name: string, value?: number) => {
    const current = currentAir.current;
    if (!live || !current.enabled || current.testMode || current.paused || current.status !== 'connected' || current.mode !== 'media' || performance.now() - lastFrameAt.current >= 3000 || performance.now() - lastCommandAt.current < 180) return;
    lastCommandAt.current = performance.now();
    setBusy(true);
    if (cooldownTimer.current) clearTimeout(cooldownTimer.current);
    cooldownTimer.current = setTimeout(() => setBusy(false), 200);
    current.manualAction(name, value);
  };
  const changeVolume = (value: number) => {
    setDraftVolume(value);
    if (volumeTimer.current) clearTimeout(volumeTimer.current);
    volumeTimer.current = setTimeout(() => {
      volumeTimer.current = null;
      sendAction('set_volume', value);
      setDraftVolume(null);
    }, 300);
  };
  const toggle = () => !connected ? onConnect() : air.control(!active, false);
  const mapping = (item: typeof references[number]) => !air.settings.enabled_gestures.includes(item.id) ? 'Disabled'
    : !item.continuous && air.settings.mappings[item.id] ? actionNames[air.settings.mappings[item.id]] || label(air.settings.mappings[item.id])
    : item.id === 'circle' ? 'Volume up / down' : actionNames[item.action];

  return <div className="media-page">
    <header className="media-heading"><div><h1>Media Controls</h1><p>Control music and volume using natural hand gestures.</p></div>
      <div className="media-header-action"><span>Media controls</span><button type="button" className={`switch ${active ? 'on' : ''}`} role="switch" aria-label="Enable media controls" aria-checked={active} disabled={connected && (!cameraOn || !air.capabilities.system)} onClick={toggle}><span/></button></div>
    </header>
    <div className="media-status-strip" aria-label="Media system status">
      <span className={`media-status ${connected ? 'is-ready' : ''}`}><i/>{connected ? 'Companion connected' : air.status === 'connecting' ? 'Connecting companion' : 'Companion disconnected'}</span>
      <span className={`media-status ${tracking ? 'is-ready' : ''}`}><i/>{tracking ? 'Gesture engine running' : cameraOn && connected ? 'Waiting for gesture engine' : 'Gesture engine stopped'}</span>
      <span className="media-status-tail">Windows media remote</span>
    </div>
    <div className="media-workspace">
      <div className="media-main">
        <section className="media-player" aria-label="Now playing">
          <div className="media-section-heading"><h2><Music2 size={17}/>Now playing</h2><span>Playback state unavailable</span></div>
          <div className="media-now-unavailable"><AudioLines size={34} strokeWidth={1.4}/><h3>Track details unavailable</h3><p>Your companion sends playback commands, but does not report track titles, artists or artwork.</p><span>Open a media app on your laptop to begin listening.</span></div>
          <div className="media-transport" aria-label="Playback controls">
            <button className="icon-button" aria-label="Previous track" title="Previous track" disabled={!live || busy || draftVolume !== null} onClick={() => sendAction('media_previous')}><SkipBack size={21}/></button>
            <button className="btn primary media-play" aria-label="Play or pause media" disabled={!live || busy || draftVolume !== null} onClick={() => sendAction('media_play_pause')}><Play size={17}/><span>Play / Pause</span></button>
            <button className="icon-button" aria-label="Next track" title="Next track" disabled={!live || busy || draftVolume !== null} onClick={() => sendAction('media_next')}><SkipForward size={21}/></button>
          </div>
          <div className="media-audio" aria-label="System volume controls">
            <div className="media-audio-heading"><label htmlFor="media-volume">System volume</label><output htmlFor="media-volume">{draftVolume !== null ? `Set to ${draftVolume}%` : hasVolume ? `${audio!.volume}%${audio!.muted ? ' · Muted' : ''}` : 'Unavailable'}</output></div>
            <div className="media-volume-row">
              <button className="icon-button" aria-label={hasVolume && audio!.muted ? 'Unmute system audio' : 'Mute system audio'} title={hasVolume && audio!.muted ? 'Unmute system audio' : 'Mute system audio'} aria-pressed={hasVolume ? audio!.muted! : undefined} disabled={!live || !hasVolume || busy || draftVolume !== null} onClick={() => sendAction('set_mute', audio!.muted ? 0 : 1)}>{hasVolume && audio!.muted ? <VolumeX size={19}/> : <Volume1 size={19}/>}</button>
              <input id="media-volume" type="range" aria-label="System volume" aria-valuetext={hasVolume ? `${draftVolume ?? audio!.volume}%` : 'Volume unavailable'} min={0} max={100} step={1} value={draftVolume ?? audio?.volume ?? 0} disabled={!live || !hasVolume || busy} onChange={event => changeVolume(Number(event.target.value))} style={{ '--range-progress': `${draftVolume ?? audio?.volume ?? 0}%` } as CSSProperties}/>
              <Volume2 size={18} aria-hidden="true"/>
            </div>
            <p>{hasVolume ? audio!.device : !connected ? 'Connect the companion to read your output volume.' : !air.capabilities.audio_control ? 'Restart the updated companion for volume level and mute controls.' : audio?.error || 'Waiting for the Windows audio output.'}</p>
            {!air.capabilities.audio_control && connected && <div className="media-legacy-volume"><button className="btn secondary" disabled={!live || !air.capabilities.volume || busy} onClick={() => sendAction('volume_down')}><Volume1 size={15}/>Lower volume</button><button className="btn secondary" disabled={!live || !air.capabilities.volume || busy} onClick={() => sendAction('volume_up')}><Volume2 size={15}/>Raise volume</button></div>}
          </div>
          <div className="media-command" role="status"><span>Last command</span><strong>{lastAction ? actionNames[lastAction.action] : 'No commands yet'}</strong><p>{lastAction ? `${lastAction.executed ? 'Sent to Windows' : 'Not executed'} · ${new Date(lastAction.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : 'Confirmed commands will appear here.'}</p></div>
        </section>
        <section className="media-reference" aria-label="Media gesture reference"><div className="media-section-heading"><h2><Hand size={17}/>A few natural gestures</h2><span>Your current mappings</span></div>
          <ul>{references.map(item => <li key={item.id} className={!air.settings.enabled_gestures.includes(item.id) ? 'is-disabled' : ''}><span className="media-gesture-icon"><item.icon size={17}/></span><div><strong>{item.title}</strong><p>{item.id === 'circle' && air.settings.mappings.circle ? 'Draw a full circle with your index finger.' : item.detail}</p></div><span>{mapping(item)}</span></li>)}</ul>
          <p className="media-reference-note">Swipe promptly: holding two fingers still switches control modes. Relax your hand between playback gestures.</p>
        </section>
      </div>
      <aside className="media-inspector" aria-label="Media gesture controls">
        <CameraPreview air={{ ...air, frame }} dashboard/>
        <section className="media-detection" aria-label="Current media gesture"><span>Current gesture</span><h2>{frame?.gesture ? label(frame.gesture) : 'Waiting for your hand'}</h2><div><span>{frame?.hands.length ? `${frame.hands.length} hand${frame.hands.length > 1 ? 's' : ''} detected` : 'No hand detected'}</span><span>{frame?.gesture ? `${Math.round(frame.confidence * 100)}% confidence` : '—'}</span></div><p>{frame?.action ? `${actionNames[frame.action.name] || label(frame.action.name)} · ${frame.executed ? 'Sent to Windows' : 'Not executed'}` : 'Detected actions appear here.'}</p></section>
        <section className="media-activation"><h2>{air.paused ? 'Controls paused' : active ? 'Media controls enabled' : air.enabled && air.testMode ? 'Testing gestures' : 'Ready when you are'}</h2><p>{guidance}</p>
          {!connected ? <button className="btn secondary full" onClick={onConnect}><Wifi size={15}/>Connect companion</button>
            : air.paused ? <button className="btn secondary full" onClick={() => air.control(true, air.testMode)}><Play size={15}/>Resume gestures</button>
            : !cameraOn ? <button className="btn secondary full" disabled={air.cameraBusy} onClick={() => void air.startCamera()}><Camera size={15}/>Start camera for controls</button>
            : <button className="btn secondary full" onClick={() => air.control(!(air.enabled && air.testMode), true)}><ScanLine size={15}/>{air.enabled && air.testMode ? 'Stop gesture test' : 'Test gestures'}</button>}
          <label className="media-sensitivity"><span>Sensitivity <output>{air.settings.sensitivity.toFixed(1)}×</output></span><input type="range" aria-label="Media gesture sensitivity" min={0.2} max={2} step={0.1} value={air.settings.sensitivity} onChange={event => air.configure({ sensitivity: Number(event.target.value) })} style={{ '--range-progress': `${(air.settings.sensitivity - .2) / 1.8 * 100}%` } as CSSProperties}/><span><small>Precise</small><small>Responsive</small></span></label>
        </section>
      </aside>
    </div>
    <footer className="media-footer"><span><kbd>Esc</kbd> Stop controls while AirControl is focused.</span><span>Commands control Windows media; your player must support media keys.</span></footer>
  </div>;
}
