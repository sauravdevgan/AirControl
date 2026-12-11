const { test, expect } = require('@playwright/test');
const { makePdf } = require('../pdf-fixture.cjs');
const path = require('node:path');
const fs = require('node:fs');
const artifactDir = path.resolve('artifacts/reader-redesign');
fs.mkdirSync(artifactDir, { recursive: true });

async function library(page, reload = false) {
  // Navigating to the same fragment is same-document navigation, not a reload.
  if (reload) await page.reload();
  else await page.goto('/#workspace');
  await page.getByRole('button', { name: /PDF Book Reader/ }).click();
  await expect(page.getByRole('heading', { name: 'Your library', exact: true })).toBeVisible();
}

const upload = page => page.getByLabel('Open PDF file').setInputFiles({ name: 'A quiet afternoon.pdf', mimeType: 'application/pdf', buffer: makePdf() });
const currentPage = page => page.getByRole('spinbutton', { name: 'Current page' });

test('library reopens stored PDFs after reload with bookmarks, position and reading preferences', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await library(page);
  await page.screenshot({ path: path.join(artifactDir, 'library-empty.png') });
  await upload(page);
  await expect(currentPage(page)).toHaveValue('1');
  await expect.poll(() => page.locator('.reader-page-surface canvas').count()).toBeGreaterThan(1);
  await page.getByRole('button', { name: 'Next page', exact: true }).click();
  await expect(currentPage(page)).toHaveValue('3');
  await page.getByRole('button', { name: 'Bookmark this page', exact: true }).click();
  await page.getByRole('button', { name: 'Reading appearance', exact: true }).click();
  await page.getByRole('button', { name: 'sepia paper', exact: true }).click();
  await page.getByLabel('Page brightness').fill('90');
  await page.getByRole('button', { name: 'Back to library', exact: true }).click();
  await expect(page.getByText('Last read page 3', { exact: false })).toBeVisible();
  await expect(page.getByRole('progressbar', { name: 'Last document progress', exact: true })).toHaveAttribute('value', '3');
  await page.screenshot({ path: path.join(artifactDir, 'library-recent.png') });
  // No re-upload: both metadata and the actual PDF file must survive a reload.
  await library(page, true);
  await page.getByRole('button', { name: 'Read A quiet afternoon.pdf', exact: true }).click();
  await expect(currentPage(page)).toHaveValue('3');
  await expect(page.getByRole('button', { name: 'Remove bookmark', exact: true })).toBeVisible();
  await expect(page.locator('.pdf-reader')).toHaveClass(/reader-theme-sepia/);
  await page.getByRole('button', { name: 'Reading appearance', exact: true }).click();
  await expect(page.getByLabel('Page brightness')).toHaveValue('90');
  await page.getByRole('button', { name: 'cream paper', exact: true }).click();
  await page.getByLabel('Page brightness').fill('100');
  await page.getByRole('button', { name: 'Close appearance', exact: true }).click();
  await page.locator('.reader-appearance').waitFor({ state: 'detached' });
  await page.screenshot({ path: path.join(artifactDir, 'double-page.png') });
  await page.getByRole('button', { name: 'Back to library', exact: true }).click();
  await page.getByRole('button', { name: 'Remove A quiet afternoon.pdf from library', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Read A quiet afternoon.pdf', exact: true })).toHaveCount(0);
  await upload(page);
  await expect(currentPage(page)).toHaveValue('3');
  await expect(page.getByRole('button', { name: 'Remove bookmark', exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test('PDF drop upload, page flip geometry and responsive reader controls', async ({ page }) => {
  test.setTimeout(60000);
  await library(page);
  const transfer = await page.evaluateHandle(bytes => {
    const dt = new DataTransfer();
    dt.items.add(new File([new Uint8Array(bytes)], 'Dropped document.pdf', { type: 'application/pdf' }));
    return dt;
  }, [...makePdf()]);
  await page.locator('.pdf-reader').dispatchEvent('drop', { dataTransfer: transfer });
  await transfer.dispose();
  await expect(currentPage(page)).toHaveValue('1');
  await expect.poll(() => page.locator('.reader-page-surface canvas').count()).toBeGreaterThan(1);
  const left = page.locator('.reader-paper-page[data-page="1"]');
  const right = page.locator('.reader-paper-page[data-page="2"]');
  const a = await left.boundingBox(), b = await right.boundingBox();
  expect(Math.abs(a.y - b.y)).toBeLessThan(2);
  expect(Math.abs(a.x + a.width - b.x)).toBeLessThan(2);
  await expect(page.locator('.reader-book-spine')).toBeVisible();
  const resolution = await left.locator('canvas').evaluate(canvas => canvas.width / canvas.getBoundingClientRect().width);
  expect(resolution).toBeGreaterThanOrEqual(1.95);
  // StPageFlip must rotate/curl pages, rather than slide a replacement image.
  await page.getByRole('button', { name: 'Next page', exact: true }).click();
  await expect.poll(() => page.locator('.reader-paper-page').evaluateAll(pages => pages.some(p => /rotate/.test(p.style.transform) && p.style.clipPath))).toBe(true);
  await expect(currentPage(page)).toHaveValue('3');
  await page.getByRole('button', { name: 'Single page', exact: true }).click();
  await page.keyboard.press('ArrowRight');
  await expect(currentPage(page)).toHaveValue('4');
  await page.getByRole('button', { name: 'Previous page', exact: true }).click();
  await expect(currentPage(page)).toHaveValue('3');
  await page.screenshot({ path: path.join(artifactDir, 'single-page.png') });
  for (const width of [1440, 1024, 768, 600, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await expect.poll(() => page.locator('.reader-header').evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await expect.poll(() => page.locator('.reader-toolbar').evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    for (const name of ['Next page', 'Previous page', 'Zoom in', 'Zoom out', 'Single page', 'Book view', 'Scroll']) {
      const bounds = await page.getByRole('button', { name, exact: true }).boundingBox();
      expect(bounds.x).toBeGreaterThanOrEqual(0);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(width + 1);
    }
    if (width === 390) await page.screenshot({ path: path.join(artifactDir, 'reader-mobile.png') });
  }
  await page.getByRole('button', { name: 'Back to library', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Read Dropped document.pdf', exact: true })).toBeVisible();
  await expect.poll(() => page.locator('.reader-library').evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
});

test('restricted local storage does not prevent PDF reading', async ({ page }) => {
  await page.addInitScript(() => { IDBFactory.prototype.open = () => { throw new DOMException('Storage unavailable', 'SecurityError'); }; });
  await library(page);
  await upload(page);
  await expect(currentPage(page)).toHaveValue('1');
  await expect(page.getByText(/its local copy could not be saved/)).toBeVisible();
  await page.getByRole('button', { name: 'Next page', exact: true }).click();
  await expect(currentPage(page)).toHaveValue('3');
});
