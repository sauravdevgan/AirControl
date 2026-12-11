import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { cp, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const pdfjs = dirname(require.resolve('pdfjs-dist/package.json'));
const destination = resolve(dirname(fileURLToPath(import.meta.url)), '../frontend/public/pdfjs');
await mkdir(destination, { recursive: true });
for (const folder of ['cmaps', 'standard_fonts', 'wasm']) {
  await cp(resolve(pdfjs, folder), resolve(destination, folder), { recursive: true });
}
console.log('PDF.js font, CMap and WASM assets are ready for offline reading.');
