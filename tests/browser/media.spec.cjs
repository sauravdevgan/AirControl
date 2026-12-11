const { test, expect } = require('@playwright/test');
const { routeWorkerSocket } = require('./worker-socket-fixture.cjs');
const { nativeCameraOptions } = require('./native-camera-fixture.cjs');
const fs = require('node:fs');
fs.mkdirSync('artifacts/media', { recursive: true });
test.use({ launchOptions: nativeCameraOptions, permissions: ['camera'] });

async function companion(page, { audioControl = true, system = true, volume = true } = {}) {
  const commands = [];
  const state = { mode: 'mouse', enabled: false, test_mode: true, paused: false };
  let socket, frozen = false, silentAudio = false, gesture = null;
  let audio = { volume: 38, muted: false, device: 'Test audio output', error: null };
  const points = Array.from({ length: 21 }, (_, i) => ({ x: .25 + i % 5 * .08, y: .25 + Math.floor(i / 5) * .08, z: 0 }));
  const frame = (action = null) => {
    if (frozen) return;
    socket.send(JSON.stringify({ type: 'frame', ...state, hands: gesture ? [{ landmarks: points, handedness: 'Right', confidence: .96 }] : [], gesture, confidence: gesture ? .94 : 0, action: action ? { name: action } : null, executed: Boolean(action && state.enabled && !state.test_mode && !state.paused), fps: 20, latency_ms: 8, timestamp: Date.now() }));
  };
  const sync = () => socket.send(JSON.stringify({ type: 'state', ...state }));
  await routeWorkerSocket(page, ws => {
    socket = ws;
    ws.onMessage(raw => {
      if (typeof raw !== 'string') { frame(); return; }
      const command = JSON.parse(raw); commands.push(command);
      if (command.type === 'auth') ws.send(JSON.stringify({ type: 'ready', ...state, reading_gestures_revision: 4, capabilities: { system, volume, audio_control: audioControl } }));
      else if (command.type === 'audio_status') { if (!silentAudio) ws.send(JSON.stringify({ type: 'audio_status', ...audio })); }
      else if (command.type === 'mode') { state.mode = command.mode; sync(); }
      else if (command.type === 'control') { Object.assign(state, { enabled: command.enabled, test_mode: command.test_mode, paused: false }); sync(); }
      else if (command.type === 'stop') { state.enabled = false; sync(); }
      else if (command.type === 'action') {
        const executed = state.enabled && !state.test_mode && !state.paused;
        if (executed && command.action === 'set_volume') audio.volume = command.value;
        if (executed && command.action === 'set_mute') audio.muted = Boolean(command.value);
        ws.send(JSON.stringify({ type: 'action', action: { name: command.action, value: command.value }, executed }));
      } else sync();
    });
  });
  return { commands, state, freeze: value => { frozen = value; if (!value) frame(); }, silentAudio: value => silentAudio = value, audio: value => audio = value, gesture: (pose, action) => { gesture = pose; frame(action); }, sync };
}
async function open(page) {
  await page.goto('/#workspace');
  await page.getByRole('button', { name: 'Media Controls', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Media Controls', exact: true })).toBeVisible();
}
async function enable(page) {
  await open(page);
  await page.locator('.media-page').getByRole('button', { name: 'Connect companion', exact: true }).click();
  await page.getByLabel('Session token').fill('media-test-token');
  await page.getByRole('dialog').getByRole('button', { name: 'Connect companion', exact: true }).click();
  await page.getByRole('button', { name: 'Start camera', exact: true }).click();
  await expect(page.getByText('Gesture engine running', { exact: true })).toBeVisible();
  await page.getByRole('switch', { name: 'Enable media controls' }).click();
}

test('media playback, absolute volume and mute send commands and display acknowledged state', async ({ page }) => {
  const rig = await companion(page);
  await enable(page);
  for (const [name, action] of [['Previous track', 'media_previous'], ['Play or pause media', 'media_play_pause'], ['Next track', 'media_next']]) {
    await page.getByRole('button', { name, exact: true }).click();
    await expect.poll(() => rig.commands.filter(c => c.type === 'action').at(-1)?.action).toBe(action);
  }
  const slider = page.getByRole('slider', { name: 'System volume', exact: true });
  await expect(slider).toBeEnabled();
  await slider.fill('64');
  await expect.poll(() => rig.commands.filter(c => c.action === 'set_volume').at(-1)?.value).toBe(64);
  await expect(page.locator('.media-audio-heading output')).toHaveText('64%');
  await page.getByRole('button', { name: 'Mute system audio', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Unmute system audio', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.media-audio-heading output')).toHaveText('64% · Muted');
  await page.getByRole('button', { name: 'Unmute system audio', exact: true }).click();
  await expect(page.locator('.media-audio-heading output')).toHaveText('64%');
  await expect(page.locator('.media-command')).toContainText('Sent to Windows');
  expect(rig.commands.filter(c => c.action === 'set_volume')).toHaveLength(1);
  expect(rig.commands.filter(c => c.action === 'set_mute').map(c => c.value)).toEqual([1, 0]);
  await expect(page.getByRole('region', { name: 'Now playing' })).toContainText('Track details unavailable');
  await expect(page.getByRole('region', { name: 'Now playing' }).locator('img')).toHaveCount(0);
  await page.getByRole('button', { name: 'Stop camera', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Next track', exact: true })).toBeDisabled();
});

test('media gestures show current mappings and stop safely for test, paused and stale frames', async ({ page }) => {
  const rig = await companion(page);
  await page.addInitScript(() => { localStorage.setItem('aircontrol.settings', JSON.stringify({ mappings: { open_palm: 'media_next', fist_up: 'media_next' } })); });
  await enable(page);
  await expect(page.locator('.media-reference li').filter({ hasText: 'Hold open and still' })).toContainText('Next track');
  await expect(page.locator('.media-reference li').filter({ hasText: 'Fist upward' })).toContainText('Volume up');
  rig.gesture('open_palm', 'media_next');
  await expect(page.getByRole('region', { name: 'Current media gesture' })).toContainText('Open palm');
  await expect(page.getByRole('region', { name: 'Current media gesture' })).toContainText('94% confidence');
  await expect(page.locator('.media-command')).toContainText('Next track');
  await page.getByRole('button', { name: 'Test gestures', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Next track', exact: true })).toBeDisabled();
  await page.getByRole('switch', { name: 'Enable media controls' }).click();
  rig.state.paused = true; rig.sync();
  await expect(page.getByRole('button', { name: 'Next track', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Resume gestures', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Next track', exact: true })).toBeEnabled();
  rig.freeze(true);
  await expect(page.getByRole('button', { name: 'Next track', exact: true })).toBeDisabled({ timeout: 5000 });
  await expect(page.getByRole('region', { name: 'Current media gesture' })).not.toContainText('94%');
  rig.freeze(false);
  await expect(page.getByRole('button', { name: 'Next track', exact: true })).toBeEnabled();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('switch', { name: 'Enable media controls' })).toHaveAttribute('aria-checked', 'false');
  expect(rig.commands.filter(c => c.type === 'action')).toEqual([]);
  const existingStream = await page.locator('.media-page video[aria-label="Live webcam preview"]').evaluate(video => video.srcObject.id);
  await page.getByRole('button', { name: 'Air Mouse', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Air Mouse', exact: true })).toBeVisible();
  expect(await page.locator('main video[aria-label="Live webcam preview"]').evaluate(video => video.srcObject.id)).toBe(existingStream);
});

test('missing and stale audio state never invent volume or disable working playback', async ({ page }) => {
  const rig = await companion(page);
  await enable(page);
  rig.audio({ volume: null, muted: null, device: null, error: 'Windows audio output is unavailable.' });
  await expect(page.locator('.media-audio')).toContainText('Windows audio output is unavailable.');
  await expect(page.getByRole('slider', { name: 'System volume', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Mute system audio', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Next track', exact: true })).toBeEnabled();
  rig.audio({ volume: 29, muted: true, device: 'New output', error: null });
  await expect(page.locator('.media-audio-heading output')).toHaveText('29% · Muted');
  rig.silentAudio(true);
  await expect(page.locator('.media-audio-heading output')).toHaveText('Unavailable', { timeout: 6000 });
  await expect(page.getByRole('slider', { name: 'System volume', exact: true })).toBeDisabled();
});

test('older companions retain relative volume controls and do not receive new telemetry', async ({ page }) => {
  const rig = await companion(page, { audioControl: false });
  await enable(page);
  await expect(page.locator('.media-audio')).toContainText('Restart the updated companion');
  await expect(page.getByRole('slider', { name: 'System volume', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Lower volume', exact: true }).click();
  await page.getByRole('button', { name: 'Raise volume', exact: true }).click();
  expect(rig.commands.filter(c => c.type === 'action').map(c => c.action)).toEqual(['volume_down', 'volume_up']);
  expect(rig.commands.filter(c => c.type === 'audio_status')).toEqual([]);
});

test('media layout is light, responsive and honest while disconnected', async ({ page }) => {
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await open(page);
  await expect(page.getByText('Companion disconnected', { exact: true })).toBeVisible();
  await expect(page.getByText('Gesture engine stopped', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Play or pause media', exact: true })).toBeDisabled();
  for (const width of [1440, 1280, 1024, 768, 390, 360]) {
    await page.setViewportSize({ width, height: 1000 });
    if (width < 960) await expect.poll(() => page.locator('.sidebar').evaluate(el => el.getBoundingClientRect().right)).toBeLessThanOrEqual(0);
    const overflow = await page.locator('.media-page').evaluate(el => [...el.querySelectorAll('*')].map(node => ({ tag: node.tagName, cls: node.className, right: node.getBoundingClientRect().right })).filter(node => node.right > innerWidth + 1).slice(0, 12));
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width}px overflow: ${JSON.stringify(overflow)}`).toBe(true);
    expect(await page.locator('.media-player').evaluate(el => getComputedStyle(el).backgroundColor)).toBe('rgb(255, 255, 255)');
    if ([1440, 390].includes(width)) await page.screenshot({ path: `artifacts/media/width-${width}.png`, fullPage: true });
  }
  expect(errors).toEqual([]);
});
