const { routeWorkerSocket } = require('./worker-socket-fixture.cjs');
const { test, expect } = require('@playwright/test');
const { nativeCameraOptions } = require('./native-camera-fixture.cjs');

test.use({
  launchOptions: nativeCameraOptions,
  permissions: ['camera'],
});

test('worker capture survives background tabs and an occupied UI thread; PiP shares the camera', async ({ page, context }) => {
  test.setTimeout(45000);
  const state = { enabled: false, test_mode: true, paused: false, mode: 'mouse' };
  let frames = 0, lastFrame = 0, stoppedForMissingFrames = false;
  const commands = [];
  let socket;
  await page.addInitScript(() => {
    window.__captureDiagnostics = [];
    const NativeWorker = window.Worker;
    window.Worker = class extends NativeWorker {
      constructor(...args) {
        super(...args);
        this.addEventListener('message', event => {
          if (event.data.type === 'capture_error') window.__captureDiagnostics.push({ at: Date.now(), ...event.data });
        });
      }
    };
    const getMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    window.__cameraRequests = 0;
    navigator.mediaDevices.getUserMedia = options => { window.__cameraRequests++; return getMedia(options); };
    const setHandler = navigator.mediaSession.setActionHandler.bind(navigator.mediaSession);
    navigator.mediaSession.setActionHandler = (action, handler) => {
      if (action === 'enterpictureinpicture') window.__autoPip = handler;
      return setHandler(action, handler);
    };
  });
  await routeWorkerSocket(page, ws => {
    socket = ws;
    const sendState = () => ws.send(JSON.stringify({ type: 'state', ...state }));
    ws.onMessage(raw => {
      if (typeof raw !== 'string') {
        frames++; lastFrame = Date.now();
        ws.send(JSON.stringify({ type: 'frame', ...state, hands: [], action: null, executed: false, confidence: 0, fps: 15, latency_ms: 8, error: null }));
        return;
      }
      const message = JSON.parse(raw); commands.push(message);
      if (message.type === 'auth') ws.send(JSON.stringify({ type: 'ready', ...state, reading_gestures_revision: 4, capabilities: { system: false, volume: false } }));
      else if (message.type === 'mode') { state.mode = message.mode; sendState(); }
      else if (message.type === 'configure') sendState();
      else if (message.type === 'control') {
        Object.assign(state, { enabled: message.enabled, test_mode: message.test_mode, paused: false }); lastFrame = Date.now(); sendState();
      } else if (message.type === 'stop') { state.enabled = false; sendState(); }
    });
  });
  const watchdog = setInterval(() => {
    if (state.enabled && Date.now() - lastFrame > 2000) {
      state.enabled = false; stoppedForMissingFrames = true;
      socket.send(JSON.stringify({ type: 'state', ...state }));
    }
  }, 100);
  try {
    await page.goto('/#workspace');
    await page.getByRole('button', { name: 'Connect companion', exact: true }).click();
    await page.getByLabel('Session token').fill('background-test-token');
    await page.getByRole('dialog').getByRole('button', { name: 'Connect companion', exact: true }).click();
    await expect(page.getByText('System connected', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Start camera', exact: true }).click();
    try { await expect.poll(() => frames).toBeGreaterThan(5); }
    catch (error) { console.log('Capture lifecycle:', await page.evaluate(() => window.__captureDiagnostics)); throw error; }
    const beforeCollection = frames;
    const devtools = await context.newCDPSession(page);
    await devtools.send('HeapProfiler.collectGarbage');
    await expect.poll(() => frames).toBeGreaterThan(beforeCollection + 3);
    await devtools.detach();
    await page.getByRole('switch', { name: 'Enable live gesture control' }).click();
    await expect.poll(() => state.enabled).toBe(true);
    await expect.poll(() => page.evaluate(() => typeof window.__autoPip)).toBe('function');

    // Give a trusted activation to the exact callback registered for automatic
    // PiP. Chrome owns when to invoke it and its site permission prompt.
    await page.evaluate(() => {
      const trigger = document.createElement('button');
      trigger.textContent = 'Test browser PiP callback';
      trigger.style.cssText = 'position:fixed;right:10px;top:10px;z-index:10000;background:white;color:black;padding:12px';
      trigger.onclick = () => window.__autoPip();
      document.body.append(trigger);
    });
    await page.getByRole('button', { name: 'Test browser PiP callback' }).click();
    await expect.poll(() => page.evaluate(() => Boolean(document.pictureInPictureElement))).toBe(true);
    expect(await page.evaluate(() => window.__cameraRequests)).toBe(1);

    const other = await context.newPage();
    await other.goto('about:blank'); await other.bringToFront();
    const beforeHidden = frames;
    await new Promise(resolve => setTimeout(resolve, 3500));
    expect(frames - beforeHidden).toBeGreaterThan(15);
    expect(stoppedForMissingFrames).toBe(false);

    // A UI stall longer than the companion's two-second camera watchdog must
    // not prevent the worker from receiving native frames or server replies.
    const beforeBusy = frames;
    await page.evaluate(() => { const until = performance.now() + 3200; while (performance.now() < until) { /* intentional UI stall */ } });
    expect(frames - beforeBusy).toBeGreaterThan(10);
    expect(stoppedForMissingFrames).toBe(false);
    await other.close(); await page.bringToFront();
    await page.getByRole('button', { name: 'Gesture Settings', exact: true }).click();
    expect(await page.evaluate(() => window.__cameraRequests)).toBe(1);
    expect(state.enabled).toBe(true);
    await page.getByRole('button', { name: /Stop controls/ }).click();
    await expect.poll(() => state.enabled).toBe(false);
    await expect.poll(() => page.evaluate(() => document.pictureInPictureElement === null)).toBe(true);
    expect(commands.some(c => c.type === 'stop')).toBe(true);
    await page.getByRole('button', { name: 'Dashboard', exact: true }).click();
    await page.locator('.dashboard-page').getByRole('button', { name: 'Stop camera', exact: true }).click();
    await expect(page.getByText('Camera off', { exact: true })).toBeVisible();
    await new Promise(resolve => setTimeout(resolve, 200));
    const stoppedFrames = frames;
    await new Promise(resolve => setTimeout(resolve, 400));
    expect(frames).toBe(stoppedFrames);
    await page.getByRole('button', { name: 'Start camera', exact: true }).click();
    await expect.poll(() => frames).toBeGreaterThan(stoppedFrames + 3);
    expect(await page.evaluate(() => window.__cameraRequests)).toBe(2);
  } finally { clearInterval(watchdog); }
});
