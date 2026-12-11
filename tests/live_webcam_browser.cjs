// Optional physical-camera check through the actual React worker and FastAPI.
// No synthetic video, injected landmarks, saved imagery or OS input.
const { chromium, expect } = require('@playwright/test');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
(async()=>{
  const port=8004, endpoint=`http://127.0.0.1:${port}`;
  try { await fetch(endpoint+'/api/health',{signal:AbortSignal.timeout(500)}); throw new Error('Audit port already occupied'); }
  catch(error) { if(error.message==='Audit port already occupied') throw error; }
  const child=spawn(path.resolve('.venv/Scripts/python.exe'),['tests/companion_harness.py'],{windowsHide:true,stdio:['ignore','pipe','pipe'],env:{...process.env,AIRCONTROL_BROWSER_TEST:'1',AIRCONTROL_TEST_PORT:String(port)}});
  let startup='';child.stdout.on('data',chunk=>startup+=chunk);child.stderr.on('data',chunk=>startup+=chunk);
  let browser;const results={};
  try {
    await expect.poll(async()=>{try{return (await fetch(endpoint+'/__test__/diagnostics')).ok;}catch{return false;}},{timeout:30000}).toBe(true);
    browser=await chromium.launch({channel:'chrome',headless:true});
    const context=await browser.newContext({permissions:['camera']});const page=await context.newPage();
    const errors=[];page.on('pageerror',error=>errors.push(error.message));
    await page.route('**/src/useAirControl.ts*',async route=>{const response=await route.fetch();await route.fulfill({response,body:(await response.text()).replace('ws://127.0.0.1:8000/ws',`ws://127.0.0.1:${port}/ws`)});});
    await page.addInitScript(()=>{
      window.audit={frames:0,hand_frames:0,latencies:[],streams:[]};
      const NativeWorker=window.Worker;window.Worker=class extends NativeWorker{constructor(...args){super(...args);this.addEventListener('message',({data})=>{if(data.type!=='message')return;const m=JSON.parse(data.data);if(m.type==='frame'){audit.frames++;audit.hand_frames+=m.hands.length>0;audit.latencies.push(m.latency_ms);}});}};
      const getMedia=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);navigator.mediaDevices.getUserMedia=async options=>{const stream=await getMedia(options);audit.streams.push(stream);return stream;};
    });
    await page.goto('http://127.0.0.1:5173/#workspace');await page.getByRole('button',{name:'Connect companion',exact:true}).click();
    await page.getByLabel('Session token').fill('aircontrol-browser-test-token-not-for-production');await page.getByRole('dialog').getByRole('button',{name:'Connect companion',exact:true}).click();
    await expect(page.getByText('System connected',{exact:true})).toBeVisible();await page.getByRole('button',{name:'Start camera',exact:true}).click();
    await expect.poll(()=>page.evaluate(()=>audit.frames),{timeout:20000}).toBeGreaterThan(3);
    await page.waitForTimeout(10000);
    Object.assign(results,await page.evaluate(()=>({frames:audit.frames,hand_frames:audit.hand_frames,mean_inference_ms:audit.latencies.reduce((a,b)=>a+b,0)/audit.latencies.length,camera_requests:audit.streams.length,capture:{width:audit.streams[0].getVideoTracks()[0].getSettings().width,height:audit.streams[0].getVideoTracks()[0].getSettings().height}})));
    await page.getByRole('button',{name:'Gesture Settings',exact:true}).click();expect(await page.evaluate(()=>audit.streams.length)).toBe(1);
    await page.locator('#preferences-camera .preferences-button-row').getByRole('button',{name:'Stop camera',exact:true}).click();
    results.tracks_released=await page.evaluate(()=>audit.streams.every(stream=>stream.getTracks().every(track=>track.readyState==='ended')));
    expect(results.tracks_released).toBe(true);expect(errors).toEqual([]);results.errors=errors;
    const native=await (await fetch(endpoint+'/__test__/diagnostics')).json();expect(native.execute_attempts).toBe(0);results.desktop_actions_sent=false;
    console.log(JSON.stringify(results));
  }catch(error){results.error=String(error);console.error(JSON.stringify(results));process.exitCode=1;}
  finally{if(browser)await browser.close();child.kill();await Promise.race([new Promise(resolve=>child.once('exit',resolve)),new Promise(resolve=>setTimeout(resolve,3000))]);fs.mkdirSync('artifacts/audit',{recursive:true});fs.writeFileSync('artifacts/audit/physical-browser.json',JSON.stringify(results,null,2));}
})();
