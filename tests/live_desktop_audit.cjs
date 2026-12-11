// Real Windows input into an owned local Chrome page and playing audio session.
const { chromium, expect } = require('@playwright/test');
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

(async () => {
  const title = `Gesture desktop audit ${randomUUID()}`;
  const pcm = Buffer.alloc(44100 * 2 * 20);
  for (let i=0;i<pcm.length/2;i++) pcm.writeInt16LE(Math.round(80*Math.sin(i*2*Math.PI*440/44100)),i*2);
  const header = Buffer.alloc(44);
  header.write('RIFF'); header.writeUInt32LE(36+pcm.length,4); header.write('WAVEfmt ',8); header.writeUInt32LE(16,16); header.writeUInt16LE(1,20); header.writeUInt16LE(1,22); header.writeUInt32LE(44100,24); header.writeUInt32LE(88200,28); header.writeUInt16LE(2,32); header.writeUInt16LE(16,34); header.write('data',36); header.writeUInt32LE(pcm.length,40);
  const wav = Buffer.concat([header,pcm]);
  const server = http.createServer((req,res) => {
    if (req.url.startsWith('/tone')) { res.writeHead(200, {'Content-Type':'audio/wav'}); return res.end(wav); }
    res.writeHead(200,{'Content-Type':'text/html'});
    res.end(`<title>${title}</title><style>body{font:16px sans-serif;background:#f7f7f5;padding:40px}button,#drag,#drop{padding:30px;margin:15px;display:inline-block;background:white;border:1px solid #ccc}#show:fullscreen{background:white}</style>
      <h1>Owned desktop integration test</h1><button id="click">Mouse target</button><div draggable="true" id="drag">Drag me</div><div id="drop">Drop here</div><button id="play">Start test audio</button><button id="full">Start fullscreen presentation</button><section id="show">Fullscreen browser presentation</section><audio id="audio" loop src="/tone?track=0"></audio>
      <script>
      window.results={click:0,right:0,double:0,drop:0};window.track=0;
      click.addEventListener('click',()=>results.click++);click.addEventListener('contextmenu',e=>{e.preventDefault();results.right++});click.addEventListener('dblclick',()=>results.double++);
      drag.addEventListener('dragstart',e=>e.dataTransfer.setData('text/plain','audit'));drop.addEventListener('dragover',e=>e.preventDefault());drop.addEventListener('drop',e=>{e.preventDefault();results.drop++});
      function metadata(){navigator.mediaSession.metadata=new MediaMetadata({title:'Local audit tone '+track,artist:'Generated test audio'});}
      function next(delta){track=(track+delta+2)%2;audio.src='/tone?track='+track;metadata();audio.play();}
      navigator.mediaSession.setActionHandler('play',()=>audio.play());navigator.mediaSession.setActionHandler('pause',()=>audio.pause());navigator.mediaSession.setActionHandler('nexttrack',()=>next(1));navigator.mediaSession.setActionHandler('previoustrack',()=>next(-1));
      audio.onplay=()=>navigator.mediaSession.playbackState='playing';audio.onpause=()=>navigator.mediaSession.playbackState='paused';
      play.onclick=()=>{metadata();audio.play();};full.onclick=()=>show.requestFullscreen();
      </script>`);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  let browser;
  const results={};
  try {
    browser=await chromium.launch({channel:'chrome',headless:false,args:['--window-size=1100,800']});
    const page=await browser.newPage({viewport:null});
    await page.goto(`http://127.0.0.1:${server.address().port}`); await page.bringToFront();
    const input=(action,points=[])=>JSON.parse(execFileSync(path.resolve('.venv/Scripts/python.exe'),['-m','tests.native_audit_input',title,action,JSON.stringify(points)],{windowsHide:true,encoding:'utf8',timeout:12000}));
    const point=selector=>page.locator(selector).evaluate(el=>{const r=el.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2,innerWidth,innerHeight]});
    for(const [action,key] of [['left_click','click'],['right_click','right'],['double_click','double']]) {
      input(action,[await point('#click')]);await expect.poll(()=>page.evaluate(k=>results[k],key)).toBeGreaterThan(0);results[action]=true;
    }
    input('drag',[await point('#drag'),await point('#drop')]);await expect.poll(()=>page.evaluate(()=>results.drop)).toBe(1);results.drag_drop=true;results.cursor_movement=true;
    await page.locator('#full').click();await expect.poll(()=>page.evaluate(()=>Boolean(document.fullscreenElement))).toBe(true);
    input('end_presentation');await expect.poll(()=>page.evaluate(()=>Boolean(document.fullscreenElement))).toBe(false);results.browser_end=true;
    await page.locator('#play').click();await expect.poll(()=>page.locator('audio').evaluate(el=>el.currentTime)).toBeGreaterThan(1);
    input('media_play_pause');await expect.poll(()=>page.locator('audio').evaluate(el=>el.paused)).toBe(true);results.media_pause=true;
    input('media_play_pause');await expect.poll(()=>page.locator('audio').evaluate(el=>el.paused)).toBe(false);results.media_play=true;
    input('media_next');await expect.poll(()=>page.evaluate(()=>track)).toBe(1);results.media_next=true;
    input('media_previous');await expect.poll(()=>page.evaluate(()=>track)).toBe(0);results.media_previous=true;
    console.log(JSON.stringify({passed:true,...results}));
  }catch(error){results.error=String(error);console.error(JSON.stringify(results));process.exitCode=1;}
  finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));fs.mkdirSync('artifacts/audit',{recursive:true});fs.writeFileSync('artifacts/audit/live-desktop.json',JSON.stringify(results,null,2));}
})();
