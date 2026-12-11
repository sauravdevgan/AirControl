const { test, expect } = require('@playwright/test');
const { routeWorkerSocket } = require('./worker-socket-fixture.cjs');
const { nativeCameraOptions } = require('./native-camera-fixture.cjs');
const fs = require('node:fs');
fs.mkdirSync('artifacts/browser-controls', { recursive: true });
test.use({ launchOptions: nativeCameraOptions, permissions: ['camera'] });

async function companion(page, system = true) {
  const commands = [];
  const state = { mode: 'mouse', enabled: false, test_mode: true, paused: false };
  let socket, freeze = false, gesture = null, settings = {};
  const points = Array.from({ length: 21 }, (_, i) => ({ x: .25 + i % 5 * .08, y: .25 + Math.floor(i / 5) * .08, z: 0 }));
  const frame = (action = null) => {
    if (freeze) return;
    socket.send(JSON.stringify({ type: 'frame', ...state, hands: gesture ? [{ landmarks: points, handedness: 'Right', confidence: .96 }] : [], gesture, confidence: gesture ? .94 : 0, action: action ? { name: action } : null, executed: Boolean(action && state.enabled && !state.test_mode && !state.paused), fps: 20, latency_ms: 8, timestamp: Date.now() }));
  };
  const sync = () => socket.send(JSON.stringify({ type: 'state', ...state }));
  await routeWorkerSocket(page, ws => {
    socket = ws;
    ws.onMessage(raw => {
      if (typeof raw !== 'string') { frame(); return; }
      const command = JSON.parse(raw); commands.push(command);
      if (command.type === 'auth') ws.send(JSON.stringify({ type: 'ready', ...state, reading_gestures_revision: 4, capabilities: { system, volume: false } }));
      else if (command.type === 'mode') { state.mode = command.mode; sync(); }
      else if (command.type === 'configure') { settings = { ...settings, ...command.settings }; sync(); }
      else if (command.type === 'control') { Object.assign(state, { enabled: command.enabled, test_mode: command.test_mode, paused: false }); sync(); }
      else if (command.type === 'stop') { state.enabled = false; sync(); }
      else if (command.type === 'action') ws.send(JSON.stringify({ type: 'action', action: { name: command.action, value: command.value }, executed: state.enabled && !state.test_mode && !state.paused }));
      else sync();
    });
  });
  await page.addInitScript(() => {
    const native = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    window.browserCameraRequests = 0;
    navigator.mediaDevices.getUserMedia = options => { window.browserCameraRequests++; return native(options); };
  });
  return { commands, state, settings: () => settings, freeze: value => { freeze = value; if (!value) frame(); }, gesture: (pose, action) => { gesture = pose; frame(action); }, sync };
}
async function open(page) {
  await page.goto('/#workspace');
  await page.getByRole('button', { name: 'Browser', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Browser Controls', exact: true })).toBeVisible();
}
async function connectCamera(page) {
  await open(page);
  await page.locator('.browser-page').getByRole('button', { name: 'Connect companion', exact: true }).click();
  await page.getByLabel('Session token').fill('browser-controls-test-token');
  await page.getByRole('dialog').getByRole('button', { name: 'Connect companion', exact: true }).click();
  await page.getByRole('button', { name: 'Start camera', exact: true }).click();
  await expect(page.getByText('Gesture engine running', { exact: true })).toBeVisible();
}
async function enable(page) {
  await connectCamera(page);
  await page.getByRole('switch', { name: 'Enable browser controls' }).click();
  await expect(page.getByRole('button', { name: 'Go back', exact: true })).toBeEnabled();
}

test('browser quick actions use real protocol, wait for focus and respect cancellation', async ({ page }) => {
  test.setTimeout(60000);
  const rig = await companion(page);
  await enable(page);
  const sent = () => rig.commands.filter(c => c.type === 'action');
  await page.getByRole('button', { name: 'Go back', exact: true }).click();
  await expect(page.getByText(/No command sent\. Try again/)).toBeVisible({ timeout: 6000 });
  expect(sent()).toEqual([]);
  // Headless Chrome fixes document focus to the current page. Substitute this
  // OS boundary only after checking the native guard; live OS smoke is separate.
  await page.evaluate(() => { document.hasFocus = () => false; });
  await page.getByRole('slider', { name: 'Browser scroll speed' }).fill('5');
  await expect.poll(() => rig.settings().scroll_speed).toBe(5);
  for (const [title, name, value] of [['Go back', 'browser_back'], ['Go forward', 'browser_forward'], ['Scroll up', 'scroll', 5], ['Scroll down', 'scroll', -5], ['Zoom in', 'zoom_in'], ['Zoom out', 'zoom_out']]) {
    const count = sent().length;
    await page.getByRole('button', { name: title, exact: true }).click();
    await expect.poll(() => sent().length, { timeout: 6000 }).toBe(count + 1);
    expect(sent().at(-1)).toMatchObject({ action: name, ...(value !== undefined ? { value } : {}) });
  }
  await expect(page.getByRole('region', { name: 'Last browser command' })).toContainText('Executed');
  await page.getByRole('button', { name: 'Go back', exact: true }).click();
  await page.getByRole('button', { name: 'Cancel command', exact: true }).click();
  await expect(page.getByText('Command cancelled.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Go forward', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('switch', { name: 'Enable browser controls' })).toHaveAttribute('aria-checked', 'false');
  await page.waitForTimeout(3200);
  expect(sent()).toHaveLength(6);
});

test('browser gesture readout uses current mappings, test/pause gates and fresh tracking', async ({ page }) => {
  const rig = await companion(page);
  await page.addInitScript(() => localStorage.setItem('aircontrol.settings', JSON.stringify({ mappings: { swipe_left: 'zoom_out', scroll_up: 'browser_back' } })));
  await enable(page);
  await expect(page.locator('.browser-reference li').filter({ hasText: 'Open hand · swipe left' })).toContainText('Zoom out');
  await expect(page.locator('.browser-reference li').filter({ hasText: 'Index finger upward' })).toContainText('Scroll up');
  rig.gesture('swipe_left', 'zoom_out');
  await expect(page.getByRole('region', { name: 'Current browser gesture' })).toContainText('94% confidence');
  await page.getByRole('button', { name: 'Test gestures', exact: true }).click();
  await expect.poll(() => rig.state.test_mode).toBe(true);
  await expect(page.getByRole('button', { name: 'Go back', exact: true })).toBeDisabled();
  await page.getByRole('switch', { name: 'Enable browser controls' }).click();
  await expect.poll(() => !rig.state.test_mode).toBe(true);
  rig.state.paused = true; rig.sync();
  await expect(page.getByRole('button', { name: 'Go back', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Resume gestures', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Go back', exact: true })).toBeEnabled();
  rig.freeze(true);
  await expect(page.getByRole('button', { name: 'Go back', exact: true })).toBeDisabled({ timeout: 5000 });
  await expect(page.getByRole('region', { name: 'Current browser gesture' })).not.toContainText('94%');
  rig.freeze(false);
  await expect(page.getByRole('button', { name: 'Go back', exact: true })).toBeEnabled();
  await page.getByRole('slider', { name: 'Browser gesture sensitivity' }).fill('1.4');
  await expect.poll(() => rig.settings().sensitivity).toBe(1.4);
  const streamId = await page.locator('.browser-page video[aria-label="Live webcam preview"]').evaluate(video => video.srcObject.id);
  await page.getByRole('button', { name: 'Go back', exact: true }).click();
  await page.getByRole('button', { name: 'Media Controls', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Media Controls', exact: true })).toBeVisible();
  await expect.poll(() => page.locator('.media-page video[aria-label="Live webcam preview"]').evaluate(video => video.srcObject?.id)).toBe(streamId);
  await page.waitForTimeout(3200);
  expect(rig.commands.filter(c => c.type === 'action')).toEqual([]);
  expect(await page.evaluate(() => window.browserCameraRequests)).toBe(1);
});

test('browser window preview handles denial, real stream lifecycle and late picker cleanup', async ({ page }) => {
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await companion(page);
  // Only the OS share picker is substituted. Playback consumes a real stream.
  await page.addInitScript(() => {
    window.sharedBrowserTracks = [];
    window.denyBrowserPreview = true;
    navigator.mediaDevices.getDisplayMedia = async options => {
      window.browserShareOptions = options;
      if (window.denyBrowserPreview) throw new DOMException('Denied', 'NotAllowedError');
      const canvas = document.createElement('canvas'); canvas.width = 960; canvas.height = 600;
      const ctx = canvas.getContext('2d');
      const stream = canvas.captureStream(10);
      const tick = setInterval(() => { ctx.fillStyle = '#f7f7f5'; ctx.fillRect(0, 0, 960, 600); }, 100);
      const track = stream.getVideoTracks()[0];
      const stop = track.stop.bind(track);
      track.stop = () => { clearInterval(tick); stop(); };
      window.sharedBrowserTracks.push(track);
      if (window.delayBrowserPicker) await new Promise(resolve => window.resolveBrowserPicker = resolve);
      return stream;
    };
  });
  await enable(page);
  await page.getByRole('button', { name: 'Share browser window', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Window sharing was cancelled or denied' })).toBeVisible();
  await page.evaluate(() => { window.denyBrowserPreview = false; });
  await page.getByRole('button', { name: 'Share browser window', exact: true }).click();
  await expect(page.getByLabel('Shared browser window', { exact: true })).toHaveJSProperty('videoWidth', 960);
  await expect(page.locator('.browser-source')).toContainText('Shared source');
  await expect(page.locator('.browser-source')).toContainText('not detection of the active window');
  expect(await page.evaluate(() => window.browserShareOptions.audio)).toBe(false);
  await page.getByRole('button', { name: 'Stop sharing browser preview', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.sharedBrowserTracks[0].readyState)).toBe('ended');
  await expect(page.getByText('Gesture engine running', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Share browser window', exact: true }).click();
  await expect(page.getByText('Live window preview', { exact: true })).toBeVisible();
  await page.evaluate(() => { const track = window.sharedBrowserTracks.at(-1); track.stop(); track.dispatchEvent(new Event('ended')); });
  await expect(page.getByText('Preview not shared', { exact: true })).toBeVisible();
  await page.evaluate(() => { window.delayBrowserPicker = true; });
  await page.getByRole('button', { name: 'Share browser window', exact: true }).click();
  await expect.poll(() => page.evaluate(() => typeof window.resolveBrowserPicker)).toBe('function');
  await page.getByRole('button', { name: 'Dashboard', exact: true }).click();
  await expect(page.locator('.browser-page')).toHaveCount(0);
  await page.evaluate(() => window.resolveBrowserPicker());
  await expect.poll(() => page.evaluate(() => window.sharedBrowserTracks.every(track => track.readyState === 'ended'))).toBe(true);
  expect(await page.evaluate(() => window.browserCameraRequests)).toBe(1);
  expect(errors).toEqual([]);
});

test('browser layout is responsive and never invents window metadata or unsupported actions', async ({ page }) => {
  await open(page);
  await expect(page.getByText('Companion disconnected', { exact: true })).toBeVisible();
  await expect(page.getByText('Gesture engine stopped', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Go back', exact: true })).toBeDisabled();
  await expect(page.locator('.browser-source')).toContainText('Not provided by the companion');
  for (const name of ['New tab', 'Close tab', 'Switch tabs', 'Refresh page']) await expect(page.locator('.browser-page').getByRole('button', { name, exact: true })).toHaveCount(0);
  await expect(page.locator('.browser-unsupported')).toContainText('not supported');
  await page.getByText('More gestures and control shortcuts', { exact: true }).click();
  await expect(page.locator('.browser-reference')).toContainText('Changes the media track, not the browser tab.');
  for (const width of [1440, 1280, 1024, 768, 390, 360]) {
    await page.setViewportSize({ width, height: 1000 });
    if (width < 960) await expect.poll(() => page.locator('.sidebar').evaluate(el => el.getBoundingClientRect().right)).toBeLessThanOrEqual(0);
    const overflow = await page.locator('.browser-page').evaluate(el => [...el.querySelectorAll('*')].map(node => ({ tag: node.tagName, cls: node.className, right: node.getBoundingClientRect().right })).filter(node => node.right > innerWidth + 1).slice(0, 10));
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width}px overflow: ${JSON.stringify(overflow)}`).toBe(true);
    expect(await page.locator('.browser-preview').evaluate(el => getComputedStyle(el).backgroundColor)).toBe('rgb(255, 255, 255)');
    if ([1440, 390].includes(width)) {
      await page.locator('.browser-reference details').evaluate(details => details.open = false);
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: `artifacts/browser-controls/width-${width}.png`, fullPage: true });
      await page.locator('.browser-reference details').evaluate(details => details.open = true);
    }
  }
});

test('unsupported desktop input and window sharing have useful unavailable states', async ({ page }) => {
  await companion(page, false);
  await page.addInitScript(() => { navigator.mediaDevices.getDisplayMedia = undefined; });
  await connectCamera(page);
  await expect(page.getByRole('switch', { name: 'Enable browser controls' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Go back', exact: true })).toBeDisabled();
  await expect(page.locator('.browser-activation')).toContainText('Desktop input is unavailable');
  await expect(page.getByText('Window sharing is unavailable in this browser.', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Share browser window', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Test gestures', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Stop gesture test', exact: true })).toBeVisible();
});
