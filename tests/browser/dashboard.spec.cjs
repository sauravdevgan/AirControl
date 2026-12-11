const { test, expect } = require('@playwright/test');

test('dashboard, navigation, settings and empty states remain functional', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/#workspace');
  await expect(page.getByRole('heading', { name: 'Dashboard', exact: true })).toBeVisible();
  await expect(page.getByText('System offline', { exact: true })).toBeVisible();
  await expect(page.getByText('No gesture yet', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Gesture guide', exact: true }).click();
  const guide = page.getByRole('dialog', { name: 'A new kind of hands-on' });
  await expect(guide).toBeVisible();
  await guide.getByRole('button', { name: 'Double pinch', exact: true }).click();
  await expect(guide.getByRole('heading', { name: 'Double pinch' })).toBeVisible();
  await guide.getByRole('button', { name: 'Close dialog' }).click();
  await page.getByRole('button', { name: 'Gesture Settings', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
  await page.getByRole('slider', { name: /Gesture cooldown/ }).fill('900');
  await expect(page.getByRole('slider', { name: /Gesture cooldown/ })).toHaveValue('900');
  await page.getByRole('combobox', { name: 'Action for Swipe left', exact: true }).selectOption('switch_window');
  await expect(page.getByRole('combobox', { name: 'Action for Point', exact: true })).toBeDisabled();
  await page.getByRole('switch', { name: 'Enable Three fingers', exact: true }).click();
  await page.getByRole('switch', { name: 'Enable Five-Finger Expansion Zoom In', exact: true }).click();
  await page.reload();
  await page.getByRole('button', { name: 'Gesture Settings', exact: true }).click();
  await expect(page.getByRole('slider', { name: /Gesture cooldown/ })).toHaveValue('900');
  await expect(page.getByRole('combobox', { name: 'Action for Swipe left', exact: true })).toHaveValue('switch_window');
  await expect(page.getByRole('switch', { name: 'Enable Three fingers', exact: true })).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByRole('switch', { name: 'Enable Five-Finger Expansion Zoom In', exact: true })).toHaveAttribute('aria-checked', 'false');
  await page.getByRole('button', { name: 'Calibrate hand' }).click();
  await expect(page.getByRole('dialog', { name: 'Make tracking fit your hand' })).toBeVisible();
  await page.getByRole('dialog', { name: 'Make tracking fit your hand' }).getByRole('button', { name: 'Close dialog' }).click();
  await page.getByRole('button', { name: 'Reset defaults' }).click();
  await expect(page.getByRole('slider', { name: /Gesture cooldown/ })).toHaveValue('650');
  await page.getByRole('button', { name: 'Media Controls', exact: true }).first().click();
  await expect(page.getByRole('button', { name: 'Play or pause media' })).toBeDisabled();
  await page.getByRole('button', { name: 'Activity History' }).click();
  await expect(page.getByText('No activity yet', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'About', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Technology should move with you.' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('connection dialog and camera denial communicate actionable errors', async ({ page, context }) => {
  await context.clearPermissions();
  await page.goto('/#workspace');
  await page.getByRole('button', { name: 'Connect companion', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Connect your desktop companion' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Connect companion', exact: true })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Close dialog' }).click();
  await page.getByRole('button', { name: 'Start camera', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText(/Camera permission was denied|camera is unavailable|Could not open the camera/);
});

test('mobile layout has usable navigation and no horizontal overflow', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#workspace');
  await expect(page.getByRole('button', { name: 'Open navigation' })).toBeVisible();
  await page.getByRole('button', { name: 'Open navigation' }).click();
  await page.getByRole('button', { name: 'Gesture Settings', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
});
