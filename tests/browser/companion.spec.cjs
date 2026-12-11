const { test, expect } = require('@playwright/test');
const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const { nativeCameraOptions } = require('./native-camera-fixture.cjs');

const root = path.resolve(__dirname, '../..');
const token = 'aircontrol-browser-test-token-not-for-production';
const port = Number(process.env.AIRCONTROL_TEST_PORT || 8001);
const endpoint = `http://127.0.0.1:${port}`;
let companion;
let startupLog = '';

// These flags provide Chromium's looping file camera. No physical
// webcam is selected and no WebSocket/inference response is mocked.
test.use({
  launchOptions: nativeCameraOptions,
  permissions: ['camera'],
});

async function diagnostics() {
  const response = await fetch(`${endpoint}/__test__/diagnostics`, { signal: AbortSignal.timeout(2000) });
  if (!response.ok) throw new Error(`Harness diagnostics returned ${response.status}`);
  return response.json();
}

test.beforeAll(async () => {
  test.setTimeout(45000);
  let occupied = false;
  try {
    await fetch(`${endpoint}/api/health`, { signal: AbortSignal.timeout(1000) });
    occupied = true;
  } catch { /* A fresh isolated companion is expected. */ }
  if (occupied) throw new Error(`Test port ${port} is in use. Choose another AIRCONTROL_TEST_PORT.`);
  const python = path.join(root, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
  if (!fs.existsSync(python)) throw new Error('Install .venv and requirements-dev.txt before running companion browser tests.');
  companion = spawn(python, ['tests/companion_harness.py'], {
    cwd: root,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, AIRCONTROL_TEST_PORT: String(port), AIRCONTROL_BROWSER_TEST: '1', PYTHONUNBUFFERED: '1', MPLCONFIGDIR: path.join(root, 'artifacts', 'matplotlib') },
  });
  companion.stdout.on('data', chunk => { startupLog += chunk.toString(); });
  companion.stderr.on('data', chunk => { startupLog += chunk.toString(); });
  companion.on('error', error => { startupLog += error.message; });
  const deadline = Date.now() + 35000;
  while (Date.now() < deadline) {
    if (companion.exitCode !== null) throw new Error(`Companion exited before startup: ${startupLog}`);
    try {
      const state = await diagnostics();
      if (state.harness === 'aircontrol-browser-test') return;
    } catch { /* Wait for uvicorn's loopback listener. */ }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error(`Companion startup timed out: ${startupLog}`);
});

test.afterAll(async () => {
  if (!companion || companion.exitCode !== null) return;
  companion.kill('SIGTERM');
  await Promise.race([
    new Promise(resolve => companion.once('exit', resolve)),
    new Promise(resolve => setTimeout(resolve, 5000)),
  ]);
  if (companion.exitCode === null) companion.kill('SIGKILL');
});

async function openPairing(page) {
  await page.getByRole('button', { name: 'Connect companion', exact: true }).click();
  return page.getByRole('dialog', { name: 'Connect your desktop companion' });
}

test.beforeEach(async ({ page }) => {
  await page.route('**/src/useAirControl.ts*', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: (await response.text()).replace('ws://127.0.0.1:8000/ws', `ws://127.0.0.1:${port}/ws`) });
  });
  await page.addInitScript(() => {
    window.__companionMessages = [];
    window.__captureDiagnostics = [];
    const NativeWorker = window.Worker;
    window.Worker = class extends NativeWorker {
      constructor(url, options) {
        super(url, options);
        if (String(url).includes('companion.worker')) this.addEventListener('message', event => {
          if (event.data.type === 'capture_error') window.__captureDiagnostics.push({ at: Date.now(), ...event.data });
          if (event.data.type === 'message') window.__companionMessages.push(JSON.parse(event.data.data));
        });
      }
    };
  });
});

test('real companion rejects an invalid session token without creating a session', async ({ page }) => {
  await page.goto('/#workspace');
  const dialog = await openPairing(page);
  await dialog.getByLabel('Session token', { exact: true }).fill('invalid-aircontrol-test-token');
  await dialog.getByRole('button', { name: 'Connect companion', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('Authentication failed');
  await expect(page.getByText('System offline', { exact: true })).toBeVisible();
  const state = await diagnostics();
  expect(state.connected).toBe(false);
  expect(state.native_frames).toBe(0);
  expect(state.execute_attempts).toBe(0);
});

test('Settings persists preferences and confirms values from the real Python companion', async ({ page }) => {
  await page.goto('/#workspace');
  const dialog = await openPairing(page);
  await dialog.getByLabel('Session token', { exact: true }).fill(token);
  await dialog.getByRole('button', { name: 'Connect companion', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await page.getByRole('button', { name: 'Gesture Settings', exact: true }).click();
  await expect(page.locator('.preferences-save-status')).toContainText('Companion confirmed');
  await page.getByRole('slider', { name: 'Cursor smoothing', exact: true }).fill('0.6');
  await page.getByRole('slider', { name: 'Gesture cooldown', exact: true }).fill('850');
  await page.getByLabel('Action for Swipe right', { exact: true }).selectOption('switch_window');
  await expect(page.locator('.preferences-save-status')).toContainText('Companion confirmed');
  await expect.poll(async () => (await diagnostics()).session?.settings.cooldown_ms).toBe(850);
  expect((await diagnostics()).session.settings.mappings.swipe_right).toBe('switch_window');
  expect((await diagnostics()).session.settings.smoothing).toBe(0.6);
  await page.locator('#preferences-connection').getByRole('button', { name: 'Disconnect', exact: true }).click();
  await expect.poll(async () => (await diagnostics()).connected).toBe(false);
  await page.reload();
  await page.getByRole('button', { name: 'Gesture Settings', exact: true }).click();
  await expect(page.getByRole('slider', { name: 'Gesture cooldown', exact: true })).toHaveValue('850');
  await expect(page.getByLabel('Action for Swipe right', { exact: true })).toHaveValue('switch_window');
  await expect(page.locator('.preferences-save-status')).toContainText('Saved on this device');
  await page.getByRole('button', { name: 'Reset defaults', exact: true }).click();
  await expect(page.getByRole('slider', { name: 'Gesture cooldown', exact: true })).toHaveValue('650');
});

test('synthetic webcam frames cross the real WebSocket and native MediaPipe pipeline safely', async ({ page }) => {
  test.setTimeout(60000);
  const browserErrors = [];
  page.on('pageerror', error => browserErrors.push(error.message));
  await page.goto('/#workspace');
  const dialog = await openPairing(page);
  await dialog.getByLabel('Session token', { exact: true }).fill(token);
  await dialog.getByRole('button', { name: 'Connect companion', exact: true }).click();
  await expect(page.getByText('System connected', { exact: true })).toBeVisible();
  await expect(dialog).not.toBeVisible();
  await expect(page.getByRole('switch', { name: 'Enable live gesture control' })).toHaveAttribute('aria-checked', 'false');

  await page.getByRole('button', { name: 'Start camera', exact: true }).click();
  await expect(page.getByText('Camera on', { exact: true })).toBeVisible();
  try {
    await expect.poll(async () => (await diagnostics()).native_frames, { timeout: 30000 }).toBeGreaterThan(3);
  } catch (error) {
    console.log('Capture diagnostics:', await page.evaluate(() => window.__captureDiagnostics));
    console.log('Native companion startup:', startupLog);
    throw error;
  }
  const frames = await page.evaluate(() => window.__companionMessages.filter(message => message.type === 'frame'));
  expect(frames.length).toBeGreaterThan(0);
  expect(frames.every(frame => frame.hands.length === 0 && frame.error === null && frame.executed === false)).toBe(true);
  expect(frames.some(frame => frame.latency_ms > 0)).toBe(true);
  await expect(page.getByText('No gesture yet', { exact: true })).toBeVisible();
  await expect(page.getByRole('main').getByText('Position your hand in the frame', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Test gestures', exact: true }).click();
  await expect(page.getByText('Test mode is on', { exact: true })).toBeVisible();
  await expect.poll(async () => (await diagnostics()).session?.enabled).toBe(true);
  expect((await diagnostics()).session.test_mode).toBe(true);
  await page.getByLabel('CONTROL MODE', { exact: true }).selectOption('media');
  await expect.poll(async () => (await diagnostics()).session?.mode).toBe('media');
  await page.getByRole('slider', { name: /Sensitivity/ }).fill('1.3');
  await expect.poll(async () => (await diagnostics()).session?.settings.sensitivity).toBe(1.3);
  await expect.poll(() => page.evaluate(() => window.__companionMessages.some(message => message.type === 'frame' && message.mode === 'media' && message.enabled && message.test_mode))).toBe(true);

  await page.keyboard.press('Escape');
  await expect.poll(async () => (await diagnostics()).session?.enabled).toBe(false);
  await page.getByRole('button', { name: 'Test gestures', exact: true }).click();
  await expect(page.getByText('Test mode is on', { exact: true })).toBeVisible();
  const releasesBeforeStop = (await diagnostics()).release_count;
  await page.getByRole('button', { name: 'Stop camera', exact: true }).click();
  await expect(page.getByText('Camera off', { exact: true })).toBeVisible();
  await expect.poll(async () => (await diagnostics()).session?.enabled).toBe(false);
  expect((await diagnostics()).release_count).toBeGreaterThan(releasesBeforeStop);

  await page.getByRole('button', { name: 'Disconnect', exact: true }).click();
  await expect(page.getByText('System offline', { exact: true })).toBeVisible();
  await expect.poll(async () => (await diagnostics()).connected).toBe(false);
  const finalState = await diagnostics();
  expect(finalState.execute_attempts).toBe(0);
  expect(finalState.last_hand_count).toBe(0);
  expect(browserErrors).toEqual([]);
});

test('all modes share one camera; sustained native inference reconnects and releases resources', async ({ page }) => {
  const seconds = Number(process.env.AIRCONTROL_SOAK_SECONDS || 180);
  test.setTimeout((seconds + 90) * 1000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    window.__auditStreams = [];
    navigator.mediaDevices.getUserMedia = async options => {
      const stream = await original(options); window.__auditStreams.push(stream); return stream;
    };
  });
  await page.goto('/#workspace');
  let dialog = await openPairing(page);
  await dialog.getByLabel('Session token', { exact: true }).fill(token);
  await dialog.getByRole('button', { name: 'Connect companion', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await page.getByRole('button', { name: 'Start camera', exact: true }).click();
  await expect.poll(async () => (await diagnostics()).native_frames).toBeGreaterThan(3);
  for (const name of ['Air Mouse', 'Presentation Mode', 'Media Controls', 'Browser', 'Gesture Settings', 'PDF Book Reader']) {
    await page.getByRole('button', { name, exact: true }).click();
    const before = (await diagnostics()).native_frames;
    await expect.poll(async () => (await diagnostics()).native_frames).toBeGreaterThan(before + 1);
    expect(await page.evaluate(() => window.__auditStreams.length)).toBe(1);
  }
  await page.getByRole('button', { name: 'Back to dashboard', exact: true }).click();
  await page.locator('.dashboard-page').getByRole('button', { name: 'Test gestures', exact: true }).click();
  await expect.poll(async () => (await diagnostics()).session?.enabled).toBe(true);
  const metrics = [], started = Date.now();
  const { execFileSync } = require('node:child_process');
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  while (Date.now() - started < seconds * 1000) {
    const before = (await diagnostics()).native_frames;
    await page.waitForTimeout(5000); // Measured continuous-use interval.
    const data = await diagnostics();
    expect(data.native_frames).toBeGreaterThan(before + 5);
    expect(data.session.enabled).toBe(true);
    expect(data.execute_attempts).toBe(0);
    const chrome = Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(item => [item.name, item.value]));
    let native = null;
    if (process.platform === 'win32') {
      native = JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-Command', `$auditProcess=Get-Process -Id ${data.pid}; @{cpu_seconds=$auditProcess.CPU; rss_bytes=$auditProcess.WorkingSet64; handles=$auditProcess.HandleCount; threads=$auditProcess.Threads.Count}|ConvertTo-Json -Compress`], { windowsHide: true, encoding: 'utf8' }));
    }
    metrics.push({ elapsed_seconds: (Date.now()-started)/1000, frames: data.native_frames, js_heap_bytes: chrome.JSHeapUsedSize, nodes: chrome.Nodes, native });
  }
  await cdp.send('HeapProfiler.collectGarbage');
  const collected = Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(item => [item.name, item.value]));
  await cdp.detach();
  await page.getByRole('button', { name: 'Disconnect', exact: true }).click();
  await expect(page.getByText('System offline', { exact: true })).toBeVisible();
  await expect.poll(async () => (await diagnostics()).connected).toBe(false);
  dialog = await openPairing(page);
  await dialog.getByLabel('Session token', { exact: true }).fill(token);
  await dialog.getByRole('button', { name: 'Connect companion', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  const before = (await diagnostics()).native_frames;
  await expect.poll(async () => (await diagnostics()).native_frames).toBeGreaterThan(before + 2);
  expect(await page.evaluate(() => window.__auditStreams.length)).toBe(1);
  expect((await diagnostics()).session.enabled).toBe(false);
  await page.locator('.dashboard-page').getByRole('button', { name: 'Stop camera', exact: true }).click();
  expect(await page.evaluate(() => window.__auditStreams.every(stream => stream.getTracks().every(track => track.readyState === 'ended')))).toBe(true);
  await page.getByRole('button', { name: 'Start camera', exact: true }).click();
  // Clicking starts an asynchronous getUserMedia request. Wait for the stream,
  // not just the click event, before checking restart ownership.
  await expect.poll(() => page.evaluate(() => window.__auditStreams.length)).toBe(2);
  expect(await page.evaluate(() => window.__auditStreams[1].getVideoTracks().some(track => track.readyState === 'live'))).toBe(true);
  await page.getByRole('button', { name: 'Stop camera', exact: true }).click();
  expect(errors).toEqual([]);
  fs.mkdirSync(path.join(root, 'artifacts/audit'), { recursive: true });
  fs.writeFileSync(path.join(root, 'artifacts/audit/soak.json'), JSON.stringify({ seconds, metrics, collected_js_heap_bytes: collected.JSHeapUsedSize, errors, shared_camera: true, reconnect: true, tracks_released: true }, null, 2));
});
