const { test, expect } = require('@playwright/test');
const { nativeCameraOptions } = require('./native-camera-fixture.cjs');
test.use({ launchOptions: nativeCameraOptions, permissions: ['camera'] });

async function scrollTour(page, progress) {
  await page.locator('.welcome-tour').evaluate((tour, progress) => {
    const stage = tour.querySelector('.welcome-tour-stage');
    const top = parseFloat(getComputedStyle(stage).top) || 0;
    const bounds = tour.getBoundingClientRect();
    window.scrollTo({ top: scrollY + bounds.top - top + progress * (bounds.height - innerHeight + top), behavior: 'instant' });
  }, progress);
}

async function framePixels(video) {
  await expect.poll(() => video.evaluate(film => film.seeking)).toBe(false);
  return video.evaluate(film => {
    const canvas = document.createElement('canvas'); canvas.width = 32; canvas.height = 20;
    const context = canvas.getContext('2d'); context.drawImage(film, 0, 0, 32, 20);
    return Array.from(context.getImageData(0, 0, 32, 20).data).join(',');
  });
}

test('welcome is the default entry and does not access the camera or companion', async ({ page }) => {
  const errors = [];
  const requests = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => requests.push(request.url()));
  await page.addInitScript(() => {
    window.__cameraRequests = 0;
    const getMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = (...args) => { window.__cameraRequests++; return getMedia(...args); };
  });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Your hands. A natural connection.' })).toBeVisible();
  await expect(page.getByText('Illustrated product tour', { exact: true })).toBeVisible();
  await expect(page.locator('.app-shell')).toHaveCount(0);
  expect(await page.evaluate(() => window.__cameraRequests)).toBe(0);
  expect(requests.some(url => /companion\.worker|src\/App\.tsx|127\.0\.0\.1:8000/.test(url))).toBe(false);
  await page.getByRole('link', { name: 'Open your workspace', exact: true }).click();
  await expect(page).toHaveURL(/#workspace$/);
  await expect(page.getByRole('heading', { name: 'Dashboard', exact: true })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Your hands. A natural connection.' })).toBeVisible();
  await page.goForward();
  await expect(page.getByRole('heading', { name: 'Dashboard', exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Dashboard', exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test('the real local film seeks forward and backward with scroll and chapter controls', async ({ page }) => {
  await page.goto('/');
  const video = page.locator('video.welcome-film');
  await expect.poll(() => video.evaluate(film => film.readyState)).toBeGreaterThanOrEqual(2);
  expect(await video.evaluate(film => film.duration)).toBeGreaterThan(11);
  const firstFrame = await framePixels(video);
  await scrollTour(page, .64);
  await expect.poll(() => video.evaluate(film => film.currentTime)).toBeGreaterThan(7.4);
  await expect(page.getByRole('heading', { name: 'Open your hand. Open up the details.' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Look closer/ })).toHaveAttribute('aria-pressed', 'true');
  const expandedFrame = await framePixels(video);
  expect(expandedFrame).not.toBe(firstFrame);
  await scrollTour(page, .14);
  await expect.poll(() => video.evaluate(film => film.currentTime)).toBeLessThan(2);
  await expect(page.getByRole('heading', { name: 'Your cursor. An extension of you.' })).toBeVisible();
  expect(await framePixels(video)).not.toBe(expandedFrame);
  await page.getByRole('button', { name: /Take the stage/ }).click();
  await expect.poll(() => video.evaluate(film => film.currentTime)).toBeGreaterThan(9);
  await expect(page.getByRole('heading', { name: 'More presence. Less reaching.' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Take the stage/ })).toHaveAttribute('aria-pressed', 'true');
  const slider = page.getByRole('slider', { name: 'Tour position' });
  await slider.fill('400');
  await expect.poll(() => video.evaluate(film => film.currentTime)).toBeLessThan(5);
  await expect(page.getByRole('heading', { name: 'Get lost in the book. Stay in control.' })).toBeVisible();
  await slider.focus();
  await page.keyboard.press('End');
  await expect.poll(() => video.evaluate(film => film.currentTime)).toBeGreaterThan(11.8);
  await expect(video).toHaveJSProperty('paused', true);
  await expect(page.locator('.welcome-film-poster')).toHaveCount(0);
});

test('reduced motion and data-saving visitors get a static tour without downloading the film', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const videos = [];
  page.on('request', request => { if (request.url().includes('.mp4')) videos.push(request.url()); });
  await page.goto('/');
  await expect(page.locator('video')).toHaveCount(0);
  await page.getByRole('button', { name: /Look closer/ }).click();
  await expect(page.locator('.welcome-film-poster')).toHaveAttribute('src', '/welcome/chapter-2.png');
  expect(videos).toEqual([]);
  await page.getByRole('button', { name: 'Enable scroll animation' }).click();
  await expect(page.locator('video')).toHaveCount(1);
  await page.getByRole('button', { name: 'Reduce motion' }).click();
  await expect(page.locator('video')).toHaveCount(0);

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.addInitScript(() => Object.defineProperty(navigator, 'connection', { value: { saveData: true }, configurable: true }));
  await page.reload();
  await expect(page.locator('video')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Enable scroll animation' })).toBeVisible();
});

test('a failed video remains an accessible chapter tour with a working entry link', async ({ page }) => {
  await page.route('**/welcome/aircontrol-tour.mp4', route => route.abort());
  await page.goto('/');
  await expect(page.getByRole('status')).toContainText('The film couldn’t load');
  await page.getByRole('button', { name: /Turn the page/ }).click();
  await expect(page.locator('.welcome-film-poster')).toHaveAttribute('src', '/welcome/chapter-1.png');
  await page.getByRole('link', { name: 'Open your workspace', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard', exact: true })).toBeVisible();
});

test('changing motion settings keeps the selected chapter in view', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: /Take the stage/ }).click();
  await page.getByRole('button', { name: 'Reduce motion' }).click();
  await expect(page.locator('video')).toHaveCount(0);
  const chapter = page.getByRole('button', { name: /Take the stage/ });
  await expect(chapter).toHaveAttribute('aria-pressed', 'true');
  await expect(chapter).toBeInViewport();
  await page.getByRole('button', { name: 'Enable scroll animation' }).click();
  await expect(chapter).toHaveAttribute('aria-pressed', 'true');
  await expect(chapter).toBeInViewport();
  await expect.poll(() => page.locator('video').evaluate(film => film.currentTime)).toBeGreaterThan(9);
});

test('tour fits desktop, tablet, mobile and short landscape screens', async ({ page }) => {
  await page.goto('/');
  for (const [width, height] of [[1440,1000], [1024,768], [768,1024], [390,844], [360,640], [844,390]]) {
    await page.setViewportSize({ width, height });
    const chapter = page.getByRole('button', { name: /Look closer/ });
    await chapter.scrollIntoViewIfNeeded();
    await chapter.click();
    await expect(page.getByRole('heading', { name: 'Open your hand. Open up the details.' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const frame = await page.locator('.welcome-film-frame').boundingBox();
    expect(frame.width).toBeLessThanOrEqual(width);
    expect(frame.height).toBeGreaterThan(180);
  }
});

test.describe('welcome and shared camera lifecycle', () => {
  test('returning to welcome releases the workspace camera', async ({ page }) => {
    await page.addInitScript(() => {
      window.__ownedStreams = [];
      const getMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async (...args) => { const stream = await getMedia(...args); window.__ownedStreams.push(stream); return stream; };
    });
    await page.goto('/');
    await page.getByRole('link', { name: 'Open your workspace', exact: true }).click();
    await page.getByRole('button', { name: 'Start camera', exact: true }).click();
    await expect.poll(() => page.evaluate(() => window.__ownedStreams.some(stream => stream.getVideoTracks().some(track => track.readyState === 'live')))).toBe(true);
    await page.goBack();
    await expect(page.locator('.welcome-page')).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.__ownedStreams.every(stream => stream.getTracks().every(track => track.readyState === 'ended')))).toBe(true);
  });
});
