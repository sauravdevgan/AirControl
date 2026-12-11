import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';

import fixtureFactory from './pdf-fixture.cjs';
const { makePdf } = fixtureFactory;

const artifactDir = resolve('tests/artifacts');
await mkdir(artifactDir, { recursive: true });
const fixture = resolve(artifactDir, 'reader-fixture.pdf');
await writeFile(fixture, makePdf());
const executablePath = process.env.AIRCONTROL_BROWSER_PATH || (process.platform === 'win32' ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' : undefined);
const browser = await chromium.launch({ headless: true, executablePath });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
await page.addInitScript(() => {
  const schedule = window.requestAnimationFrame.bind(window);
  const cancel = window.cancelAnimationFrame.bind(window);
  const pending = new Set();
  window.__pendingRafs = pending;
  window.requestAnimationFrame = callback => {
    const id = schedule(time => { pending.delete(id); callback(time); });
    pending.add(id);
    return id;
  };
  window.cancelAnimationFrame = id => { pending.delete(id); cancel(id); };
});
const errors = [];
page.on('pageerror', error => errors.push(error.message));
const baseURL = process.env.AIRCONTROL_URL || 'http://127.0.0.1:5173';

async function waitPage(expected) {
  await page.waitForFunction(value => document.querySelector('input[aria-label="Current page"]')?.value === String(value), expected);
}
async function openReader() {
  await page.getByRole('button', { name: /PDF Book Reader/ }).click();
  await page.getByRole('heading', { name: 'Your library', exact: true }).waitFor();
}
async function uploadFixture() {
  await page.locator('input[type="file"]').setInputFiles(fixture);
  await page.locator('.reader-document-title strong').filter({ hasText: 'reader-fixture' }).waitFor();
  await page.waitForFunction(() => [...document.querySelectorAll('.reader-page-surface canvas')].some(c => c.width > 200 && c.height > 200));
}

try {
  await page.goto(`${baseURL.split('#')[0]}#workspace`);
  await openReader();
  await page.screenshot({ path: resolve(artifactDir, 'pdf-empty.png') });
  await uploadFixture();
  await waitPage(1);
  const pixelEvidence = await page.locator('.reader-page-surface canvas').first().evaluate(canvas => {
    const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    let ink = 0;
    for (let index = 0; index < pixels.length; index += 4) if (pixels[index + 3] > 0 && pixels[index] < 180) ink++;
    return ink;
  });
  assert(pixelEvidence > 100, `PDF canvas must contain real rendered text; saw ${pixelEvidence} ink pixels`);

  await page.getByRole('button', { name: 'Next page', exact: true }).click();
  await waitPage(3);
  await page.getByRole('button', { name: 'Single page', exact: true }).click();
  await page.getByRole('button', { name: 'Previous page', exact: true }).click();
  await waitPage(2);
  await page.getByRole('button', { name: 'Bookmark this page', exact: true }).click();
  await page.getByRole('button', { name: 'Saved bookmarks', exact: true }).click();
  await page.locator('.reader-bookmark-row').filter({ hasText: 'Page 2' }).waitFor();
  await page.getByRole('button', { name: 'Close reader panel', exact: true }).click();

  await page.getByRole('button', { name: 'Search document', exact: true }).click();
  await page.getByRole('textbox', { name: 'Search this PDF' }).fill('constellations');
  await page.getByText('2 matches on 2 pages', { exact: true }).waitFor();
  await page.locator('.reader-search-result').filter({ hasText: 'Page 5' }).click();
  await waitPage(5);
  await page.getByRole('button', { name: 'Table of contents', exact: true }).click();
  await page.getByRole('button', { name: /Beginning/ }).click();
  await waitPage(1);
  await page.getByRole('button', { name: /Fifth chapter/ }).click();
  await waitPage(5);
  await page.getByRole('button', { name: 'Close reader panel', exact: true }).click();

  await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await page.getByRole('button', { name: '110%', exact: true }).waitFor();
  await page.getByRole('button', { name: '110%', exact: true }).click();
  await page.getByRole('button', { name: 'Reading appearance', exact: true }).click();
  await page.getByRole('button', { name: 'dark paper', exact: true }).click();
  await page.locator('.reader-theme-dark').waitFor();
  await page.getByRole('slider', { name: 'Page brightness' }).fill('80');
  await page.getByRole('button', { name: 'Close appearance', exact: true }).click();

  await page.getByRole('button', { name: 'Scroll', exact: true }).click();
  await waitPage(5);
  await page.waitForFunction(() => document.querySelector('.reader-scroll-viewport')?.scrollTop > 0);
  await page.getByRole('spinbutton', { name: 'Current page' }).fill('7');
  await page.getByRole('spinbutton', { name: 'Current page' }).press('Enter');
  await waitPage(7);
  await page.getByRole('button', { name: 'Book view', exact: true }).click();
  await waitPage(7);
  await page.getByRole('button', { name: 'Previous page', exact: true }).click();
  await waitPage(5);

  await page.getByRole('button', { name: 'Reading appearance', exact: true }).click();
  await page.getByRole('button', { name: 'cream paper', exact: true }).click();
  await page.getByRole('slider', { name: 'Page brightness' }).fill('100');
  await page.getByRole('button', { name: 'Close appearance', exact: true }).click();
  await page.locator('.reader-appearance').waitFor({ state: 'detached' });
  await page.screenshot({ path: resolve(artifactDir, 'pdf-book.png') });

  // Mouse coordinates must remain correct when the book is CSS-scaled.
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await page.getByRole('button', { name: '110%', exact: true }).waitFor();
  const book = page.locator('.reader-flip-host');
  let bounds = await book.boundingBox();
  await page.mouse.click(bounds.x + bounds.width * .8, bounds.y + bounds.height * .5);
  await waitPage(7);
  await page.waitForTimeout(850);
  bounds = await book.boundingBox();
  await page.mouse.move(bounds.x + bounds.width * .3, bounds.y + bounds.height * .5);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width * .7, bounds.y + bounds.height * .5, {steps:10});
  await page.mouse.up();
  await waitPage(5);
  await page.waitForTimeout(850);
  // Two commands during a turn are serialized rather than finishing mid-frame.
  await page.getByRole('button', { name: 'Previous page', exact: true }).click();
  await page.getByRole('button', { name: 'Previous page', exact: true }).click();
  await waitPage(1);
  await page.waitForTimeout(850);
  await page.getByRole('spinbutton', { name: 'Current page' }).fill('5');
  await page.getByRole('spinbutton', { name: 'Current page' }).press('Enter');
  await waitPage(5);
  await page.getByRole('button', { name: '110%', exact: true }).click();

  // Reading state survives component teardown and reopening the same file.
  await page.getByRole('button', { name: 'Back to library', exact: true }).click();
  await page.getByRole('button', { name: 'Back to dashboard', exact: true }).click();
  await openReader();
  await uploadFixture();
  await waitPage(5);
  await page.getByRole('button', { name: 'Saved bookmarks', exact: true }).click();
  await page.locator('.reader-bookmark-row').filter({ hasText: 'Page 2' }).waitFor();
  await page.getByRole('button', { name: 'Close reader panel', exact: true }).click();

  // Repeated view mounts exercise PageFlip's imperative DOM cleanup.
  for (let iteration = 0; iteration < 3; iteration++) {
    await page.getByRole('button', { name: 'Single page', exact: true }).click();
    await page.getByRole('button', { name: 'Scroll', exact: true }).click();
    await page.getByRole('button', { name: 'Book view', exact: true }).click();
  }
  await page.waitForFunction(() => window.__pendingRafs.size <= 2);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: resolve(artifactDir, 'pdf-mobile.png') });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole('button', { name: 'Enter full screen', exact: true }).click();
  await page.waitForFunction(() => Boolean(document.fullscreenElement));
  await page.getByRole('button', { name: 'Exit full screen', exact: true }).click();
  await page.waitForFunction(() => !document.fullscreenElement);

  await page.locator('input[type="file"]').setInputFiles({ name: 'broken.pdf', mimeType: 'application/pdf', buffer: Buffer.from('not a PDF') });
  await page.getByRole('alert').filter({ hasText: 'Unable to open this PDF' }).waitFor();
  await uploadFixture();
  await waitPage(5);

  // Rapid replacement cannot resurrect the superseded loading task/document.
  const longDocument = makePdf(100);
  await page.locator('input[type="file"]').setInputFiles({ name: 'superseded.pdf', mimeType: 'application/pdf', buffer: longDocument });
  await page.locator('input[type="file"]').setInputFiles(fixture);
  await page.locator('.reader-document-title strong').filter({ hasText: 'reader-fixture' }).waitFor();
  await waitPage(5);
  await page.getByRole('button', { name: 'Back to library', exact: true }).click();
  await page.getByRole('button', { name: 'Back to dashboard', exact: true }).click();
  await page.waitForFunction(() => window.__pendingRafs.size <= 1);

  assert.deepEqual(errors, [], `Unexpected browser errors: ${errors.join('; ')}`);
  console.log('PASS: real PDF render, book/single/scroll navigation, search, outline, bookmark persistence, zoom, themes, brightness, mobile resize, fullscreen, corruption recovery, rapid document replacement and repeated mount/unmount without RAF leaks.');
} finally {
  await browser.close();
}
