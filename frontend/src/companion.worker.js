// Camera frames, JPEG encoding, backpressure and transport share one worker.
// The UI can be backgrounded without depending on an offscreen <video> repaint.
let socket;
let reader;
let generation = 0;
let pendingAt = 0;
let lastSent = 0;
let timeout;

function stopCapture() {
  generation++;
  const previous = reader;
  reader = null;
  void previous?.cancel().catch(() => {});
}

function failCapture(message) {
  stopCapture();
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'stop' }));
  postMessage({ type: 'capture_error', message });
}

async function capture(readable) {
  stopCapture();
  const current = generation;
  const source = readable.getReader();
  reader = source;
  const canvas = new OffscreenCanvas(640, 480);
  const context = canvas.getContext('2d', { alpha: false });
  try {
    if (!context) throw new Error('Camera rendering is unavailable.');
    while (current === generation) {
      const { value: frame, done } = await source.read();
      if (done) {
        if (current === generation) failCapture('Camera frames ended. Start the camera again.');
        break;
      }
      try {
        if (current !== generation || pendingAt || socket?.readyState !== WebSocket.OPEN || socket.bufferedAmount > 128000 || performance.now() - lastSent < 65) continue;
        const scale = Math.min(640 / frame.displayWidth, 480 / frame.displayHeight);
        const width = Math.max(16, Math.floor(frame.displayWidth * scale));
        const height = Math.max(16, Math.floor(frame.displayHeight * scale));
        if (canvas.width !== width) canvas.width = width;
        if (canvas.height !== height) canvas.height = height;
        context.setTransform(-1, 0, 0, 1, width, 0);
        context.drawImage(frame, 0, 0, width, height);
        const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: .72 });
        if (current === generation && socket?.readyState === WebSocket.OPEN) {
          pendingAt = Date.now();
          lastSent = performance.now();
          socket.send(blob);
        }
      } finally { frame.close(); }
    }
  } catch (error) {
    if (current === generation) failCapture(`Camera capture stopped: ${error.message}`);
  } finally { source.releaseLock(); }
}

self.onmessage = ({ data }) => {
  if (data.type === 'connect') {
    socket = new WebSocket(data.url);
    socket.onopen = () => postMessage({ type: 'open' });
    socket.onmessage = event => {
      try { if (JSON.parse(event.data).type === 'frame') pendingAt = 0; } catch { /* UI validates protocol. */ }
      postMessage({ type: 'message', data: event.data });
    };
    socket.onerror = () => postMessage({ type: 'error' });
    socket.onclose = event => {
      stopCapture(); clearInterval(timeout);
      postMessage({ type: 'close', code: event.code, reason: event.reason, wasClean: event.wasClean });
    };
    timeout = setInterval(() => {
      if (pendingAt && Date.now() - pendingAt > 8000) {
        pendingAt = 0;
        failCapture('Tracking timed out. Controls have stopped; reconnect the companion to retry.');
      }
    }, 500);
  } else if (data.type === 'send') {
    if (socket?.readyState === WebSocket.OPEN) socket.send(data.payload);
  } else if (data.type === 'camera') {
    void capture(data.readable);
  } else if (data.type === 'stop_camera') {
    stopCapture();
  } else if (data.type === 'close') {
    stopCapture(); clearInterval(timeout);
    socket?.close(data.code, data.reason);
  }
};
