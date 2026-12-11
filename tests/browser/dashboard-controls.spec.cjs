const { test, expect } = require('@playwright/test');
const { routeWorkerSocket } = require('./worker-socket-fixture.cjs');
const { nativeCameraOptions } = require('./native-camera-fixture.cjs');

// These transport fixtures verify the dashboard without sending any OS input.
// Real camera/MediaPipe transport is covered separately by companion.spec.cjs.
test.use({ launchOptions: nativeCameraOptions, permissions: ['camera'] });

async function fixture(page, capabilities = { system: true, volume: true }) {
  let socket;
  const state = { enabled: false, test_mode: true, paused: false, mode: 'mouse' };
  const commands = [];
  let settings = {};
  let hand = false;
  let freeze = false;
  let frames = 0;
  const landmarks = Array.from({length:21}, (_, i) => ({x:0.3 + (i%5)*0.07, y:0.28 + Math.floor(i/5)*0.09, z:0}));
  const sendState = () => socket.send(JSON.stringify({ type: 'state', ...state, settings }));
  const frame = () => {
    if (freeze) return;
    socket.send(JSON.stringify({
      type: 'frame', ...state, timestamp: Date.now(), fps: 15, latency_ms: 17, error: null,
      hands: hand ? [{ landmarks, handedness: 'Right', confidence: 0.96 }] : [],
      gesture: hand ? 'pinch' : null, confidence: hand ? 0.92 : 0,
      action: hand ? { name:'left_click' } : null, executed: hand && state.enabled && !state.test_mode && !state.paused,
    }));
  };
  await routeWorkerSocket(page, ws => {
    socket = ws;
    ws.onMessage(raw => {
      if (typeof raw !== 'string') { frames++; frame(); return; }
      const message = JSON.parse(raw);
      commands.push(message);
      if (message.type === 'auth') ws.send(JSON.stringify({type:'ready',...state,reading_gestures_revision:4,capabilities}));
      else if (message.type === 'configure') { settings={...settings,...message.settings}; sendState(); }
      else if (message.type === 'mode') { state.mode=message.mode; sendState(); }
      else if (message.type === 'control') { Object.assign(state,{enabled:message.enabled,test_mode:message.test_mode,paused:false}); sendState(); }
      else if (message.type === 'stop') { state.enabled=false; state.paused=false; sendState(); }
      else if (message.type === 'action') ws.send(JSON.stringify({type:'action',action:{name:message.action,value:message.value},executed:state.enabled&&!state.test_mode&&!state.paused}));
    });
  });
  return {
    commands, state, frames:()=>frames,
    hand: value => { hand=value; frame(); },
    pause: value => { state.paused=value; sendState(); frame(); },
    freeze: value => { freeze=value; if (!value) frame(); },
  };
}

async function pair(page) {
  await page.goto('/#workspace');
  await page.getByRole('button',{name:'Connect companion',exact:true}).click();
  await page.getByLabel('Session token').fill('dashboard-test-token');
  await page.getByRole('dialog').getByRole('button',{name:'Connect companion',exact:true}).click();
  await expect(page.getByText('System connected',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Start camera',exact:true}).click();
  await expect(page.getByText('Engine running',{exact:true})).toBeVisible();
}

test('dashboard uses current frames, retains one camera, gates actions, and sends working desktop shortcuts', async ({page}) => {
  const rig = await fixture(page);
  const errors = [];
  page.on('pageerror', error=>errors.push(error.message));
  await page.addInitScript(() => {
    const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    window.cameraRequests=0;
    navigator.mediaDevices.getUserMedia=options=>{window.cameraRequests++;return original(options);};
  });
  await pair(page);
  const quick = page.getByRole('region',{name:'Quick controls'});
  const up = quick.getByRole('button',{name:'Scroll up',exact:true});
  const video = page.locator('.dashboard-page').getByLabel('Live webcam preview');
  await expect.poll(()=>video.evaluate(el=>el.readyState)).toBeGreaterThanOrEqual(2);
  await expect(up).toBeDisabled();
  await page.getByRole('button',{name:'Test gestures',exact:true}).click();
  await expect(page.getByText('Test mode is on',{exact:true})).toBeVisible();
  await expect(up).toBeDisabled();
  rig.hand(true);
  await expect(page.locator('.detection-panel h3')).toHaveText('Pinch');
  await expect(page.locator('.confidence-row strong')).toHaveText('92%');
  await expect(page.locator('.dashboard-camera-overlay strong')).toHaveText('Pinch');
  await expect(page.locator('.dashboard-activity .activity-row').first()).toContainText('Left click');
  await expect(page.locator('.dashboard-activity .activity-row').first()).toContainText('Tested');
  await expect.poll(()=>page.locator('.dashboard-page').getByLabel('Detected hand landmarks').evaluate(canvas =>
    canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data.some((value,i)=>i%4===3 && value>0)
  )).toBe(true);

  await page.getByRole('switch',{name:'Enable live gesture control'}).click();
  await expect(up).toBeEnabled();
  rig.pause(true);
  await expect(up).toBeDisabled();
  await page.getByRole('button',{name:'Resume gestures',exact:true}).click();
  await expect(up).toBeEnabled();
  rig.hand(false);
  const expected = [
    ['Scroll up','scroll',3],['Scroll down','scroll',-3],
    ['Zoom out','zoom_out'],['Zoom in','zoom_in'],['Play or pause media','media_play_pause'],
    ['Previous page','previous_page'],['Next page','next_page'],
    ['Lower volume','volume_down'],['Raise volume','volume_up'],
  ];
  for (const [name, action, value] of expected) {
    const button=quick.getByRole('button',{name,exact:true});
    await expect(button).toBeEnabled();
    await button.click();
    await expect.poll(()=>rig.commands.filter(message=>message.type==='action').at(-1)).toEqual({type:'action',action,...(value===undefined?{}:{value})});
    await expect(page.locator('.dashboard-activity .activity-row').first()).toContainText('Executed');
  }
  expect(rig.commands.filter(message=>message.type==='action')).toHaveLength(9);
  await page.getByLabel('CONTROL MODE',{exact:true}).selectOption('media');
  await expect.poll(()=>rig.state.mode).toBe('media');
  await quick.getByRole('button',{name:'Select mouse control'}).click();
  await expect.poll(()=>rig.state.mode).toBe('mouse');
  expect(await page.evaluate(()=>window.cameraRequests)).toBe(1);

  rig.hand(true);
  await expect(page.locator('.detection-panel h3')).toHaveText('Pinch');
  rig.freeze(true);
  await expect(page.getByText('Engine waiting',{exact:true})).toBeVisible({timeout:6000});
  await expect(page.locator('.detection-panel h3')).toHaveText('No gesture yet');
  await expect(up).toBeDisabled();
  rig.freeze(false);
  await expect(page.getByText('Engine running',{exact:true})).toBeVisible();
  await page.setViewportSize({width:390,height:844});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  const cameraBounds = await page.locator('.dashboard-page .camera-stage').boundingBox();
  const cardBounds = await page.locator('.dashboard-page .camera-card').boundingBox();
  expect(cameraBounds.width).toBeLessThanOrEqual(cardBounds.width);
  await page.screenshot({path:'artifacts/dashboard/mobile-live.png',fullPage:true});
  await page.setViewportSize({width:1440,height:1080});
  await page.screenshot({path:'artifacts/dashboard/live-fixture.png',fullPage:true});
  await page.getByRole('button',{name:'Stop camera',exact:true}).click();
  await expect(page.getByText('Engine stopped',{exact:true})).toBeVisible();
  await expect(up).toBeDisabled();
  expect(await video.evaluate(el=>el.srcObject)).toBe(null);
  expect(errors).toEqual([]);
});

test('dashboard explains missing desktop capabilities and exposes working settings/history shortcuts', async ({page}) => {
  await fixture(page, {system:false,volume:false});
  await pair(page);
  await page.getByRole('switch',{name:'Enable live gesture control'}).click();
  await expect(page.getByRole('button',{name:'Raise volume',exact:true})).toBeDisabled();
  await expect(page.getByText('Desktop actions are unavailable on this companion.',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Open gesture settings'}).click();
  await expect(page.getByRole('heading',{name:'Settings',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Dashboard',exact:true}).click();
  await page.getByRole('button',{name:'View all activity',exact:true}).click();
  await expect(page.getByRole('heading',{name:'A little history in motion.'})).toBeVisible();
});
