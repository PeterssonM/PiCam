import { readFileSync, writeFileSync, existsSync, writeSync } from 'node:fs';
const { FAKE_DIR, PICAM_RUN } = process.env, said = PICAM_RUN + '/motion.txt';
const pictures = (f) => {
  const b = readFileSync(f), at = []; for (let i = b.indexOf('\0\0\x01'); i >= 0; i = b.indexOf('\0\0\x01', i + 3)) at.push(i);
  const out = []; let from = 0; at.forEach((x, i) => { const kind = b[x + 3] & 31, end = at[i + 1] ?? b.length; if (kind === 1 || kind === 5) { out.push(b.subarray(from, end)); from = end; } }); return out;
};
const normal = pictures(FAKE_DIR + '/cam.h264'), flash = existsSync(FAKE_DIR + '/flash.h264') ? pictures(FAKE_DIR + '/flash.h264') : null;
writeFileSync(said, ''); let read = 0, n = 0, i = 0, now = normal, due = Date.now();
process.stdout.on('error', () => process.exit()); for (const x of ['SIGTERM', 'SIGINT']) process.on(x, () => process.exit());
const waiting = [];
const next = () => {
  if (i === 0) now = flash && existsSync(PICAM_RUN + '/flash') ? flash : normal;
  const all = readFileSync(said, 'utf8'); let log = all.slice(read); read = all.length;
  if (now === flash && i === 50) log += 'Motion detected\n'; if (now === flash && i === 75) log += 'Motion stopped\n';
  writeSync(2, `${log}Viewfinder frame ${n++}\n`);
  waiting.push(now[i]); if (waiting.length > 2) process.stdout.write(waiting.shift());
  i = (i + 1) % now.length; due += existsSync(PICAM_RUN + '/dark') ? 100 : 40; setTimeout(next, Math.max(0, due - Date.now()));
};
next();
