import { chromium } from 'playwright';
const browser = await chromium.launch({channel:'chrome',headless:true,args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
const page = await browser.newPage({viewport:{width:1920,height:970}});
page.on('pageerror', e=>console.log('ERROR',e.message));
let pendingAction = null;
let state = {enabled:false,test_mode:true,paused:false,mode:'mouse'};
const { routeWorkerSocket } = await import('./browser/worker-socket-fixture.cjs');
await routeWorkerSocket(page, socket => {
  socket.onMessage(raw => {
    if (typeof raw !== 'string') {
      socket.send(JSON.stringify({type:'frame',...state,hands:[],gesture:pendingAction ? 'swipe_left' : null,confidence:0.98,action:pendingAction,executed:!!pendingAction && state.enabled, fps:15,latency_ms:12,timestamp:Date.now()}));
      pendingAction = null; return;
    }
    const message = JSON.parse(raw);
    if (message.type === 'auth') socket.send(JSON.stringify({type:'ready',...state,version:1,capabilities:{system:false,volume:false}}));
    else {
      if (message.type === 'control') Object.assign(state,{enabled:message.enabled,test_mode:message.test_mode});
      if (message.type === 'mode') state.mode=message.mode;
      if (message.type === 'stop') state.enabled=false;
      socket.send(JSON.stringify({type:'state',...state}));
    }
  });
});
await page.goto('http://127.0.0.1:5173/#workspace');
await page.getByRole('button',{name:'Connect companion',exact:true}).click();
await page.getByLabel('Session token').fill('local-test-token-not-real');
await page.getByRole('dialog').getByRole('button',{name:'Connect companion',exact:true}).click();
await page.getByRole('button',{name:'Start camera',exact:true}).click();
await page.getByText('Camera on',{exact:true}).waitFor();
await page.getByRole('button',{name:/PDF Book Reader/}).click();
await page.getByRole('button',{name:'Enable gestures',exact:true}).click();
await page.locator('input[type=file]').setInputFiles(process.argv[2]);
await page.waitForFunction(()=>document.querySelector('.reader-page-surface canvas')?.width>0);
const number=()=>page.getByRole('spinbutton',{name:'Current page'}).inputValue();
console.log('initial',await number());
let box=await page.locator('.reader-flip-host').boundingBox();
await page.mouse.move(box.x+box.width*.85,box.y+box.height*.5);
await page.mouse.down();
await page.mouse.move(box.x+box.width*.2,box.y+box.height*.5,{steps:20});
await page.mouse.up();
await page.waitForTimeout(1300);
console.log('drag',await number());
await page.getByRole('button',{name:'Next page',exact:true}).click();
await page.waitForTimeout(1300);
console.log('button',await number());
await page.keyboard.press('ArrowRight');
await page.waitForTimeout(1300);
console.log('keyboard',await number());
pendingAction = {name:'next_page'};
await page.waitForFunction(()=>document.querySelector('input[aria-label="Current page"]')?.value === '9');
console.log('gesture event with live frames',await number());
await page.waitForTimeout(1000);
const viewport = await page.locator('.reader-book-viewport').boundingBox();
await page.mouse.move(viewport.x+20,viewport.y+100);
await page.mouse.down();
await page.mouse.move(viewport.x+150,viewport.y+100,{steps:15});
await page.mouse.up();
await page.waitForFunction(()=>document.querySelector('input[aria-label="Current page"]')?.value === '7');
console.log('background drag',await number());
await page.waitForTimeout(1000);
await page.mouse.wheel(0,200);
await page.waitForFunction(()=>document.querySelector('input[aria-label="Current page"]')?.value === '9');
console.log('wheel',await number());
await browser.close();
