type TrackProcessor = new (options: { track: MediaStreamTrack; maxBufferSize: number }) => { readable: ReadableStream<VideoFrame> };

/** A WebSocket-shaped bridge. The worker owns the real connection and capture. */
export class CompanionConnection {
  readyState: number = WebSocket.CONNECTING;
  onopen: (() => void) | null = null;
  onmessage: ((event: MessageEvent<string>) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;
  onCaptureError: ((message: string) => void) | null = null;
  private worker = new Worker(new URL('./companion.worker.js', import.meta.url), { type: 'module' });
  private captureTrack: MediaStreamTrack | null = null;
  private processor: InstanceType<TrackProcessor> | null = null;
  private closeTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(url: string) {
    this.worker.onmessage = ({ data }) => {
      if (data.type === 'open') { this.readyState = WebSocket.OPEN; this.onopen?.(); }
      else if (data.type === 'message') this.onmessage?.(new MessageEvent('message', { data: data.data }));
      else if (data.type === 'error') this.onerror?.();
      else if (data.type === 'capture_error' && this.captureTrack) this.onCaptureError?.(data.message);
      else if (data.type === 'close') {
        this.finishClose(data);
      }
    };
    this.worker.onerror = event => {
      this.onCaptureError?.(`Background tracking could not start: ${event.message || 'worker failed'}`);
      this.close(4001, 'Background tracking failed');
    };
    this.worker.postMessage({ type: 'connect', url });
  }

  private finishClose(event: CloseEventInit) {
    if (this.readyState === WebSocket.CLOSED) return;
    this.readyState = WebSocket.CLOSED;
    this.captureTrack?.stop(); this.captureTrack = null;
    this.processor = null;
    if (this.closeTimer) clearTimeout(this.closeTimer);
    this.closeTimer = null;
    this.worker.terminate();
    this.onclose?.(new CloseEvent('close', event));
  }

  send(payload: string) {
    if (this.readyState !== WebSocket.OPEN) return;
    this.worker.postMessage({ type: 'send', payload });
  }

  startCamera(stream: MediaStream) {
    this.stopCamera();
    const Processor = (window as unknown as { MediaStreamTrackProcessor?: TrackProcessor }).MediaStreamTrackProcessor;
    if (!Processor || typeof OffscreenCanvas === 'undefined') {
      throw new Error('Background tracking needs a current Chrome or Edge browser. Open AirControl there and start the camera again.');
    }
    // Clone the existing track, not the camera. Stopping capture must not stop
    // the shared preview/PiP track, and there is still only one getUserMedia call.
    const track = stream.getVideoTracks()[0].clone();
    this.captureTrack = track;
    try {
      // Keep the producer alive for the full lifetime of the transferred stream.
      this.processor = new Processor({ track, maxBufferSize: 1 });
      this.worker.postMessage({ type: 'camera', readable: this.processor.readable }, [this.processor.readable]);
    } catch (error) { track.stop(); this.captureTrack = null; this.processor = null; throw error; }
  }

  stopCamera() {
    this.worker.postMessage({ type: 'stop_camera' });
    this.captureTrack?.stop(); this.captureTrack = null;
    this.processor = null;
  }

  close(code = 1000, reason = '') {
    if (this.readyState >= WebSocket.CLOSING) return;
    this.readyState = WebSocket.CLOSING;
    this.captureTrack?.stop(); this.captureTrack = null;
    this.processor = null;
    this.worker.postMessage({ type: 'close', code, reason });
    // A crashed/unresponsive worker cannot emit its own close event. Notify
    // React as well as releasing it, otherwise the connection stays "connected".
    this.closeTimer = setTimeout(() => this.finishClose({ code, reason: reason || 'Companion worker did not close', wasClean: false }), 2000);
  }
}
