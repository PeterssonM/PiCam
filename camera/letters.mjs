import { readFileSync, writeFileSync } from 'node:fs'; import { chromium } from 'playwright'; import { join } from 'node:path';
const WIDE = 40, TALL = 80;
const b = await chromium.launch({ channel: 'chromium' }), p = await b.newPage(), font = readFileSync(join(import.meta.dirname, '../ui/fonts/mono.woff2')).toString('base64');
const r = await p.evaluate(async ({ font, WIDE, TALL }) => {
  const f = new FontFace('mono', `url(data:font/woff2;base64,${font})`); await f.load(); document.fonts.add(f);
  const c = Object.assign(document.createElement('canvas'), { width: WIDE, height: TALL }), g = c.getContext('2d', { willReadFrequently: true }), out = []; g.font = '64px mono'; const wide = g.measureText('0').width; g.fillStyle = '#fff';
  for (const x of [...Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)), '×']) { g.clearRect(0, 0, WIDE, TALL); g.save(); g.scale(WIDE / wide, 1); g.fillText(x, 0, 60); g.restore(); const d = g.getImageData(0, 0, WIDE, TALL).data; for (let k = 3; k < d.length; k += 4) out.push(d[k]); }
  return { wide, out };
}, { font, WIDE, TALL });
console.log('one letter is', r.wide, 'wide'); writeFileSync(join(import.meta.dirname, 'letters.bin'), Buffer.from(r.out)); await b.close();
