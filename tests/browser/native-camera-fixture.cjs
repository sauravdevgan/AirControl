const fs = require('node:fs');
const path = require('node:path');

// Chromium's generated color-bar device intermittently ends tracks on this
// Windows runner. A looping Y4M file still uses native getUserMedia, native
// VideoFrames and the real processor, without depending on that generator.
const file = path.resolve(__dirname, '../../artifacts/browser-camera.y4m');
fs.mkdirSync(path.dirname(file), { recursive: true });
if (!fs.existsSync(file)) {
  const width = 640, height = 480;
  const frames = Array.from({ length: 4 }, (_, i) => Buffer.concat([
    Buffer.from('FRAME\n'),
    Buffer.alloc(width * height, 100 + i * 5),
    Buffer.alloc(width * height / 2, 128),
  ]));
  fs.writeFileSync(file, Buffer.concat([Buffer.from(`YUV4MPEG2 W${width} H${height} F20:1 Ip A1:1 C420jpeg\n`), ...frames]));
}

module.exports = {
  nativeCameraOptions: {
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-video-capture=${file}`],
    // Exercise the background behavior users get, without Playwright's usual
    // switches that disable Chrome's background throttling.
    ignoreDefaultArgs: ['--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'],
  },
};
