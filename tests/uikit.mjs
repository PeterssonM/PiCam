import { spawn, execFileSync } from 'node:child_process';
import net from 'node:net';
import { mkdtempSync, chmodSync, mkdirSync, writeFileSync, appendFileSync, rmSync, copyFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
const root = resolve(import.meta.dirname, '..'), bin = process.env.PICAM_BIN || join(root, 'target/debug/picam'), shots = process.argv[2]; mkdirSync(shots, { recursive: true });
const T = mkdtempSync(join(tmpdir(), 'picam-ui-')), data = join(T, 'data'), run = join(T, 'run'), port = 20000 + process.pid % 9000 * 2;
for (const d of [data, run, join(data, 'media'), join(data, 'thumbs')]) mkdirSync(d);
const ff = (...a) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...a]);
const enc = ['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-g', '25', '-bf', '0', '-threads', '1'];
ff('-f', 'lavfi', '-i', 'gradients=size=1296x972:rate=25:c0=0x3a4a52:c1=0x7d8a86:speed=0.02', '-t', '10', ...enc, '-x264-params', 'scenecut=0:sliced-threads=0', '-f', 'h264', join(T, 'cam.h264'));
ff('-f', 'lavfi', '-i', "color=0x404040:size=1296x972:rate=25,drawbox=c=white:t=fill:enable='between(n,50,74)'", '-t', '4', ...enc, '-x264-params', 'scenecut=0:sliced-threads=0', '-f', 'h264', join(T, 'flash.h264'));
ff('-f', 'h264', '-framerate', '25', '-i', join(T, 'cam.h264'), '-c', 'copy', join(T, 'a.mp4'));
ff('-i', join(T, 'a.mp4'), '-frames:v', '1', join(T, 'still.jpg')); ff('-i', join(T, 'still.jpg'), '-vf', 'scale=480:-2', join(T, 'th.jpg'));
const now = Date.now(), noon = new Date(); noon.setHours(0, 0, 0, 0);
const sessions = [{ seq: 1, boot: 'aaaaaaaa-1', offset_ms: noon - 86400000, source: 'phone', last_up: 80000 }, { seq: 2, boot: 'y', offset_ms: null, source: '', last_up: 4000 }, { seq: 0, boot: 'w', offset_ms: noon - 28 * 86400000, source: 'phone', last_up: 1 }];
const put = (seq, up, kind, trigger, secs, more = {}) => {
const id = `${String(seq).padStart(6, '0')}-${String(up * 1000).padStart(10, '0')}${kind === 'photo' ? 'p' : 'v'}`, f = join(data, 'media', id + (kind === 'photo' ? '.jpg' : '.mp4'));
copyFileSync(join(T, kind === 'photo' ? 'still.jpg' : 'a.mp4'), f); copyFileSync(join(T, 'th.jpg'), join(data, 'thumbs', id + '.jpg'));
writeFileSync(join(data, 'media', id + '.json'), JSON.stringify({ id, kind, trigger, up, secs, size: statSync(f).size, w: 1296, h: 972, ...more }));
};
for (const [up, secs] of [[24180, 21], [25990, 48], [29500, 190], [30200, 33], [43210, 15], [61500, 260], [62400, 40], [66000, 300]]) put(1, up, 'video', 'motion', secs, up === 43210 ? { fav: true } : up === 30200 ? { trashed: true } : {});
for (let d = 3; d < 27; d++) if (d % 6) for (let n = 0; n < (d * 7) % 11; n++) put(0, (27 - d) * 86400 + 30000 + n * 3700, 'video', 'motion', 20 + n * 9);
put(1, 45000, 'photo', 'manual', 0); put(1, 50400, 'video', 'manual', 75);
put(2, 120, 'video', 'motion', 18); put(2, 1900, 'video', 'motion', 31, { cut: true });
if (process.env.BIG) ['c9d4d8', '6d7f5a', 'e8dcc0', '3c4f66'].forEach((c, n, all) => {
  const wide = n === 3, from = (s, t) => `gradients=size=${s}:rate=25:duration=${t}:speed=0.02:c0=0x${c}:c1=0x${all[(n + 2) % 4]}`, small = (f) => ff('-i', join(T, f), '-frames:v', '1', '-vf', 'scale=480:-2', join(T, 'th.jpg'));
  const more = (photo) => { small(photo ? 'still.jpg' : 'a.mp4'); for (let k = 0; k < 12; k++) if ((k + n) % 2 > 0 === photo) put(1, 70000 + (k * 4 + n) * 60, photo ? 'photo' : 'video', 'motion', photo ? 0 : 4, photo ? { w: 3280, h: 2464 } : wide ? { w: 1920, h: 1080 } : {}); };
  ff('-f', 'lavfi', '-i', from(wide ? '1920x1080' : '1296x972', 4), ...enc, '-movflags', '+faststart', join(T, 'a.mp4')); more(false);
  ff('-f', 'lavfi', '-i', from('820x616', 1) + ',noise=alls=12,scale=3280:2464', '-frames:v', '1', '-q:v', '4', join(T, 'still.jpg')); more(true);
});
writeFileSync(join(data, 'sessions.json'), JSON.stringify(sessions));
writeFileSync(join(T, 'vcgencmd'), '#!/bin/sh\ncase "$1" in get_throttled) echo throttled=0x50000;; measure_clock) echo "frequency(48)=900000000";; measure_volts) echo volt=1.2875V;; esac\n'); chmodSync(join(T, 'vcgencmd'), 0o755);
{ let csv = 'time\n'; for (let u = 300; u < 84000; u += 300) if (u < 40000 || u > 52000) csv += `x,aaaaaaaa,${u},${(61 + 5 * Math.sin(u / 9000) + (u % 1100) / 900).toFixed(1)},${u > 20000 ? '0x50000' : '0x0'},700,6,1,0,0,0,8,${26900 - (u / 9 | 0) + (u > 60000 ? 5000 : 0)},0\n`; writeFileSync(join(T, 'health.csv'), csv); }
const wifi = { on: true, name: 'LN-TEST', password: 'abcdefghijklmnop', address: '10.42.0.1', channel: 6, phones: 1, ssh: false, home: false, cable: true, qr: ['101', '010', '101'] }, asked = [];
net.createServer((s) => s.on('data', (d) => { const q = JSON.parse(d); asked.push(q); s.end(JSON.stringify({ ok: wifi }) + '\n'); })).listen(join(run, 'helper.sock')).unref();
const env = { ...process.env, PATH: `${T}:${process.env.PATH}`, PICAM_HEALTH: join(T, 'health.csv'), PICAM_LISTEN_TLS: `127.0.0.1:${port + 1}`, PICAM_TLS: join(T, 'tls'), PICAM_CA: join(T, 'ca'), PICAM_DATA: data, PICAM_RUN: run, PICAM_AUTH: join(data, 'web/auth.json'), PICAM_HELPER: join(run, 'helper.sock'), PICAM_LISTEN: `127.0.0.1:${port}`, PICAM_CAMERA: join(root, 'tests/fakecam.sh'), FAKE_DIR: T, PICAM_BOOT: 'z', PICAM_TEXT: T, PICAM_UI: join(root, 'ui'), LD_LIBRARY_PATH: '' };
execFileSync(bin, ['make-certs'], { env });
execFileSync(bin, ['set-login', 'owner'], { env, input: 'correct horse\n' });
const procs = ['recorder', 'web'].map((w) => spawn(bin, [w], { env, stdio: 'ignore', detached: true }));
const b = await chromium.launch({ channel: 'chromium', args: ['--autoplay-policy=no-user-gesture-required', ...process.env.BIG ? ['--disable-features=OverscrollHistoryNavigation'] : []] });
const problems = [];
const ctx = await b.newContext({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 2, colorScheme: 'dark', reducedMotion: 'reduce', userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Mobile/15E148 Safari/604.1', hasTouch: true, isMobile: true, acceptDownloads: true });
await ctx.addInitScript(() => {
  let plain, brave; try { plain = localStorage.plain; brave = localStorage.brave; } catch {}
  navigator.canShare = () => !plain; if (brave) Object.defineProperty(navigator, 'brave', { value: {} });
  navigator.share = async (x) => { window.shared = { name: x.files[0].name, type: x.files[0].type, size: x.files[0].size, all: x.files.map((f) => f.name) }; }; });
const p = await ctx.newPage(); p.setDefaultTimeout(8000);
p.on('pageerror', (e) => problems.push('page error: ' + e.message));
p.on('console', (m) => m.type() === 'error' && !/401|400|ERR_CONNECTION/.test(m.text()) && !m.location().url.includes('/api/file/') && problems.push('console: ' + m.text()));
p.on('request', (r) => !r.url().startsWith(`http://127.0.0.1:${port}`) && !/^(blob|data):/.test(r.url()) && problems.push('outside request: ' + r.url()));
const shot = async (n, full = true) => {
  await p.waitForTimeout(100);
  await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const o = await p.evaluate(() => { const w = document.documentElement.clientWidth; return [...document.querySelectorAll('main *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && !e.closest('svg,.visually-hidden,.glow,.window') && !e.parentNode.matches('.back') && r.right > w + 1; }).slice(0, 3).map((e) => e.outerHTML.slice(0, 80)); });
  if (o.length) problems.push(`${n}: too wide: ${o}`);
  await p.screenshot({ path: join(shots, n + '.png'), fullPage: full });
};
const go = async (h) => { await p.evaluate((x) => { location.hash = x; }, h); await p.waitForTimeout(500); };
const step = async (n, f) => { try { await f(); console.log('  ok', n); } catch (e) { problems.push(`${n}: ${e.message.split('\n').slice(0, 3).join(' ')}`); await p.screenshot({ path: join(shots, 'fail-' + n.replace(/\W/g, '_') + '.png') }); } };
for (let i = 0; i < 40; i++) { try { await p.goto(`http://127.0.0.1:${port}/`); break; } catch { await p.waitForTimeout(200); } }
const signIn = async () => { await p.fill('#u', 'owner'); await p.fill('#p', 'correct horse'); await p.click('text=Log in'); await p.waitForSelector('nav.tabs'); };
const watch = () => p.click('.play[aria-label="Watch live"]'), pause = async () => { if (!await p.locator('.frame.peek').count()) await p.tap('.frame', { position: { x: 24, y: 48 } }); await p.waitForSelector('.frame.peek'); await p.tap('.play[aria-label="Pause"]'); await p.waitForSelector('.play[aria-label="Watch live"]'); };
const finish = async () => {
  await b.close(); for (const x of procs) try { process.kill(-x.pid, 'SIGKILL'); } catch {}
  rmSync(T, { recursive: true, force: true });
  console.log(problems.length ? 'PROBLEMS\n' + problems.join('\n') : 'ALL OK'); process.exit(problems.length ? 1 : 0);
};
export { p, ctx, step, shot, go, problems, run, data, T, port, procs, wifi, asked, signIn, watch, pause, finish, assert, appendFileSync };
