const { test, expect } = require('@playwright/test');
const { routeWorkerSocket } = require('./worker-socket-fixture.cjs');
const { nativeCameraOptions } = require('./native-camera-fixture.cjs');
const fs = require('node:fs');
fs.mkdirSync('artifacts/settings', { recursive: true });
test.use({ launchOptions: nativeCameraOptions, permissions: ['camera'] });

async function open(page) {
  await page.goto('/#workspace');
  await page.getByRole('button', { name: 'Gesture Settings', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
}
async function companion(page) {
  let socket, settings = {}, acknowledge = true, reject = false;
  const state = { mode: 'mouse', enabled: false, test_mode: true, paused: false };
  const commands = [];
  const sync = () => socket.send(JSON.stringify({ type: 'state', ...state, ...(acknowledge ? { settings } : {}) }));
  await routeWorkerSocket(page, ws => {
    socket = ws;
    ws.onMessage(raw => {
      if (typeof raw !== 'string') { ws.send(JSON.stringify({ type: 'frame', ...state, hands: [], gesture: null, action: null, executed: false, confidence: 0, fps: 15, latency_ms: 8, timestamp: Date.now() })); return; }
      const command = JSON.parse(raw); commands.push(command);
      if (command.type === 'auth') ws.send(JSON.stringify({ type: 'ready', ...state, reading_gestures_revision: 4, capabilities: { system: true, volume: true, desktop_preview: true } }));
      else if (command.type === 'configure') {
        if (reject) { ws.send(JSON.stringify({ type: 'error', message: 'Settings rejected by test companion' })); return; }
        settings = { ...settings, ...command.settings }; sync();
      } else if (command.type === 'mode') { state.mode = command.mode; sync(); }
      else if (command.type === 'control') { Object.assign(state, { enabled: command.enabled, test_mode: command.test_mode, paused: false }); sync(); }
      else if (command.type === 'stop') { state.enabled = false; sync(); }
      else sync();
    });
  });
  return { commands, settings: () => settings, acknowledge: value => acknowledge = value, reject: value => reject = value, error: message => socket.send(JSON.stringify({ type: 'error', message })) };
}
async function connect(page) {
  await page.locator('.preferences-page').getByRole('button', { name: 'Connect companion', exact: true }).click();
  await page.getByLabel('Session token').fill('private-settings-test-token');
  await page.getByRole('dialog').getByRole('button', { name: 'Connect companion', exact: true }).click();
  await expect(page.getByText('System connected', { exact: true })).toBeVisible();
}

test('settings changes, mappings and disabled gestures persist; reset restores actual defaults', async ({ page }) => {
  await open(page);
  await page.getByRole('slider', { name: 'Gesture cooldown', exact: true }).fill('900');
  await page.getByRole('slider', { name: 'Cursor smoothing', exact: true }).fill('0.7');
  await page.getByRole('combobox', { name: 'Action for Swipe left', exact: true }).selectOption('switch_window');
  await page.getByRole('switch', { name: 'Enable Three fingers', exact: true }).click();
  await page.getByRole('switch', { name: 'Enable Five-Finger Expansion Zoom In', exact: true }).click();
  await expect(page.locator('.preferences-save-status')).toContainText('Saved on this device');
  await expect(page.locator('.preferences-gesture-row').filter({ hasText: 'Swipe left' }).first()).toContainText('Switch window');
  await page.reload();
  await page.getByRole('button', { name: 'Gesture Settings', exact: true }).click();
  await expect(page.getByRole('slider', { name: 'Gesture cooldown', exact: true })).toHaveValue('900');
  await expect(page.getByRole('slider', { name: 'Cursor smoothing', exact: true })).toHaveValue('0.7');
  await expect(page.getByRole('combobox', { name: 'Action for Swipe left', exact: true })).toHaveValue('switch_window');
  for (const name of ['Three fingers', 'Five-Finger Expansion Zoom In']) await expect(page.getByRole('switch', { name: `Enable ${name}`, exact: true })).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByRole('combobox', { name: 'Action for Point', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Reset defaults', exact: true }).click();
  await expect(page.getByRole('slider', { name: 'Gesture cooldown', exact: true })).toHaveValue('650');
  const restored = await page.evaluate(async () => {
    const { sameSettings, defaultSettings } = await import('/src/types.ts');
    return sameSettings(JSON.parse(localStorage.getItem('aircontrol.settings')), defaultSettings);
  });
  expect(restored).toBe(true);
});

test('storage failures never claim saved and can be retried', async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    const native = Storage.prototype.setItem;
    window.blockSettingsSave = true;
    Storage.prototype.setItem = function(key, value) {
      if (key === 'aircontrol.settings' && window.blockSettingsSave) throw new DOMException('Quota exceeded', 'QuotaExceededError');
      return native.call(this, key, value);
    };
  });
  await page.getByRole('slider', { name: 'Gesture sensitivity', exact: true }).fill('1.4');
  await expect(page.locator('.preferences-save-status')).toContainText('Current settings are not saved');
  await expect(page.locator('.preferences-save-status')).not.toContainText('Saved on this device');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('aircontrol.settings')).sensitivity)).toBe(1);
  await page.evaluate(() => { window.blockSettingsSave = false; });
  await page.getByRole('button', { name: 'Save again', exact: true }).click();
  await expect(page.locator('.preferences-save-status')).toContainText('Saved on this device');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('aircontrol.settings')).sensitivity)).toBe(1.4);
  await page.reload();
  await page.getByRole('button', { name: 'Gesture Settings', exact: true }).click();
  await expect(page.getByRole('slider', { name: 'Gesture sensitivity', exact: true })).toHaveValue('1.4');
});

test('invalid stored settings recover valid fields without rewriting storage; validation rejects invalid updates', async ({ page }) => {
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  const original = JSON.stringify({ sensitivity: 'bad', cooldown_ms: -20, cursor_speed: 1.4, smoothing: null, enabled_gestures: ['pinch', 'unknown', 'pinch'], mappings: { pinch: 'left_click', open_palm: 'arbitrary_command' } });
  await page.addInitScript(value => { localStorage.setItem('aircontrol.settings', value); localStorage.setItem('aircontrol.settingsVersion', '2'); }, original);
  await open(page);
  await expect(page.getByRole('slider', { name: 'Gesture sensitivity', exact: true })).toHaveValue('1');
  await expect(page.getByRole('slider', { name: 'Cursor speed', exact: true })).toHaveValue('1.4');
  await expect(page.getByRole('slider', { name: 'Gesture cooldown', exact: true })).toHaveValue('650');
  await expect(page.locator('.preferences-save-status')).toContainText('not saved');
  expect(await page.evaluate(() => localStorage.getItem('aircontrol.settings'))).toBe(original);
  const result = await page.evaluate(async () => {
    const { validateSettings, defaultSettings } = await import('/src/types.ts');
    return {
      valid: validateSettings(defaultSettings),
      invalid: [null, [], { ...defaultSettings, sensitivity: NaN }, { ...defaultSettings, cooldown_ms: 2.5 }, { ...defaultSettings, cursor_speed: 3 }, { ...defaultSettings, reading_palm_pause: 'yes' }, { ...defaultSettings, enabled_gestures: ['pinch', 'pinch'] }, { ...defaultSettings, mappings: { pinch: 'set_mute' } }, { ...defaultSettings, constructor: 'bad' }].map(validateSettings),
    };
  });
  expect(result.valid).toBe(true); expect(result.invalid.every(value => value === false)).toBe(true);
  await page.getByRole('button', { name: 'Save again', exact: true }).click();
  await expect(page.locator('.preferences-save-status')).toContainText('Saved on this device');
  expect(errors).toEqual([]);
});

test('settings sync waits for existing companion acknowledgement and reports rejection or timeout', async ({ page }) => {
  const rig = await companion(page);
  await open(page); await connect(page);
  await expect(page.locator('.preferences-save-status')).toContainText('Companion confirmed');
  rig.acknowledge(false);
  await page.getByRole('slider', { name: 'Scroll speed', exact: true }).fill('6');
  await expect(page.locator('.preferences-save-status')).toContainText('Waiting for companion');
  await expect(page.locator('.preferences-save-status')).toContainText('Saved on this device');
  await expect(page.locator('.preferences-save-status')).toContainText('has not confirmed', { timeout: 6000 });
  rig.acknowledge(true);
  await page.getByRole('button', { name: 'Retry settings sync', exact: true }).click();
  await expect(page.locator('.preferences-save-status')).toContainText('Companion confirmed');
  expect(rig.settings().scroll_speed).toBe(6);
  rig.reject(true);
  await page.getByRole('slider', { name: 'Gesture cooldown', exact: true }).fill('1000');
  await expect(page.locator('.preferences-save-status')).toContainText('has not confirmed');
  await page.locator('#preferences-connection').getByRole('button', { name: 'Disconnect', exact: true }).click();
  await expect(page.locator('.preferences-save-status')).toContainText('Will sync when connected');
});

test('camera uses one shared stream, reports actual capture and supports calibration', async ({ page }) => {
  await companion(page);
  await page.addInitScript(() => {
    const native = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    window.settingsCameraRequests = 0;
    navigator.mediaDevices.getUserMedia = args => { window.settingsCameraRequests++; return native(args); };
  });
  await open(page); await connect(page);
  await page.getByRole('button', { name: 'Start camera', exact: true }).click();
  await expect(page.locator('.preferences-page video')).toHaveJSProperty('videoWidth', 640);
  await expect(page.locator('#preferences-camera')).toContainText('640 × 480');
  await expect(page.locator('#preferences-camera')).toContainText('Granted · camera in use');
  await page.getByRole('button', { name: 'Calibrate hand', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Make tracking fit your hand' })).toBeVisible();
  await page.getByRole('dialog', { name: 'Make tracking fit your hand' }).getByRole('button', { name: 'Close dialog' }).click();
  await page.getByRole('button', { name: 'Dashboard', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Gesture Settings', exact: true }).click();
  await expect(page.locator('.preferences-page video')).toHaveJSProperty('videoWidth', 640);
  expect(await page.evaluate(() => window.settingsCameraRequests)).toBe(1);
  await page.locator('.preferences-button-row').getByRole('button', { name: 'Stop camera', exact: true }).click();
  await expect(page.locator('#preferences-camera')).toContainText('Camera stopped');
});

test('camera denial and safe diagnostic copying handle failure without exposing secrets', async ({ page }) => {
  const rig = await companion(page);
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('Denied', 'NotAllowedError'); };
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async value => { if (window.copyDenied) throw new Error('Denied'); window.copiedDiagnostics = value; } } });
  });
  await open(page); await connect(page);
  await page.getByRole('button', { name: 'Start camera', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Camera permission was denied');
  rig.error('Private local path C:/Users/private-account/secret-file; private-settings-test-token');
  await page.getByRole('button', { name: 'Copy diagnostics', exact: true }).click();
  await expect(page.getByText('Diagnostics copied.', { exact: true })).toBeVisible();
  const text = await page.evaluate(() => window.copiedDiagnostics);
  expect(text).not.toContain('private-settings-test-token'); expect(text).not.toContain('private-account'); expect(text).not.toContain('secret-file'); expect(text).not.toContain('deviceId');
  expect(JSON.parse(text).has_error).toBe(true);
  await page.evaluate(() => { window.copyDenied = true; });
  await page.getByRole('button', { name: 'Copy diagnostics', exact: true }).click();
  await expect(page.locator('.preferences-copy-status')).toContainText('Could not copy');
  await expect(page.getByLabel('Safe diagnostic details')).toBeVisible();
});

test('settings is responsive, uses light tokens and exposes no fake theme or startup controls', async ({ page }) => {
  await open(page);
  await expect(page.locator('#preferences-general')).toContainText('Light');
  await expect(page.locator('#preferences-general')).toContainText('not supported');
  await expect(page.locator('#preferences-general').getByRole('switch')).toHaveCount(0);
  await page.getByLabel('Find a gesture').fill('expansion');
  await expect(page.locator('.preferences-gesture-row')).toHaveCount(1);
  await expect(page.getByRole('combobox', { name: 'Action for Five-Finger Expansion Zoom In' })).toBeDisabled();
  await page.getByLabel('Find a gesture').fill('no-such-gesture');
  await expect(page.getByText('No gestures match your search.', { exact: true })).toBeVisible();
  await page.getByLabel('Find a gesture').fill('');
  for (const width of [1440, 1280, 1024, 768, 390, 360]) {
    await page.setViewportSize({ width, height: 1000 });
    if (width < 960) await expect.poll(() => page.locator('.sidebar').evaluate(el => el.getBoundingClientRect().right)).toBeLessThanOrEqual(0);
    const overflow = await page.locator('.preferences-page').evaluate(el => [...el.querySelectorAll('*')].map(node => ({ tag: node.tagName, cls: node.className, right: node.getBoundingClientRect().right })).filter(node => node.right > innerWidth + 1).slice(0, 12));
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width}px overflow: ${JSON.stringify(overflow)}`).toBe(true);
    expect(await page.locator('.preferences-sheet').evaluate(el => getComputedStyle(el).backgroundColor)).toBe('rgb(255, 255, 255)');
    if ([1440, 390].includes(width)) { await page.evaluate(() => window.scrollTo(0, 0)); await page.screenshot({ path: `artifacts/settings/width-${width}.png`, fullPage: true }); }
  }
});
