import { useEffect, useRef, useState } from 'react';
import { Globe2, ScreenShare, Square, X } from 'lucide-react';

/** User-selected display capture, independent of the shared hand-tracking camera. */
export default function BrowserPreview() {
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const capture = useRef<MediaStream | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const generation = useRef(0);
  const acquiring = useRef(false);
  const supported = typeof navigator.mediaDevices?.getDisplayMedia === 'function';

  const stop = () => {
    generation.current++;
    capture.current?.getTracks().forEach(track => track.stop());
    capture.current = null;
    setStream(null);
    setBusy(false);
  };
  const share = async () => {
    if (!supported || acquiring.current) return;
    const request = ++generation.current;
    acquiring.current = true;
    setBusy(true); setError('');
    try {
      const next = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 10, max: 15 } }, audio: false });
      if (request !== generation.current) { next.getTracks().forEach(track => track.stop()); return; }
      const track = next.getVideoTracks()[0];
      if (!track || track.readyState !== 'live') { next.getTracks().forEach(item => item.stop()); throw new Error('The selected window is no longer available.'); }
      capture.current?.getTracks().forEach(item => item.stop());
      capture.current = next;
      setStream(next);
      track.addEventListener('ended', () => { if (capture.current === next) stop(); }, { once: true });
    } catch (cause) {
      if (request === generation.current) setError(cause instanceof DOMException && cause.name === 'NotAllowedError'
        ? 'Window sharing was cancelled or denied. You can try again or use gestures without a preview.'
        : cause instanceof Error ? cause.message : 'This window could not be shared. Try choosing it again.');
    } finally {
      acquiring.current = false;
      if (request === generation.current) setBusy(false);
    }
  };
  useEffect(() => () => {
    generation.current++;
    capture.current?.getTracks().forEach(track => track.stop());
    capture.current = null;
  }, []);
  useEffect(() => {
    if (video.current) {
      video.current.srcObject = stream;
      if (stream) void video.current.play().catch(() => setError('The preview could not play. Stop sharing and select the window again.'));
    }
  }, [stream]);

  return <section className="browser-preview" aria-label="Browser window preview">
    <div className="browser-section-heading"><h2><Globe2 size={17}/>Browser workspace</h2><div><span className={`browser-status ${stream ? 'is-ready' : ''}`}><i/>{stream ? 'Live window preview' : 'Preview not shared'}</span>{stream && <button className="icon-button" aria-label="Stop sharing browser preview" title="Stop sharing preview" onClick={stop}><Square size={15}/></button>}</div></div>
    <div className={`browser-preview-stage ${stream ? 'is-sharing' : ''}`}>
      <video ref={video} autoPlay playsInline muted hidden={!stream} aria-label="Shared browser window"/>
      {!stream && <div className="browser-preview-empty"><Globe2 size={32} strokeWidth={1.4}/><h3>Your browser, in view</h3><p>Share a browser window or tab for a live preview.<br/>Gesture controls work with or without it.</p>{supported ? <button className="btn secondary" disabled={busy} onClick={() => void share()}><ScreenShare size={16}/>{busy ? 'Choose a window…' : 'Share browser window'}</button> : <span>Window sharing is unavailable in this browser.</span>}<small>Select your target window, rather than this control page.</small></div>}
    </div>
    {error && <div className="browser-notice" role="alert"><span>{error}</span><button className="icon-button" aria-label="Dismiss browser preview message" onClick={() => setError('')}><X size={15}/></button></div>}
    <div className="browser-source"><span>{stream ? 'Shared source' : 'Active browser information'}</span><strong title={stream?.getVideoTracks()[0]?.label}>{stream ? stream.getVideoTracks()[0]?.label || 'User-selected screen capture' : 'Not provided by the companion'}</strong><p>{stream ? 'This is the source you selected, not detection of the active window. Commands still go to the focused app.' : 'The companion sends desktop input; it does not report the active browser, tab title or URL.'}</p></div>
  </section>;
}
