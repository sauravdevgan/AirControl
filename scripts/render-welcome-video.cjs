// Optional asset authoring: install imageio-ffmpeg into artifacts/video-tools,
// then run node scripts/render-welcome-video.cjs. No runtime dependency added.
const { chromium } = require('@playwright/test');
const { spawn, execFileSync } = require('node:child_process');
const { once } = require('node:events');
const path = require('node:path');
const fs = require('node:fs');
const draw = require('./welcome-film.cjs');
(async()=>{
  const target=path.resolve('frontend/public/welcome');fs.mkdirSync(target,{recursive:true});
  const ffmpeg=execFileSync(path.resolve('.venv/Scripts/python.exe'),['-c',"import sys; sys.path.insert(0,'artifacts/video-tools'); import imageio_ffmpeg; print(imageio_ffmpeg.get_ffmpeg_exe())"],{encoding:'utf8'}).trim();
  const encoder=spawn(ffmpeg,['-y','-f','image2pipe','-vcodec','png','-framerate','24','-i','pipe:0','-an','-c:v','libx264','-preset','medium','-crf','20','-pix_fmt','yuv420p','-g','6','-keyint_min','6','-sc_threshold','0','-movflags','+faststart',path.join(target,'aircontrol-tour.mp4')],{windowsHide:true,stdio:['pipe','ignore','pipe']});
  let log='';encoder.stderr.on('data',b=>log+=b);
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try{
    const page=await browser.newPage({viewport:{width:1280,height:800},deviceScaleFactor:1});
    await page.setContent('<style>body{margin:0}</style><canvas width="1280" height="800"></canvas>');
    await page.evaluate(async({source,font})=>{const face=new FontFace('Inter Variable',`url(data:font/woff2;base64,${font})`);await face.load();document.fonts.add(face);window.draw=new Function(`return (${source})`)();},{source:draw.toString(),font:fs.readFileSync('node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2').toString('base64')});
    for(let frame=0;frame<288;frame++){
      await page.evaluate(p=>draw(document.querySelector('canvas'),p),frame/287);
      const png=await page.locator('canvas').screenshot({type:'png'});
      if(!encoder.stdin.write(png))await once(encoder.stdin,'drain');
      if([0,80,170,255].includes(frame))fs.writeFileSync(path.join(target,`chapter-${[0,80,170,255].indexOf(frame)}.png`),png);
      if(frame%72===0)console.log(`Rendered chapter ${frame/72+1}/4`);
    }
    encoder.stdin.end();const [code]=await once(encoder,'close');if(code!==0)throw new Error(log.slice(-2000));
    console.log(`Created 12-second film (${(fs.statSync(path.join(target,'aircontrol-tour.mp4')).size/1048576).toFixed(2)} MiB).`);
  }finally{await browser.close();if(encoder.exitCode===null)encoder.kill();}
})();
