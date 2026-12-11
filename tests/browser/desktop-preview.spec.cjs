const { test, expect, chromium } = require('@playwright/test');
const net = require('node:net');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { routeWorkerSocket } = require('./worker-socket-fixture.cjs');
const { nativeCameraOptions } = require('./native-camera-fixture.cjs');

test('desktop preview follows page navigation, hidden tabs, minimize and stop', async () => {
  test.setTimeout(45000);
  // Playwright normally pins pages visible using focus emulation. Connect to
  // an isolated real Chrome without those overrides to test actual tab hiding.
  const listener = net.createServer();
  await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve));
  const port = listener.address().port;
  await new Promise(resolve => listener.close(resolve));
  const profile = fs.mkdtempSync(path.resolve(__dirname, '../../artifacts/visibility-profile-'));
  // A covered Windows test window can report focused=true but hidden=true and
  // suspend requestAnimationFrame, preventing Playwright's stability checks.
  // Ignore covered-window occlusion only. Real tab hiding and native minimize
  // are still exercised and asserted below, with no focus emulation enabled.
  const owner = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe',
    [...nativeCameraOptions.args, `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
      '--no-first-run', '--no-default-browser-check', '--no-startup-window', '--disable-features=CalculateNativeWinOcclusion'], { windowsHide: false, stdio: 'ignore' });
  let browser;
  try {
  await expect.poll(async () => {
    try { return (await fetch(`http://127.0.0.1:${port}/json/version`)).ok; } catch { return false; }
  }, { timeout: 15000 }).toBe(true);
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { noDefaults: true });
  const context = browser.contexts()[0];
  await context.grantPermissions(['camera'], { origin: 'http://127.0.0.1:5173' });
  const page = await context.newPage();
  await page.setViewportSize({ width: 1440, height: 1000 });
  page.setDefaultTimeout(5000);
  const state = { enabled: false, test_mode: true, paused: false, mode: 'mouse' };
  const previews = [];
  let frames = 0;
  await routeWorkerSocket(page, ws => ws.onMessage(raw => {
    if (typeof raw !== 'string') {
      frames++;
      ws.send(JSON.stringify({ type: 'frame', ...state, hands: [], action: null, executed: false, confidence: 0, fps: 15, latency_ms: 8, error: null }));
      return;
    }
    const command = JSON.parse(raw);
    if (command.type === 'auth') ws.send(JSON.stringify({ type: 'ready', ...state, reading_gestures_revision: 4, capabilities: { desktop_preview: true } }));
    else if (command.type === 'preview') {
      previews.push(command.visible);
      ws.send(JSON.stringify({ type: 'preview_status', visible: command.visible }));
    } else {
      if (command.type === 'control') Object.assign(state, { enabled: command.enabled, test_mode: command.test_mode });
      if (command.type === 'mode') state.mode = command.mode;
      if (command.type === 'stop') state.enabled = false;
      ws.send(JSON.stringify({ type: 'state', ...state }));
    }
  }));
  await page.goto('http://127.0.0.1:5173/#workspace');
  await page.bringToFront();
  await expect.poll(() => page.evaluate(() => document.hidden)).toBe(false);
  await page.getByRole('button', { name: 'Connect companion', exact: true }).click();
  await page.getByLabel('Session token').fill('desktop-preview-test');
  await page.getByRole('dialog').getByRole('button', { name: 'Connect companion', exact: true }).click();
  await expect(page.getByText('System connected', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Start camera', exact: true }).click();
  await expect.poll(() => frames).toBeGreaterThan(3);
  await page.getByRole('button', { name: 'Test gestures', exact: true }).click();
  await expect.poll(() => state.enabled).toBe(true);
  await page.getByRole('button', { name: 'Activity History', exact: true }).click();
  await expect.poll(() => previews.at(-1)).toBe(true);
  await page.getByRole('button', { name: 'Dashboard', exact: true }).click();
  await expect.poll(() => previews.at(-1)).toBe(false);

  const otherPromise = context.waitForEvent('page');
  await page.evaluate(() => window.open('about:blank', '_blank'));
  const other = await otherPromise;
  await other.bringToFront();
  await expect.poll(() => page.evaluate(() => document.hidden)).toBe(true);
  await expect.poll(() => previews.at(-1)).toBe(true);
  const hiddenFrames = frames;
  await expect.poll(() => frames).toBeGreaterThan(hiddenFrames + 5);
  await page.bringToFront();
  await expect.poll(() => previews.at(-1)).toBe(false);
  await other.close();

  const cdp = await context.newCDPSession(page);
  const { windowId } = await cdp.send('Browser.getWindowForTarget');
  try {
    await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'minimized' } });
    await expect.poll(() => page.evaluate(() => document.hidden)).toBe(true);
    await expect.poll(() => previews.at(-1)).toBe(true);
  } finally {
    await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } });
    await page.bringToFront();
  }
  await expect.poll(() => previews.at(-1)).toBe(false);
  await page.getByRole('button', { name: 'Float camera over apps', exact: true }).click();
  await expect.poll(() => previews.at(-1)).toBe(true);
  await page.getByRole('button', { name: /^Stop test/ }).click();
  await expect.poll(() => previews.at(-1)).toBe(false);
  expect(await page.evaluate(() => document.pictureInPictureElement)).toBe(null);
  } finally {
    if (browser) {
      const session = await browser.newBrowserCDPSession().catch(() => null);
      await session?.send('Browser.close').catch(() => {});
      await browser.close();
    }
    owner.kill();
  }
});
