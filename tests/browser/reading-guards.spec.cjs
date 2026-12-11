const { routeWorkerSocket } = require('./worker-socket-fixture.cjs');
const { test, expect } = require('@playwright/test');
const { makePdf } = require('../pdf-fixture.cjs');

// Transport fixtures exercise old-companion responses without touching the
// real companion, webcam, or any desktop input device.
test.use({
  launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
  permissions: ['camera'],
});

test('expansion increments, zoom bounds and two-finger horizontal pan work in every reader view', async ({ page }) => {
  test.setTimeout(60000);
  // Tall viewport ensures even a single page has horizontal overflow at 250%.
  await page.setViewportSize({ width: 1000, height: 1200 });
  const rig = await companionFixture(page);
  await page.addInitScript(() => localStorage.setItem('aircontrol.settings', JSON.stringify({
    sensitivity: 1.3, enabled_gestures: ['pinch', 'swipe_left', 'swipe_right', 'two_finger_swipe_left', 'two_finger_swipe_right'],
  })));
  await page.goto('/#workspace');
  await page.getByRole('button', { name: 'Connect companion', exact: true }).click();
  await page.getByLabel('Session token').fill('reader-zoom-test-token');
  await page.getByRole('dialog').getByRole('button', { name: 'Connect companion', exact: true }).click();
  await expect(page.getByText('System connected', { exact: true })).toBeVisible();
  expect(rig.getSettings().enabled_gestures).toContain('five_finger_expansion');
  expect(rig.getSettings().enabled_gestures).not.toContain('closed_fist');
  expect(rig.getSettings().sensitivity).toBe(1.3);
  await page.getByRole('button', { name: 'Start camera', exact: true }).click();
  await expect(page.getByText('Camera on', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: /PDF Book Reader/ }).click();
  await page.locator('input[type=file]').setInputFiles({ name: 'zoom-pan.pdf', mimeType: 'application/pdf', buffer: makePdf() });
  await page.getByRole('button', { name: 'Enable gestures', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Gestures on', exact: true })).toBeVisible();
  await expect(page.locator('.reader-document-title strong')).toHaveText('zoom-pan');
  await expect.poll(() => page.locator('.reader-page-surface canvas').count()).toBeGreaterThan(0);
  const zoomLabel = page.locator('.reader-zoom-reset');
  const pageInput = page.getByRole('spinbutton', { name: 'Current page' });
  rig.action('zoom_in', .03);
  await expect(zoomLabel).toHaveText('103%');
  rig.action('zoom_in', .02);
  await expect(zoomLabel).toHaveText('105%');
  rig.action('zoom_in', -1);
  await expect(zoomLabel).toHaveText('105%');

  for (const [view, selector] of [['Book view', '.reader-book-viewport'], ['Single page', '.reader-book-viewport'], ['Scroll', '.reader-scroll-viewport']]) {
    await page.getByRole('button', { name: view, exact: true }).click();
    await expect(zoomLabel).toHaveText('100%');
    for (let zoom = 125; zoom <= 250; zoom += 25) {
      rig.action('zoom_in', .25);
      await expect(zoomLabel).toHaveText(`${zoom}%`);
    }
    rig.action('zoom_in', .2);
    await expect(zoomLabel).toHaveText('250%');
    const viewport = page.locator(selector);
    await expect.poll(() => viewport.evaluate(el => el.scrollWidth - el.clientWidth)).toBeGreaterThan(50);
    // Streaming small deltas must all reach the surface. Repeated native smooth
    // scrollBy calls restart interpolation and silently discard earlier targets.
    await page.waitForTimeout(250); // Let the existing settled-zoom render complete.
    await viewport.evaluate(el => el.scrollTo({ left: 0, top: 0, behavior: 'instant' }));
    for (let step = 0; step < 12; step++) {
      rig.action('scroll_horizontal', 20);
      await page.waitForTimeout(80); // Match the recognizer's continuous-action cadence.
    }
    await expect.poll(() => viewport.evaluate(el => el.scrollLeft)).toBeGreaterThanOrEqual(238);
    await viewport.evaluate(el => { el.scrollLeft = 0; });
    rig.action('scroll_horizontal', 180);
    await expect.poll(() => viewport.evaluate(el => el.scrollLeft)).toBeGreaterThan(40);
    await expect(pageInput).toHaveValue('1');
    rig.action('scroll_horizontal', -480);
    await expect.poll(() => viewport.evaluate(el => el.scrollLeft)).toBeLessThan(2);
    await expect(pageInput).toHaveValue('1');
  }
  for (let zoom = 225; zoom >= 50; zoom -= 25) {
    rig.action('zoom_out', .25);
    await expect(zoomLabel).toHaveText(`${zoom}%`);
  }
  rig.action('zoom_out');
  await expect(zoomLabel).toHaveText('50%');
  await expect(page.getByRole('button', { name: 'Gestures on', exact: true })).toBeVisible();
});

async function companionFixture(page) {
  // This suite tests reader state and transport, not camera drivers. A canvas
  // stream avoids intermittent fake-device disconnects in headless Chrome.
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 640; canvas.height = 480;
      const context = canvas.getContext('2d');
      const stream = canvas.captureStream(15);
      const timer = setInterval(() => {
        context.fillStyle = '#182032';
        context.fillRect(0, 0, canvas.width, canvas.height);
      }, 67);
      stream.getVideoTracks()[0].addEventListener('ended', () => clearInterval(timer));
      return stream;
    };
  });
  let socket;
  const commands = [];
  const state = { enabled: false, test_mode: true, paused: false, mode: 'mouse' };
  let settings = {};
  let nextAction = null;
  let timer;
  const sendState = () => socket.send(JSON.stringify({ type: 'state', ...state, settings }));
  const frame = (overrides = {}) => socket.send(JSON.stringify({
    type: 'frame', ...state, hands: [], gesture: 'two_fingers', confidence: 0.98,
    action: null, executed: false, fps: 15, latency_ms: 12, timestamp: Date.now(), error: null, ...overrides,
  }));
  await routeWorkerSocket(page, ws => {
    socket = ws;
    ws.onMessage(raw => {
      if (typeof raw !== 'string') {
        frame(nextAction ? { action: nextAction, executed: state.enabled && !state.paused, gesture: 'swipe_left' } : {});
        nextAction = null;
        return;
      }
      const message = JSON.parse(raw);
      commands.push(message);
      if (message.type === 'auth') ws.send(JSON.stringify({ type: 'ready', ...state, version: 1, reading_gestures_revision: 4, capabilities: { system: false, volume: false } }));
      else if (message.type === 'configure') { settings = { ...settings, ...message.settings }; sendState(); }
      else if (message.type === 'mode') {
        clearTimeout(timer);
        // Frames/configuration acknowledgements still report the old mode
        // before this ordered mode transition finishes.
        timer = setTimeout(() => { state.mode = message.mode; sendState(); }, 150);
      } else if (message.type === 'control') {
        Object.assign(state, { enabled: message.enabled, test_mode: message.test_mode, paused: false }); sendState();
      } else if (message.type === 'stop') { state.enabled = false; state.paused = false; sendState(); }
    });
    ws.onClose(() => clearTimeout(timer));
  });
  return {
    commands, state, getSettings: () => settings,
    next: () => { nextAction = { name: 'next_page' }; },
    action: (name, value) => { frame({ action: { name, value }, executed: true, gesture: 'pinch_hold' }); },
    unexpectedMode: mode => { state.mode = mode; frame({ gesture: 'two_fingers', action: { name: 'switch_mode' }, executed: true }); },
  };
}

test('reading survives stale mode replies and attempted two-finger exits without losing its PDF', async ({ page }) => {
  const rig = await companionFixture(page);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => localStorage.setItem('aircontrol.settings', JSON.stringify({ reading_palm_pause: true })));
  await page.goto('/#workspace');
  await page.getByRole('button', { name: 'Connect companion', exact: true }).click();
  await page.getByLabel('Session token').fill('reader-guard-test-token');
  await page.getByRole('dialog').getByRole('button', { name: 'Connect companion', exact: true }).click();
  await expect(page.getByText('System connected', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Start camera', exact: true }).click();
  await expect(page.getByText('Camera on', { exact: true })).toBeVisible();
  await page.getByRole('switch', { name: 'Enable live gesture control' }).click();
  await expect.poll(() => rig.state.enabled).toBe(true);
  const stopsBefore = rig.commands.filter(message => message.type === 'stop').length;
  await page.getByRole('button', { name: /PDF Book Reader/ }).click();
  await expect.poll(() => rig.state.mode).toBe('reading');
  await expect(page.getByRole('button', { name: 'Gestures on', exact: true })).toBeVisible();
  expect(rig.commands.filter(message => message.type === 'stop')).toHaveLength(stopsBefore);
  expect(rig.getSettings().reading_palm_pause).toBe(false);

  await page.locator('input[type=file]').setInputFiles({ name: 'reading-session.pdf', mimeType: 'application/pdf', buffer: makePdf() });
  await expect(page.locator('.reader-document-title strong')).toHaveText('reading-session');
  const pageInput = page.getByRole('spinbutton', { name: 'Current page' });
  await expect(pageInput).toHaveValue('1');
  await expect.poll(() => page.locator('.reader-page-surface canvas').count()).toBeGreaterThan(0);
  rig.next();
  await expect(pageInput).toHaveValue('3');
  await page.getByRole('button', { name: 'Bookmark this page', exact: true }).click();

  rig.action('zoom_out');
  await expect(page.locator('.reader-zoom-reset')).toHaveText('92%');
  await expect(pageInput).toHaveValue('3');

  // A hold must not click the control that happened to retain mouse focus.
  for (const name of ['Gestures on', 'Back to library']) {
    await page.getByRole('button', { name, exact: true }).focus();
    rig.action('confirm');
    await page.waitForTimeout(100);
    await expect(page.getByRole('button', { name: 'Gestures on', exact: true })).toBeVisible();
    await expect(pageInput).toHaveValue('3');
  }
  await page.getByRole('button', { name: 'Next page', exact: true }).focus();
  rig.action('confirm');
  await expect(pageInput).toHaveValue('5');
  await page.getByRole('button', { name: 'Previous page', exact: true }).click();
  await expect(pageInput).toHaveValue('3');

  for (const unwantedMode of ['mouse', 'media']) {
    rig.unexpectedMode(unwantedMode);
    await expect.poll(() => rig.state.mode).toBe('reading');
    await expect.poll(() => rig.state.enabled).toBe(false);
    await expect(page.locator('.reader-document-title strong')).toHaveText('reading-session');
    await expect(pageInput).toHaveValue('3');
    await expect(page.getByRole('button', { name: 'Remove bookmark', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Enable gestures', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Gestures on', exact: true })).toBeVisible();
  }
  await page.getByRole('button', { name: 'Back to library', exact: true }).click();
  rig.action('next_page');
  await expect(page.getByRole('heading', { name: 'Your library', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Continue reading', exact: true }).click();
  await expect(pageInput).toHaveValue('3');
  await page.getByRole('button', { name: 'Back to library', exact: true }).click();
  await page.getByRole('button', { name: 'Back to dashboard', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard', exact: true })).toBeVisible();
  await expect.poll(() => rig.state.mode).toBe('mouse');
  expect(errors).toEqual([]);
});
