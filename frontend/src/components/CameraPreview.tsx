import { useEffect, useRef } from 'react';
import { Camera, CameraOff, Expand, Hand, PictureInPicture2, ScanLine, ShieldCheck } from 'lucide-react';
import type { AirControl } from '../useAirControl';
import { label } from '../types';

const connections = [[0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],[10,11],[11,12],[9,13],[13,14],[14,15],[15,16],[13,17],[17,18],[18,19],[19,20],[0,17]];

export function HandIllustration({ small = false }: { small?: boolean }) {
  return <svg className={small ? 'hand-illustration small' : 'hand-illustration'} viewBox="0 0 240 260" fill="none" aria-hidden="true">
    <path d="M86 231c-11-23-26-42-41-62l-14-23c-9-16 5-29 18-16l30 31-10-98c-2-21 21-24 24-4l9 66-1-86c0-21 25-21 26-1l3 84 8-72c2-21 25-17 24 2l-4 78 10-53c4-18 26-12 22 7l-10 80c-4 28-16 46-28 67" stroke="var(--color-accent)" strokeWidth="2" strokeLinecap="round" fill="var(--color-accent-soft)"/>
    <g stroke="var(--color-accent)" strokeWidth="1.5" opacity=".7"><path d="m119 216-33-41-40-31M119 216l-20-70-19-83M119 216l3-76-9-97M119 216l26-72 7-89M119 216l44-61 15-71"/><path d="m99 146 23-6 23 4 18 11"/></g>
    {[[119,216],[86,175],[67,161],[46,144],[99,146],[90,112],[84,86],[80,63],[122,140],[119,104],[115,73],[113,43],[145,144],[147,111],[150,81],[152,55],[163,155],[169,127],[174,103],[178,84]].map(([x,y],i)=><circle key={i} cx={x} cy={y} r={i===0?4:3} fill="var(--color-accent)"/>)}
    <circle cx="119" cy="216" r="10" stroke="var(--color-accent)" opacity=".3"/>
  </svg>;
}

export default function CameraPreview({ air, compact = false, dashboard = false }: { air: AirControl; compact?: boolean; dashboard?: boolean }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const video = videoRef.current;
    if (video) { video.srcObject = air.stream; if (air.stream) void video.play().catch(() => {}); }
  }, [air.stream]);
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!ctx || !canvas) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const tokens = getComputedStyle(canvas);
    const accent = tokens.getPropertyValue('--color-accent').trim();
    const pointFill = tokens.getPropertyValue('--color-on-accent').trim();
    for (const hand of air.frame?.hands || []) {
      ctx.strokeStyle = accent; ctx.lineWidth = 2.5; ctx.shadowBlur = 0;
      for (const [a,b] of connections) {
        const p = hand.landmarks[a], q = hand.landmarks[b];
        if (!p || !q) continue;
        ctx.beginPath(); ctx.moveTo(p.x * canvas.width, p.y * canvas.height); ctx.lineTo(q.x * canvas.width, q.y * canvas.height); ctx.stroke();
      }
      for (const p of hand.landmarks) { ctx.beginPath(); ctx.arc(p.x * canvas.width, p.y * canvas.height, 4, 0, 2 * Math.PI); ctx.fillStyle = pointFill; ctx.fill(); ctx.stroke(); }
    }
  }, [air.frame]);
  const handCount = air.frame?.hands.length || 0;
  const handLabel = handCount ? `${handCount} hand${handCount > 1 ? 's' : ''} detected` : air.status === 'connected' ? 'Position your hand in the frame' : 'Camera ready. Companion not connected.';
  return <section className={`camera-card panel ${compact ? 'compact' : ''} ${dashboard ? 'dashboard-camera' : ''}`} ref={containerRef}>
    {!compact && <div className="panel-heading"><div><ScanLine size={17}/><h2>{dashboard ? 'Camera workspace' : 'Live workspace'}</h2></div>{air.stream && <button className="btn secondary" aria-label={air.floating ? 'Close mini camera' : 'Float camera over apps'} title="Keep the camera visible over your other apps" onClick={() => void air.floatCamera()}>{dashboard ? <><PictureInPicture2 size={15}/><span>{air.floating ? 'Close mini camera' : 'Mini camera'}</span></> : air.floating ? 'Close mini camera' : 'Float camera over apps'}</button>}<span className={`status-pill ${air.stream ? 'green' : ''}`}><i/>{air.stream ? 'Camera on' : 'Camera off'}</span></div>}
    {!compact && !dashboard && air.stream && <p className="camera-background-hint">{air.capabilities.desktop_preview
      ? 'Mini camera includes tracking lines and opens automatically when you switch tabs, minimize Chrome, or visit a page without the camera. Enable live control or Test gestures to use it.'
      : 'Restart the updated Windows companion for automatic mini camera with tracking lines. Browser picture-in-picture requires permission and shows raw video.'} Keep this tab open while using other apps.</p>}
    <div className={`camera-stage ${air.stream ? 'streaming' : ''}`}>
      <video ref={videoRef} muted playsInline aria-label="Live webcam preview"/>
      <canvas ref={canvasRef} width={640} height={air.stream ? Math.round(640 * ((air.stream.getVideoTracks()[0]?.getSettings().height || 480) / (air.stream.getVideoTracks()[0]?.getSettings().width || 640))) : 480} aria-label="Detected hand landmarks"/>
      {!air.stream && <div className="camera-empty">{dashboard ? <span className="dashboard-camera-empty-icon"><Camera size={26} strokeWidth={1.5}/></span> : <div className="hand-orbit"><HandIllustration/><div className="orbit-label"><span/>YOUR NEXT MOVE STARTS HERE</div></div>}<h3>{dashboard ? 'Start with your camera' : 'A little movement. A lot of possibility.'}</h3><p>{dashboard ? 'Turn on your webcam to see your hand movements here.' : 'Turn on your camera to bring your workspace to life.'}</p><button className="btn primary" onClick={() => void air.startCamera()} disabled={air.cameraBusy}><Camera size={17}/>{air.cameraBusy ? 'Opening camera…' : 'Start camera'}</button><span className="privacy-caption"><ShieldCheck size={13}/> Camera frames stay on your device</span></div>}
      {air.stream && <><div className="camera-top-label"><span className={dashboard ? `dashboard-status-dot ${air.frame ? 'is-connected' : ''}` : 'live-dot'}/>{dashboard
        ? air.status !== 'connected' ? 'Camera preview' : !air.frame ? 'Waiting for tracking' : air.paused ? 'Controls paused' : air.enabled && !air.testMode ? 'Live control' : air.enabled && air.testMode ? 'Gesture test' : 'Tracking preview'
        : air.status === 'connected' ? (air.testMode ? 'TRACKING · TEST MODE' : air.enabled ? 'TRACKING · LIVE CONTROL' : 'TRACKING · PAUSED') : 'PREVIEW · CONNECT COMPANION'}</div>
        {dashboard ? <div className="dashboard-camera-overlay"><span><Hand size={15}/>{handLabel}</span><div><span>Detected gesture</span><strong>{air.frame?.gesture ? label(air.frame.gesture) : 'Waiting for a gesture'}</strong></div></div> : <div className="camera-bottom-label"><Hand size={15}/>{handLabel}</div>}</>}
      {!dashboard && <div className="frame-corners" aria-hidden="true"><i/><i/><i/><i/></div>}
      {air.stream && <div className="camera-tools"><button className="icon-button" title="Stop camera" aria-label="Stop camera" onClick={air.stopCamera}><CameraOff size={17}/></button><button className="icon-button" title="Expand camera" aria-label="Expand camera" onClick={() => { void containerRef.current?.requestFullscreen().catch(() => air.setError('Fullscreen is not available in this browser.')); }}><Expand size={17}/></button></div>}
    </div>
    {!compact && <div className="camera-footer"><span><i className={handCount ? 'dot green' : 'dot'}/>{handCount ? `${handCount} hand${handCount > 1 ? 's' : ''} in frame` : 'Waiting for your hand'}</span><div><span>{air.frame ? `${Math.round(air.frame.fps)} FPS` : '— FPS'}</span><span>{air.frame ? `${Math.round(air.frame.latency_ms)} ms` : '— ms'}</span><span>MediaPipe Hands</span></div></div>}
  </section>;
}
