import { useCallback, useEffect, useRef, useState } from 'react';
import { loadSettings, readStorage, saveStorage, validateSettings, settingsStored, sameSettings } from './types';
import { CompanionConnection } from './CompanionConnection';
import { useFloatingCamera } from './useFloatingCamera';
import type { Action, Frame, HistoryEntry, Mode, Settings, PresentationStatus, AudioStatus } from './types';

type Status = 'disconnected' | 'connecting' | 'connected';
const WS_URL = 'ws://127.0.0.1:8000/ws';
const MAX_HISTORY = 200;

export function useAirControl() {
  const [status, setStatus] = useState<Status>('disconnected');
  const [error, setError] = useState('');
  const [frame, setFrame] = useState<Frame | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [testMode, setTestMode] = useState(true);
  const [paused, setPaused] = useState(false);
  const [mode, setModeState] = useState<Mode>('mouse');
  const [settings, setSettingsState] = useState<Settings>(loadSettings);
  const [settingsSaved, setSettingsSaved] = useState(() => settingsStored(settings));
  const [settingsSync, setSettingsSync] = useState<'offline' | 'pending' | 'confirmed' | 'unconfirmed'>('offline');
  const [history, setHistory] = useState<HistoryEntry[]>(() => readStorage<HistoryEntry[]>('aircontrol.history', []));
  const [capabilities, setCapabilities] = useState({ system: false, volume: false, desktop_preview: false, presentation_telemetry: false, end_presentation: false, audio_control: false });
  const [audio, setAudio] = useState<AudioStatus | null>(null);
  const [presentation, setPresentation] = useState<PresentationStatus | null>(null);
  const [cameraVisible, setCameraVisible] = useState(true);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [deviceId, setDeviceId] = useState('');
  const [cameraBusy, setCameraBusy] = useState(false);
  const [readingAction, setReadingAction] = useState<{ action: Action | null; id: number }>({ action: null, id: 0 });
  const wsRef = useRef<CompanionConnection | null>(null);
  const settingsRef = useRef(settings);
  const modeRef = useRef(mode);
  const pendingMode = useRef<Mode | null>(null);
  const cameraRef = useRef<MediaStream | null>(null);
  const lastLogged = useRef({ action: '', time: 0 });
  const cameraGeneration = useRef(0);
  const alive = useRef(true);
  const connectingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const send = useCallback((payload: object) => {
    if (wsRef.current?.readyState !== WebSocket.OPEN) return false;
    wsRef.current.send(JSON.stringify(payload));
    return true;
  }, []);

  const acceptMode = useCallback((next: Mode) => {
    // Configure replies and already-running frames can still report the old
    // mode while an explicit mode command is waiting for acknowledgement.
    if (pendingMode.current && next !== pendingMode.current) return false;
    pendingMode.current = null;
    modeRef.current = next;
    setModeState(next);
    return true;
  }, []);

  const stop = useCallback(() => {
    send({ type: 'stop' });
    setEnabled(false);
    setPaused(false);
    setFrame(null);
  }, [send]);

  const stopCamera = useCallback(() => {
    cameraGeneration.current++;
    wsRef.current?.stopCamera();
    cameraRef.current?.getTracks().forEach(track => track.stop());
    cameraRef.current = null;
    setStream(null);
    setCameraBusy(false);
    stop();
  }, [stop]);

  const refreshDevices = useCallback(async () => {
    try { setDevices((await navigator.mediaDevices?.enumerateDevices() || []).filter(d => d.kind === 'videoinput')); }
    catch { /* Initial camera permission may hide the device list. */ }
  }, []);

  const startCamera = useCallback(async (selectedDevice = deviceId) => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Camera access needs a supported browser on localhost. Open http://127.0.0.1:5173 or the companion address.');
      return;
    }
    stopCamera();
    const generation = ++cameraGeneration.current;
    setCameraBusy(true);
    setError('');
    try {
      const media = await navigator.mediaDevices.getUserMedia({ audio: false, video: {
        width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 15, max: 20 },
        ...(selectedDevice ? { deviceId: { exact: selectedDevice } } : { facingMode: 'user' }),
      } });
      if (!alive.current || generation !== cameraGeneration.current) { media.getTracks().forEach(t => t.stop()); return; }
      cameraRef.current = media;
      setStream(media);
      const actualId = media.getVideoTracks()[0]?.getSettings().deviceId;
      if (actualId) setDeviceId(actualId);
      media.getVideoTracks()[0]?.addEventListener('ended', () => {
        if (cameraRef.current !== media) return;
        setError('The camera disconnected. Reconnect it, then start the camera again.'); stopCamera();
      });
      await refreshDevices();
    } catch (err) {
      if (generation !== cameraGeneration.current) return;
      const name = err instanceof DOMException ? err.name : '';
      setError(name === 'NotAllowedError' ? 'Camera permission was denied. Allow camera access in your browser’s address bar, then try again.'
        : name === 'NotFoundError' || name === 'OverconstrainedError' ? 'The selected camera is unavailable. Choose another camera or reconnect your webcam.'
        : 'Could not open the camera. Close other apps using it and try again.');
    } finally { if (generation === cameraGeneration.current) setCameraBusy(false); }
  }, [deviceId, refreshDevices, stopCamera]);

  const disconnect = useCallback(() => {
    send({ type: 'stop' });
    wsRef.current?.close(1000, 'User disconnected');
    wsRef.current = null;
    pendingMode.current = null;
    if (connectingTimer.current) clearTimeout(connectingTimer.current);
    setStatus('disconnected'); setEnabled(false); setPaused(false); setFrame(null);
  }, [send]);

  const connect = useCallback((token: string) => {
    disconnect();
    setError('');
    setStatus('connecting');
    const socket = new CompanionConnection(WS_URL);
    wsRef.current = socket;
    connectingTimer.current = setTimeout(() => {
      if (wsRef.current !== socket) return;
      setError('The companion did not respond. Run python -m backend and check the session token.');
      socket.close();
    }, 10000);
    socket.onopen = () => socket.send(JSON.stringify({ type: 'auth', token: token.trim() }));
    socket.onmessage = event => {
      if (wsRef.current !== socket) return;
      let data;
      try { data = JSON.parse(event.data); } catch { setError('Received an invalid companion response.'); disconnect(); return; }
      if (data.type === 'ready') {
        if (connectingTimer.current) clearTimeout(connectingTimer.current);
        setStatus('connected'); setEnabled(false); setTestMode(true); setPaused(false);
        setCapabilities({ system: false, volume: false, desktop_preview: false, presentation_telemetry: false, end_presentation: false, audio_control: false, ...data.capabilities });
        if (!(data.reading_gestures_revision >= 4)) {
          setError('The running companion has older reading gesture code. Stop it with Ctrl+C, run scripts/start.ps1 again, then reconnect using its new token. Refreshing this page alone does not update the companion.');
        }
        try { sessionStorage.setItem('aircontrol.token', token.trim()); } catch { /* Token can be entered again. */ }
        pendingMode.current = modeRef.current;
        setSettingsSync('pending');
        send({ type: 'configure', settings: settingsRef.current });
        send({ type: 'mode', mode: modeRef.current });
      } else if (data.type === 'audio_status') {
        if (modeRef.current === 'media') setAudio({ ...data, receivedAt: Date.now() });
      } else if (data.type === 'presentation_status') {
        if (modeRef.current === 'presentation') setPresentation({ ...data, receivedAt: Date.now() });
      } else if (data.type === 'preview_status') {
        if (data.error) setError(data.error);
      } else if (data.type === 'error') {
        setSettingsSync(previous => previous === 'pending' ? 'unconfirmed' : previous);
        setError(data.message || 'The companion reported an error.');
      } else if (data.type === 'state') {
        if (sameSettings(data.settings, settingsRef.current)) setSettingsSync('confirmed');
        if (data.mode && !acceptMode(data.mode)) return;
        if (typeof data.enabled === 'boolean') setEnabled(data.enabled);
        if (typeof data.test_mode === 'boolean') setTestMode(data.test_mode);
        if (typeof data.paused === 'boolean') setPaused(data.paused);
      } else if (data.type === 'action' && data.action) {
        if (modeRef.current === 'media' && ['set_volume', 'set_mute'].includes(data.action.name)) send({ type: 'audio_status' });
        const now = Date.now();
        setHistory(prev => [{ id: now + Math.random(), time: now, gesture: 'manual_control', action: data.action.name, executed: Boolean(data.executed), confidence: 1, mode: modeRef.current }, ...prev].slice(0, MAX_HISTORY));
      } else if (data.type === 'frame') {
        const next = data as Frame;
        if (next.mode && !acceptMode(next.mode)) return;
        setFrame(next); setEnabled(next.enabled); setTestMode(next.test_mode);
        setPaused(Boolean(next.paused));
        if (next.error) setError(next.error);
        if (next.action && next.mode === 'reading' && next.executed) {
          setReadingAction(prev => ({ action: next.action, id: prev.id + 1 }));
        }
        if (next.action && next.action.name !== 'cursor_move') {
          const now = Date.now();
          if (lastLogged.current.action !== next.action.name || now - lastLogged.current.time > 600) {
            lastLogged.current = { action: next.action.name, time: now };
            const entry: HistoryEntry = { id: now + Math.random(), time: now, gesture: next.gesture || 'unknown', action: next.action.name, executed: next.executed, confidence: next.confidence, mode: next.mode };
            setHistory(prev => [entry, ...prev].slice(0, MAX_HISTORY));
          }
        }
      }
    };
    socket.onCaptureError = message => {
      if (wsRef.current !== socket || !cameraRef.current) return;
      setError(message); stopCamera();
    };
    socket.onerror = () => {
      if (wsRef.current === socket) setError('Cannot reach the local companion. Start it with python -m backend, then reconnect.');
    };
    socket.onclose = event => {
      if (wsRef.current !== socket) return;
      if (connectingTimer.current) clearTimeout(connectingTimer.current);
      wsRef.current = null;
      pendingMode.current = null;
      setStatus('disconnected'); setEnabled(false); setPaused(false); setFrame(null);
      if (event.code !== 1000 && event.reason) setError(event.reason);
    };
  }, [disconnect, send, acceptMode, stopCamera]);

  const configure = useCallback((partial: Partial<Settings>) => {
    const updated = { ...settingsRef.current, ...partial };
    if (!validateSettings(updated)) { setError('Invalid gesture settings. Use the supported ranges and actions.'); return false; }
    settingsRef.current = updated;
    setSettingsState(updated);
    const saved = saveStorage('aircontrol.settings', updated);
    if (saved) saveStorage('aircontrol.settingsVersion', 2);
    setSettingsSaved(saved);
    setSettingsSync(send({ type: 'configure', settings: partial }) ? 'pending' : 'offline');
    return saved;
  }, [send]);

  useEffect(() => {
    if (status !== 'connected') { setSettingsSync('offline'); return; }
    if (settingsSync !== 'pending') return;
    const timer = setTimeout(() => setSettingsSync(previous => previous === 'pending' ? 'unconfirmed' : previous), 4000);
    return () => clearTimeout(timer);
  }, [status, settingsSync, settings]);

  const setMode = useCallback((next: Mode) => {
    modeRef.current = next; setModeState(next);
    pendingMode.current = wsRef.current?.readyState === WebSocket.OPEN ? next : null;
    send({ type: 'mode', mode: next });
  }, [send]);

  const control = useCallback((nextEnabled: boolean, nextTestMode = testMode) => {
    if (nextEnabled && !cameraRef.current) { setError('Start the camera before enabling gesture control.'); return; }
    if (!send({ type: 'control', enabled: nextEnabled, test_mode: nextTestMode })) setError('Connect the desktop companion first.');
  }, [send, testMode]);

  const manualAction = useCallback((action: string, value?: number) => {
    if (!enabled || testMode || paused) { setError('Enable and resume live control to use desktop actions.'); return; }
    send({ type: 'action', action, value });
  }, [enabled, send, testMode, paused]);

  useEffect(() => {
    saveStorage('aircontrol.history', history);
  }, [history]);

  useEffect(() => {
    alive.current = true;
    void refreshDevices();
    navigator.mediaDevices?.addEventListener('devicechange', refreshDevices);
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') stop(); };
    const onPageHide = () => { send({ type: 'stop' }); cameraRef.current?.getTracks().forEach(t => t.stop()); };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      alive.current = false; cameraGeneration.current++;
      navigator.mediaDevices?.removeEventListener('devicechange', refreshDevices);
      window.removeEventListener('keydown', onKey); window.removeEventListener('pagehide', onPageHide);
      wsRef.current?.close(); cameraRef.current?.getTracks().forEach(t => t.stop());
      if (connectingTimer.current) clearTimeout(connectingTimer.current);
    };
  }, [refreshDevices, send, stop]);

  useEffect(() => {
    const socket = wsRef.current;
    if (!stream || status !== 'connected' || !socket) return;
    try { socket.startCamera(stream); }
    catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Background camera capture could not start.');
      stop();
    }
    return () => socket.stopCamera();
  }, [stream, status, stop]);

  const floatingCamera = useFloatingCamera(stream, enabled, setError,
    status === 'connected' && capabilities.desktop_preview, send, cameraVisible);

  useEffect(() => {
    setPresentation(null);
    if (status !== 'connected' || mode !== 'presentation' || !capabilities.presentation_telemetry) return;
    const poll = () => {
      setPresentation(previous => previous && Date.now() - previous.receivedAt > 3500 ? null : previous);
      send({ type: 'presentation_status' });
    };
    poll();
    const timer = setInterval(poll, 1000);
    return () => clearInterval(timer);
  }, [status, mode, capabilities.presentation_telemetry, send]);

  useEffect(() => {
    setAudio(null);
    if (status !== 'connected' || mode !== 'media' || !capabilities.audio_control) return;
    const poll = () => {
      setAudio(previous => previous && Date.now() - previous.receivedAt > 3500 ? null : previous);
      send({ type: 'audio_status' });
    };
    poll();
    const timer = setInterval(poll, 1000);
    return () => clearInterval(timer);
  }, [status, mode, capabilities.audio_control, send]);

  return { status, error, setError, frame, enabled, testMode, paused, mode, settings, settingsSaved, settingsSync, history, capabilities, presentation, audio,
    stream, devices, deviceId, setDeviceId, cameraBusy, connect, disconnect, startCamera, stopCamera,
    ...floatingCamera, setCameraVisible, stop, configure, setMode, control, manualAction, readingAction, clearHistory: () => setHistory([]) };
}

export type AirControl = ReturnType<typeof useAirControl>;
