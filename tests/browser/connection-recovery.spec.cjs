const { test, expect } = require('@playwright/test');
const { routeWorkerSocket } = require('./worker-socket-fixture.cjs');

test('a failed worker that cannot acknowledge close clears connection status and allows pairing again', async ({ page }) => {
  await page.addInitScript(() => {
    const NativeWorker = window.Worker;
    window.Worker = class extends NativeWorker {
      constructor(...args) { super(...args); window.__auditWorker = this; }
      postMessage(message, ...rest) {
        if (window.__ignoreWorkerClose && message.type === 'close') return;
        return super.postMessage(message, ...rest);
      }
    };
  });
  await routeWorkerSocket(page, ws => ws.onMessage(raw => {
    if (typeof raw !== 'string') return;
    const command = JSON.parse(raw);
    if (command.type === 'auth') ws.send(JSON.stringify({type:'ready', mode:'mouse', enabled:false, test_mode:true, reading_gestures_revision:4, capabilities:{system:false}}));
  }));
  await page.goto('/#workspace');
  async function pair() {
    await page.getByRole('button', {name:'Connect companion', exact:true}).click();
    await page.getByLabel('Session token').fill('worker-close-test');
    await page.getByRole('dialog').getByRole('button', {name:'Connect companion',exact:true}).click();
    await expect(page.getByText('System connected',{exact:true})).toBeVisible();
  }
  await pair();
  await page.evaluate(() => {
    window.__ignoreWorkerClose = true;
    window.__auditWorker.dispatchEvent(new ErrorEvent('error', {message:'Audit: worker failed'}));
  });
  await expect(page.getByText('System offline',{exact:true})).toBeVisible({timeout:5000});
  await page.evaluate(() => { window.__ignoreWorkerClose = false; });
  await pair();
});
