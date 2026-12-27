import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
const out = process.argv[2]; mkdirSync(out, { recursive: true });
const [url, user, password] = readFileSync(new URL('../secrets/login.txt', import.meta.url), 'utf8').trim().split('\n').map((l) => l.slice(l.indexOf(': ') + 2));
let jar = ''; const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));
const http = (p, o = {}) => fetch(url + p, { ...o, headers: { 'x-picam': '1', cookie: jar, 'content-type': 'application/json' } });
const post = async (p, b) => { const r = await http(p, { method: 'POST', body: JSON.stringify(b) }); const v = await r.json(); if (!r.ok) throw Error(p + ' ' + v.error); return p === '/api/login' ? r : v; };
const cmd = (c, m) => post('/api/cmd', { cmd: c, ...m });
const until = async (n, f, s = 30) => { const t = Date.now(); for (;;) { const v = await f().catch(() => null); if (v) return [v, (Date.now() - t) / 1000]; if (Date.now() - t > s * 1000) throw Error('timeout ' + n); await sleep(0.25); } };
jar = (await post('/api/login', { user, password })).headers.get('set-cookie').split(';')[0];
const ready = () => until('live', async () => { await cmd('live'); const s = await cmd('status'); return s.camera.ok && s.camera.live_ready && s; });
const grab = async (i, n) => writeFileSync(join(out, n), Buffer.from(await (await http(`/media/${i.id}.${i.kind === 'photo' ? 'jpg' : 'mp4'}`)).arrayBuffer()));
const find = (n, f) => until(n, async () => (await cmd('list')).items.find(f));
const probe = (f) => { const err = execFileSync('sh', ['-c', `ffmpeg -nostdin -v error -i "${f}" -f null - 2>&1 || true`]).toString(); const p = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-show_entries', 'stream=nb_read_frames,width,height:format=duration,bit_rate', '-of', 'json', f])); return `${p.streams[0].width}x${p.streams[0].height} ${(p.streams[0].nb_read_frames / p.format.duration).toFixed(1)} fps, ${(+p.format.duration).toFixed(1)} s, ${(p.format.bit_rate / 1e6).toFixed(1)} Mbit/s, errors: ${err.trim().slice(0, 150) || 'none'}`; };
const record = async (n, secs) => { const known = new Set((await cmd('list')).items.map((i) => i.id)); await cmd('record', { on: true }); await sleep(secs); await cmd('record', { on: false }); const [i] = await find('clip', (x) => !known.has(x.id) && x.kind === 'video' && x.trigger === 'manual'); await grab(i, n); return probe(join(out, n)); };
const [st] = await ready(); const l = `/live/${st.camera.live}/`, m = await (await http(l + 'live.m3u8')).text();
const parts = await Promise.all(['init.mp4', ...m.match(/\d+\.m4s/g)].map(async (x) => Buffer.from(await (await http(l + x)).arrayBuffer()))); writeFileSync(join(out, 'live.mp4'), Buffer.concat(parts));
console.log('live      ', probe(join(out, 'live.mp4'))); console.log(m.split('\n').slice(0, 7).join(' '));
if (process.argv[3]) {
  const { settings } = await cmd('get_settings');
  for (const preset of process.argv[3].split(',')) { await cmd('set_settings', { settings: { ...settings, camera: { ...settings.camera, preset } } }); await sleep(1); const [s, t] = await ready(); const r = await record(preset + '.mp4', 6); const h = (await cmd('status')).health; console.log(preset.padEnd(11), r, `back after ${t.toFixed(1)} s, ${h.temp} C, power ${h.throttled}`); }
  await cmd('set_settings', { settings }); await sleep(1); await ready();
} else {
  console.log('clip      ', await record('clip.mp4', 8));
  const { id } = await cmd('photo'); const [p, t] = await find('photo', (i) => i.id === id && i.thumb); await grab(p, 'photo.jpg'); console.log('photo     ', `${p.w}x${p.h}, ${p.size} bytes, ready after ${t.toFixed(1)} s`);
  const g = (await cmd('status')).camera.live; await cmd('full_photo'); const [f] = await find('full', (i) => i.w === 3280 && i.thumb); await grab(f, 'full.jpg'); const [, back] = await until('back', async () => { const s = await cmd('status'); return s.camera.live > g && s.camera.ok; }); console.log('full photo', `${f.size} bytes`);
}
const s = await cmd('status'); console.log(JSON.stringify({ time: s.time_source, up: s.up | 0, disk: s.disk, health: s.health, fps: s.camera.fps }));
await http('/api/logout', { method: 'POST' });
