const {test,expect}=require('@playwright/test');
const {routeWorkerSocket}=require('./worker-socket-fixture.cjs');
const {nativeCameraOptions}=require('./native-camera-fixture.cjs');
test.use({launchOptions:nativeCameraOptions,permissions:['camera']});

test('Air Mouse shows real transport events, retains drag state, and saves settings without restarting capture',async({page})=>{
  let socket,frames=0,settings={};
  const state={enabled:false,test_mode:true,paused:false,mode:'mouse'};
  const points=Array.from({length:21},(_,i)=>({x:.3+i%5*.06,y:.3+Math.floor(i/5)*.07,z:0}));
  const frame=(action=null,hand=true)=>socket.send(JSON.stringify({type:'frame',...state,timestamp:Date.now(),hands:hand?[{landmarks:points,handedness:'Right',confidence:.95}]:[],gesture:hand?'index_point':null,confidence:hand?.9:0,action:action?{name:action}:null,executed:!!action&&state.enabled&&!state.test_mode&&!state.paused,fps:15,latency_ms:12}));
  await routeWorkerSocket(page,ws=>{
    socket=ws;
    const sync=()=>ws.send(JSON.stringify({type:'state',...state,settings}));
    ws.onMessage(raw=>{
      if(typeof raw!=='string'){frames++;frame();return;}
      const m=JSON.parse(raw);
      if(m.type==='auth')ws.send(JSON.stringify({type:'ready',...state,reading_gestures_revision:4,capabilities:{system:true,volume:true}}));
      if(m.type==='configure'){Object.assign(settings,m.settings);sync();}
      if(m.type==='mode'){state.mode=m.mode;sync();}
      if(m.type==='control'){Object.assign(state,{enabled:m.enabled,test_mode:m.test_mode,paused:false});sync();}
      if(m.type==='stop'){state.enabled=false;sync();}
    });
  });
  await page.addInitScript(()=>{
    const original=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    window.mouseCameraRequests=0;
    navigator.mediaDevices.getUserMedia=o=>{window.mouseCameraRequests++;return original(o);};
  });
  await page.goto('/#workspace');
  await page.getByRole('button',{name:'Air Mouse',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Air Mouse',exact:true})).toBeVisible();
  await page.getByRole('switch',{name:'Enable mouse control',exact:true}).click();
  await page.getByLabel('Session token').fill('air-mouse-test-token');
  await page.getByRole('dialog').getByRole('button',{name:'Connect companion',exact:true}).click();
  await expect(page.getByText('Mouse connected',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Start camera',exact:true}).click();
  await expect(page.getByText('Engine running',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Test gestures',exact:true}).click();
  await expect.poll(()=>state.enabled&&state.test_mode).toBe(true);
  const row=name=>page.locator('.air-mouse-detection dl>div').filter({has:page.locator('dt',{hasText:name})}).locator('dd');
  frame('left_click');
  await expect(row('Left click')).toHaveText('Preview');
  await page.getByRole('switch',{name:'Enable mouse control',exact:true}).click();
  await expect.poll(()=>state.enabled&&!state.test_mode).toBe(true);
  await expect(page.getByRole('switch',{name:'Activate mouse control',exact:true})).toHaveAttribute('aria-checked','true');
  for(const [action,name,text] of [['cursor_move','Cursor movement','Moving'],['left_click','Left click','Clicked'],['right_click','Right click','Clicked'],['double_click','Double click','Double-clicked'],['scroll','Scroll','Scrolling']]){
    frame(action);await expect(row(name)).toHaveText(text);
  }
  frame('drag_start');await expect(row('Drag & drop')).toHaveText('Holding');
  await page.waitForTimeout(1400);await expect(row('Drag & drop')).toHaveText('Holding');
  frame('drag_end');await expect(row('Drag & drop')).toHaveText('Released');
  await expect(row('Left click')).toHaveText('Not detected');
  for(const [name,value,key] of [['Cursor sensitivity','1.4','cursor_speed'],['Scroll speed','6','scroll_speed'],['Pinch detection threshold','0.4','pinch_threshold'],['Gesture cooldown','900','cooldown_ms']]){
    await page.getByRole('slider',{name,exact:true}).fill(value);
    await expect.poll(()=>settings[key]).toBe(Number(value));
  }
  frame('drag_start');await expect(row('Drag & drop')).toHaveText('Holding');
  await page.getByRole('switch',{name:'Activate mouse control',exact:true}).click();
  await expect(row('Drag & drop')).toHaveText('Not dragging');
  expect(await page.evaluate(()=>window.mouseCameraRequests)).toBe(1);
  expect(frames).toBeGreaterThan(3);
  await page.screenshot({path:'artifacts/air-mouse/live.png',fullPage:true});
  await page.getByRole('button',{name:'Stop camera',exact:true}).click();
  await expect(page.getByText('Engine stopped',{exact:true})).toBeVisible();
  await page.reload();
  await page.getByRole('button',{name:'Air Mouse',exact:true}).click();
  await expect(page.getByRole('slider',{name:'Cursor sensitivity',exact:true})).toHaveValue('1.4');
  await expect(page.getByRole('slider',{name:'Scroll speed',exact:true})).toHaveValue('6');
});

test('Air Mouse is responsive and keeps the existing Dashboard intact',async({page})=>{
  await page.goto('/#workspace');
  await page.getByRole('button',{name:'Air Mouse',exact:true}).click();
  await expect(page.getByText('Control your cursor naturally with hand gestures.',{exact:true})).toBeVisible();
  await expect.poll(()=>page.locator('.air-mouse-page').evaluate(el=>getComputedStyle(el.parentElement).opacity)).toBe('1');
  for(const width of [1440,1280,1024,768,390,360]){
    await page.setViewportSize({width,height:900});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    const camera=await page.locator('.air-mouse-page .camera-stage').boundingBox();
    const panel=await page.locator('.air-mouse-page .camera-card').boundingBox();
    expect(camera.width).toBeLessThanOrEqual(panel.width);
    if([1440,390].includes(width))await page.screenshot({path:'artifacts/air-mouse/width-'+width+'.png',fullPage:true});
  }
  await page.setViewportSize({width:1440,height:900});
  await page.getByRole('button',{name:'Dashboard',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Dashboard',exact:true})).toBeVisible();
  await expect(page.getByRole('region',{name:'Quick controls'})).toBeVisible();
});
