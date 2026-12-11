import { useEffect, useRef, useState } from 'react';
import { Check, Fingerprint, Hand, ScanLine } from 'lucide-react';
import Dialog from './Dialog';
import CameraPreview from './CameraPreview';
import type { AirControl } from '../useAirControl';

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

export default function Calibration({ open, onClose, air, onConnect }: { open: boolean; onClose: () => void; air: AirControl; onConnect: () => void }) {
  const [step, setStep] = useState<'ready' | 'open' | 'pinch' | 'done'>('ready');
  const [count, setCount] = useState(0);
  const [threshold, setThreshold] = useState(air.settings.pinch_threshold);
  const samples = useRef<number[]>([]);
  const openGap = useRef(0);
  const lastFrame = useRef(0);
  const started = useRef(false);
  useEffect(() => {
    if (!open) { setStep('ready'); setCount(0); samples.current = []; }
  }, [open]);
  useEffect(() => {
    if (!open || (step !== 'open' && step !== 'pinch') || !air.frame || air.frame.timestamp === lastFrame.current) return;
    lastFrame.current = air.frame.timestamp;
    const hand = air.frame.hands[0];
    if (!hand || hand.confidence < air.settings.confidence_threshold || air.frame.hands.length !== 1) return;
    const p = hand.landmarks;
    const distance = (a: number, b: number) => Math.hypot(p[a].x - p[b].x, p[a].y - p[b].y);
    const scale = Math.max(distance(0, 9), distance(5, 17), 0.04);
    const gap = distance(4, 8) / scale;
    // Sample clearly distinct positions, independent of the current pinch setting.
    if (step === 'open' ? gap < 0.7 : gap > 0.45 || gap > openGap.current * 0.5) return;
    samples.current.push(gap); setCount(samples.current.length);
    if (samples.current.length < 20) return;
    if (step === 'open') { openGap.current = median(samples.current); samples.current = []; setCount(0); setStep('pinch'); }
    else {
      const closed = median(samples.current);
      setThreshold(Math.round(Math.max(0.15, Math.min(0.6, closed + (openGap.current - closed) * 0.2)) * 100) / 100);
      setStep('done');
    }
  }, [open, step, air.frame, air.settings.confidence_threshold]);
  function close() { if (started.current) { air.stop(); started.current = false; } onClose(); }
  return <Dialog open={open} onClose={close} title="Make tracking fit your hand" wide>
    <p className="dialog-copy">Calibration measures the thumb-to-index gap against your palm size. Use one hand at your normal working distance. Desktop actions stay off during calibration.</p>
    <div className="calibration-layout"><CameraPreview air={air} compact/><div className="calibration-instructions">
      {step === 'ready' && <><ScanLine size={32}/><h3>Find your comfortable distance</h3><p>Keep your full hand visible in good light. We’ll sample an open hand, then a pinch.</p><button className="btn primary" onClick={() => { if (air.status !== 'connected') { onConnect(); return; } if (!air.stream) { void air.startCamera(); return; } air.control(true, true); started.current = true; samples.current = []; setCount(0); setStep('open'); }}>{air.status !== 'connected' ? 'Connect companion' : !air.stream ? 'Start camera' : 'Begin calibration'}</button></>}
      {(step === 'open' || step === 'pinch') && <>{step === 'open' ? <Hand size={35}/> : <Fingerprint size={35}/>}<span className="eyebrow">{step === 'open' ? 'STEP 1 OF 2' : 'STEP 2 OF 2'}</span><h3>{step === 'open' ? 'Open your hand' : 'Touch thumb to index'}</h3><p>{step === 'open' ? 'Spread your thumb and index finger. Hold your hand steady.' : 'Make a gentle pinch. Keep the rest of your hand visible.'}</p><div className="calibration-progress"><span style={{width:`${count / 20 * 100}%`}}/></div><small>{count} of 20 valid frames collected</small>{!air.frame?.hands.length && <p className="inline-error">Waiting for a visible hand.</p>}</>}
      {step === 'done' && <><Check size={35}/><h3>A more personal fit</h3><p>Your measured pinch threshold is <strong>{threshold}</strong> of your palm size. It will apply to clicks, dragging, and zoom detection.</p><button className="btn primary" onClick={() => { air.configure({ pinch_threshold: threshold }); close(); }}><Check size={16}/>Save calibration</button></>}
    </div></div>
  </Dialog>;
}
