import { useEffect, useRef, useState } from 'react';
import { Maximize2, Minimize2, MonitorPlay, ScreenShare, Square, X } from 'lucide-react';
import type { PresentationStatus } from '../types';

/** Optional screen capture only. The shared webcam/MediaPipe pipeline is owned
 * by useAirControl and is never opened or stopped by this component. */
export default function PresentationPreview({ presentation }: { presentation: PresentationStatus | null }) {
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [fullscreen, setFullscreen] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const surface = useRef<HTMLElement>(null);
  const capture = useRef<MediaStream | null>(null);
  const generation = useRef(0);
  const acquiring = useRef(false);
  const supported = typeof navigator.mediaDevices?.getDisplayMedia === 'function';

  const stopPreview = () => {
    generation.current++;
    capture.current?.getTracks().forEach(track => track.stop());
    capture.current = null;
    setStream(null);
    setBusy(false);
    if (document.fullscreenElement === surface.current) void document.exitFullscreen().catch(() => {});
  };

  const share = async () => {
    if (!supported || acquiring.current) return;
    const request = ++generation.current;
    acquiring.current = true;
    setBusy(true); setError('');
    try {
      const next = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 15, max: 30 } }, audio: false });
      if (request !== generation.current) { next.getTracks().forEach(track => track.stop()); return; }
      const track = next.getVideoTracks()[0];
      if (!track || track.readyState !== 'live') { next.getTracks().forEach(item => item.stop()); throw new Error('The selected window is no longer available.'); }
      capture.current?.getTracks().forEach(item => item.stop());
      capture.current = next;
      setStream(next);
      track.addEventListener('ended', () => { if (capture.current === next) stopPreview(); }, { once: true });
    } catch (cause) {
      if (request === generation.current) setError(cause instanceof DOMException && cause.name === 'NotAllowedError'
        ? 'Preview sharing was cancelled or denied. Choose Share presentation to try again.'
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
      if (stream) void video.current.play().catch(() => setError('The preview could not play. Stop sharing and select the presentation again.'));
    }
  }, [stream]);

  useEffect(() => {
    const change = () => setFullscreen(document.fullscreenElement === surface.current);
    document.addEventListener('fullscreenchange', change);
    return () => document.removeEventListener('fullscreenchange', change);
  }, []);

  const expand = async () => {
    try {
      if (document.fullscreenElement === surface.current) await document.exitFullscreen();
      else await surface.current?.requestFullscreen();
    } catch { setError('Fullscreen preview is unavailable in this window.'); }
  };

  return <section className="presentation-preview" ref={surface} aria-label="Presentation preview">
    <div className="presentation-section-heading"><h2><MonitorPlay size={17} /> Presentation preview</h2><div>
      <span className={`presentation-status ${stream ? 'is-ready' : ''}`}><i />{stream ? 'Live preview' : 'Not shared'}</span>
      {stream && <button className="icon-button" aria-label="Stop sharing presentation" title="Stop sharing preview" onClick={stopPreview}><Square size={15} /></button>}
      <button className="icon-button" disabled={!stream} aria-label={fullscreen ? 'Exit presentation preview fullscreen' : 'Fullscreen presentation preview'} title="Fullscreen preview" onClick={() => void expand()}>{fullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}</button>
    </div></div>
    <div className={`presentation-preview-stage ${stream ? 'is-sharing' : ''}`}>
      <video ref={video} autoPlay playsInline muted aria-label="Live presentation window" hidden={!stream} />
      {!stream && <div className="presentation-preview-empty"><span><MonitorPlay size={32} strokeWidth={1.35} /></span><h3>Your presentation, in view</h3><p>Share your presentation window to see your slides here.<br />You can keep using gestures without a preview.</p><button className="btn secondary" disabled={busy || !supported} onClick={() => void share()}><ScreenShare size={16} />{busy ? 'Choose a window…' : 'Share presentation'}</button><small>{supported ? 'Choose your slide window in the browser’s share dialog.' : 'Window sharing is unavailable in this browser.'}</small></div>}
    </div>
    {error && <div className="presentation-notice" role="alert"><span>{error}</span><button className="icon-button" aria-label="Dismiss preview message" onClick={() => setError('')}><X size={15} /></button></div>}
    <div className="presentation-slide-info"><div><span>{stream ? 'Shared source' : 'Presentation source'}</span><strong title={stream?.getVideoTracks()[0]?.label}>{stream?.getVideoTracks()[0]?.label || 'No window selected'}</strong></div><div><span>Current slide / total</span><strong aria-label={presentation?.total_slides ? 'Presentation slide position' : 'Slide numbers unavailable'}>{presentation?.current_slide ?? '—'} / {presentation?.total_slides ?? '—'}</strong></div></div>
    <p className="presentation-metadata-note" aria-live="polite">{presentation?.name && <>{presentation.provider === 'powerpoint' ? 'PowerPoint' : 'Browser'}: {presentation.name} · </>}{presentation?.progress != null && <>Deck position {presentation.progress}% · </>}{presentation?.reason || 'Slide information is unavailable. Connect an updated Windows companion to read PowerPoint slide information.'}</p>
  </section>;
}
