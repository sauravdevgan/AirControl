// Optional actual Windows/Chrome acceptance check. Uses only an isolated test
// window and local pages, never the user's tabs; refuses input if focus differs.
const { chromium, expect } = require('@playwright/test');
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');

(async () => {
  const title = `AirControl browser acceptance ${randomUUID()}`;
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(`<title>${title}</title><style>body{font:18px sans-serif;background:#f7f7f5;padding:40px;min-height:6000px}</style><h1>Browser control acceptance</h1><p>Local test page: ${req.url}</p><p>This window is used only for real scrolling, navigation and zoom checks.</p>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  const results = {};
  try {
    browser = await chromium.launch({ channel: 'chrome', headless: false, args: ['--window-size=1100,800'] });
    const context = await browser.newContext({ viewport: null });
    const page = await context.newPage();
    const base = `http://127.0.0.1:${server.address().port}`;
    await page.goto(`${base}/one`);
    await page.goto(`${base}/two`);
    await page.bringToFront();
    const input = action => {
      const output = execFileSync(path.resolve('.venv/Scripts/python.exe'), ['-m', 'tests.native_browser_input', title, action], { cwd: path.resolve('.'), windowsHide: true, timeout: 12000, encoding: 'utf8' });
      if (!JSON.parse(output.trim()).executed) throw new Error(output);
    };
    input('browser_back');
    await expect(page).toHaveURL(`${base}/one`);
    results.back = true;
    input('browser_forward');
    await expect(page).toHaveURL(`${base}/two`);
    results.forward = true;
    input('scroll_down');
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0);
    const down = await page.evaluate(() => scrollY);
    results.scroll_down = true;
    input('scroll_up');
    await expect.poll(() => page.evaluate(() => scrollY)).toBeLessThan(down);
    results.scroll_up = true;
    const initialScale = await page.evaluate(() => devicePixelRatio);
    input('zoom_in');
    await expect.poll(() => page.evaluate(() => devicePixelRatio)).toBeGreaterThan(initialScale);
    results.zoom_in = true;
    input('zoom_out');
    await expect.poll(() => page.evaluate(() => devicePixelRatio)).toBe(initialScale);
    results.zoom_out = true;
    console.log(JSON.stringify({ passed: true, ...results }));
  } catch (error) {
    console.error(JSON.stringify({ passed: false, ...results, error: String(error), detail: error.stdout?.toString() }));
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
    fs.mkdirSync('artifacts/browser-controls', { recursive: true });
    fs.writeFileSync('artifacts/browser-controls/live-results.json', JSON.stringify(results, null, 2));
  }
})();
