const { test, expect } = require('@playwright/test');
const { routeWorkerSocket } = require('./worker-socket-fixture.cjs');
const { nativeCameraOptions } = require('./native-camera-fixture.cjs');
const fs = require('node:fs');
fs.mkdirSync('artifacts/presentation', { recursive: true });
test.use({ launchOptions: nativeCameraOptions, permissions: ['camera'] });

async function companion(page, system = true, telemetry = false) {
  let socket, freeze = false, settings = {}, gesture = null;
  let presentation = { provider: 'powerpoint', state: 'presenting', name: 'Transport test.pptx', current_slide: 2, total_slides: 4, progress: 50, can_end: true, reason: 'Deck position, including hidden slides.' };
  let omitTelemetry = false;
  const commands = [];
  const state = { mode: 'mouse', enabled: false, test_mode: true, paused: false };
  const points = Array.from({ length: 21 }, (_, i) => ({ x: .25 + (i % 5) * .08, y: .25 + Math.floor(i / 5) * .08, z: 0 }));
  const frame = (action = null) => {
    if (freeze) return;
    socket.send(JSON.stringify({ type: 'frame', ...state, hands: gesture ? [{ landmarks: points, handedness: 'Right', confidence: .95 }] : [], gesture, confidence: gesture ? .93 : 0, fps: 20, latency_ms: 10, timestamp: Date.now(), action: action ? { name: action } : null, executed: Boolean(action && state.enabled && !state.test_mode && !state.paused) }));
  };
  const sync = () => socket.send(JSON.stringify({ type: 'state', ...state }));
  await routeWorkerSocket(page, ws => {
    socket = ws;
    ws.onMessage(raw => {
      if (typeof raw !== 'string') { frame(); return; }
      const message = JSON.parse(raw); commands.push(message);
      if (message.type === 'auth') ws.send(JSON.stringify({ type: 'ready', ...state, reading_gestures_revision: 4, capabilities: { system, volume: false, presentation_telemetry: telemetry, end_presentation: telemetry } }));
      else if (message.type === 'presentation_status' && !omitTelemetry) ws.send(JSON.stringify({ type: 'presentation_status', ...presentation }));
      else if (message.type === 'configure') { settings = { ...settings, ...message.settings }; sync(); }
      else if (message.type === 'mode') { state.mode = message.mode; sync(); }
      else if (message.type === 'control') { Object.assign(state, { enabled: message.enabled, test_mode: message.test_mode, paused: false }); sync(); }
      else if (message.type === 'stop') { state.enabled = false; sync(); }
      else if (message.type === 'action') ws.send(JSON.stringify({ type: 'action', action: { name: message.action }, executed: state.enabled && !state.test_mode && !state.paused }));
    });
  });
  await page.addInitScript(() => {
    const native = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    window.presentationCameraRequests = 0;
    navigator.mediaDevices.getUserMedia = options => { window.presentationCameraRequests++; return native(options); };
  });
  return { commands, state, settings: () => settings, telemetry: value => { presentation = value; }, omitTelemetry: value => { omitTelemetry = value; }, freeze: value => { freeze = value; }, gesture: (pose, action) => { gesture = pose; frame(action); } };
}

async function open(page) {
  await page.goto('/#workspace');
  await page.getByRole('button', { name: 'Presentation Mode', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Presentation Mode', exact: true })).toBeVisible();
}

async function enable(page) {
  await open(page);
  await page.locator('.presentation-page').getByRole('button', { name: 'Connect companion', exact: true }).click();
  await page.getByLabel('Session token').fill('presentation-page-test-token');
  await page.getByRole('dialog').getByRole('button', { name: 'Connect companion', exact: true }).click();
  await page.getByRole('button', { name: 'Start camera', exact: true }).click();
  await expect(page.getByText('Gesture engine running', { exact: true })).toBeVisible();
  await page.getByRole('switch', { name: 'Enable presentation gestures' }).click();
}

test('presentation controls send existing actions once, respect focus, stop and gesture-test mode', async ({ page }) => {
  test.setTimeout(60000);
  const rig = await companion(page);
  await enable(page);
  const sent = () => rig.commands.filter(command => command.type === 'action').map(command => command.action);
  // While AirControl remains focused, no global F5/arrows should be sent to it.
  await page.bringToFront();
  await page.getByRole('button', { name: 'Start presentation', exact: true }).click();
  await expect(page.getByText(/No key sent\. Try again/)).toBeVisible({ timeout: 6000 });
  expect(sent()).toEqual([]);
  // Headless Chrome keeps hasFocus() true even after bringToFront on another
  // page. Substitute only this OS-focus boundary after checking the native guard.
  await page.evaluate(() => {
    window.presentationFocused = true;
    document.hasFocus = () => window.presentationFocused;
  });
  for (const [name, action] of [['Start presentation', 'start_presentation'], ['Next slide', 'next_slide'], ['Previous slide', 'previous_slide'], ['Pause / resume', 'pause_presentation']]) {
    await page.evaluate(() => { window.presentationFocused = true; });
    await page.getByRole('button', { name, exact: true }).click();
    await expect(page.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible();
    await page.evaluate(() => { window.presentationFocused = false; });
    await expect.poll(() => sent().at(-1), { timeout: 6000 }).toBe(action);
  }
  expect(sent()).toEqual(['start_presentation', 'next_slide', 'previous_slide', 'pause_presentation']);
  await page.evaluate(() => { window.presentationFocused = true; });
  await expect(page.getByRole('region', { name: 'Last presentation command' })).toContainText('Key sent');
  await page.keyboard.press('ArrowRight');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.getByRole('button', { name: 'Next slide', exact: true }).click();
  await page.getByRole('button', { name: 'Stop controls', exact: true }).click();
  await expect.poll(() => rig.state.enabled).toBe(false);
  await page.evaluate(() => { window.presentationFocused = false; });
  await page.waitForTimeout(3200);
  expect(sent()).toHaveLength(4);
  await page.evaluate(() => { window.presentationFocused = true; });
  await page.getByRole('button', { name: 'Test gestures', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Next slide', exact: true })).toBeDisabled();
  rig.gesture('swipe_right', 'next_slide');
  await expect(page.locator('.presentation-gesture-readout>strong')).toHaveText('Swipe right');
  await expect(page.getByRole('region', { name: 'Last presentation command' })).toContainText('Not executed');
  await page.getByRole('switch', { name: 'Enable presentation gestures' }).click();
  await expect.poll(() => rig.state.enabled && !rig.state.test_mode).toBe(true);
  rig.gesture('swipe_left', 'previous_slide');
  await expect(page.getByRole('region', { name: 'Last presentation command' })).toContainText('Key sent');
  await expect(page.getByText('93% confidence', { exact: true })).toBeVisible();
  await page.getByRole('slider', { name: 'Gesture sensitivity' }).fill('1.4');
  await expect.poll(() => rig.settings().sensitivity).toBe(1.4);
  await expect(page.locator('.presentation-page .camera-stage video')).toHaveJSProperty('videoWidth', 640);
  await expect(page.getByRole('button', { name: 'Float camera over apps', exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.presentationCameraRequests)).toBe(1);
  rig.freeze(true);
  await expect(page.getByText('Gesture engine waiting', { exact: true })).toBeVisible({ timeout: 6000 });
  await expect(page.locator('.presentation-gesture-readout>strong')).toHaveText('Waiting for a gesture');
  await expect.poll(() => page.locator('.presentation-page canvas[aria-label="Detected hand landmarks"]').evaluate(canvas => canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data.some(channel => channel !== 0))).toBe(false);
  await expect(page.getByRole('button', { name: 'Next slide', exact: true })).toBeDisabled();
});

test('presentation window sharing handles cancellation, fullscreen and cleanup independently of the webcam', async ({ page }) => {
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await companion(page);
  // Only the share-picker boundary is substituted. The video element consumes
  // an actual MediaStream and exercises browser playback and track lifecycle.
  await page.addInitScript(() => {
    window.previewTracks = [];
    window.denyPreview = true;
    navigator.mediaDevices.getDisplayMedia = async options => {
      window.previewOptions = options;
      if (window.denyPreview) throw new DOMException('Cancelled', 'NotAllowedError');
      const canvas = document.createElement('canvas'); canvas.width = 1280; canvas.height = 720;
      const context = canvas.getContext('2d');
      const stream = canvas.captureStream(10);
      const tick = setInterval(() => { context.fillStyle = '#f3f4f5'; context.fillRect(0, 0, 1280, 720); context.fillStyle = '#252830'; context.font = '40px sans-serif'; context.fillText('Browser test capture', 80, 130); }, 100);
      const track = stream.getVideoTracks()[0];
      const stop = track.stop.bind(track);
      track.stop = () => { clearInterval(tick); stop(); };
      window.previewTracks.push(track);
      return stream;
    };
  });
  await enable(page);
  await page.getByRole('button', { name: 'Share presentation', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Preview sharing was cancelled or denied' })).toBeVisible();
  await page.evaluate(() => { window.denyPreview = false; });
  await page.getByRole('button', { name: 'Share presentation', exact: true }).click();
  await expect(page.getByLabel('Live presentation window')).toHaveJSProperty('videoWidth', 1280);
  expect(await page.evaluate(() => window.previewOptions.audio)).toBe(false);
  await expect(page.getByLabel('Slide numbers unavailable')).toHaveText('— / —');
  await page.getByRole('button', { name: 'Fullscreen presentation preview', exact: true }).click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement?.className)).toBe('presentation-preview');
  await page.getByRole('button', { name: 'Exit presentation preview fullscreen', exact: true }).click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBe(null);
  await page.getByRole('button', { name: 'Stop sharing presentation', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.previewTracks[0].readyState)).toBe('ended');
  await expect(page.getByText('Gesture engine running', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Share presentation', exact: true }).click();
  await expect(page.getByText('Live preview', { exact: true })).toBeVisible();
  await page.evaluate(() => { const track = window.previewTracks.at(-1); track.stop(); track.dispatchEvent(new Event('ended')); });
  await expect(page.getByText('Not shared', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Share presentation', exact: true }).click();
  await expect(page.getByText('Live preview', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Dashboard', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.previewTracks.every(track => track.readyState === 'ended'))).toBe(true);
  expect(await page.evaluate(() => window.presentationCameraRequests)).toBe(1);
  expect(errors).toEqual([]);
});

test('presentation layout is responsive and never invents slide or connection state', async ({ page }) => {
  await open(page);
  await expect(page.getByRole('button', { name: 'Start presentation', exact: true })).toBeDisabled();
  await expect(page.getByText('Desktop disconnected', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Slide numbers unavailable')).toHaveText('— / —');
  await expect(page.getByLabel('Live presentation window')).toBeHidden();
  await expect.poll(() => page.locator('.presentation-page').evaluate(el => getComputedStyle(el.parentElement).opacity)).toBe('1');
  // The existing application shell has a 360px minimum width.
  for (const width of [1440, 1280, 1024, 768, 390, 360]) {
    await page.setViewportSize({ width, height: 1000 });
    if (width < 960) await expect.poll(() => page.locator('.sidebar').evaluate(el => el.getBoundingClientRect().right)).toBeLessThanOrEqual(0);
    const overflow = await page.evaluate(() => [...document.querySelectorAll('.presentation-page *')].map(el => ({ tag: el.tagName, cls: el.className, right: el.getBoundingClientRect().right })).filter(el => el.right > innerWidth + 1).slice(0, 12));
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width}px overflow: ${JSON.stringify(overflow)}`).toBe(true);
    const bounds = await page.locator('.presentation-preview').boundingBox();
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(width + 1);
    if ([1440, 390].includes(width)) await page.screenshot({ path: `artifacts/presentation/width-${width}.png`, fullPage: true });
  }
});

test('verified slide telemetry updates and expires; PowerPoint End works while AirControl has focus', async ({ page }) => {
  const rig = await companion(page, true, true);
  await enable(page);
  await expect(page.getByLabel('Presentation slide position')).toHaveText('2 / 4');
  await expect(page.locator('.presentation-metadata-note')).toContainText('Deck position 50%');
  rig.telemetry({ provider: 'powerpoint', state: 'presenting', name: 'Transport test.pptx', current_slide: 4, total_slides: 4, progress: 100, can_end: true, reason: 'Deck position' });
  await expect(page.getByLabel('Presentation slide position')).toHaveText('4 / 4');
  await page.getByRole('button', { name: 'End presentation', exact: true }).click();
  await expect.poll(() => rig.commands.find(c => c.type === 'action' && c.action === 'end_presentation'), { timeout: 6000 }).toMatchObject({ value: 1 });
  await expect(page.getByRole('region', { name: 'Last presentation command' })).toContainText('Command executed');
  rig.telemetry({ provider: 'powerpoint', state: 'editing', name: 'Transport test.pptx', current_slide: null, total_slides: 4, progress: null, can_end: false, reason: 'Show ended' });
  await expect(page.getByLabel('Presentation slide position')).toHaveText('— / 4');
  await expect(page.locator('.presentation-metadata-note')).not.toContainText('100%');
  rig.omitTelemetry(true);
  await expect(page.getByLabel('Slide numbers unavailable')).toHaveText('— / —', { timeout: 6000 });
  await expect(page.getByRole('button', { name: 'Next slide', exact: true })).toBeEnabled();
  rig.omitTelemetry(false);
  rig.telemetry({ provider: 'browser', state: 'unsupported', name: 'Browser deck', current_slide: null, total_slides: null, progress: null, can_end: true, reason: 'Browser slide counts are not exposed.' });
  await expect(page.locator('.presentation-metadata-note')).toContainText('Browser slide counts are not exposed.');
  await expect(page.getByLabel('Slide numbers unavailable')).toHaveText('— / —');
});
