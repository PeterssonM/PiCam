import { spawn, execFileSync, spawnSync } from 'node:child_process';
import net from 'node:net'; import tls from 'node:tls';
import { crc32, inflateRawSync } from 'node:zlib';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, unlinkSync, readdirSync, readlinkSync, statSync, cpSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os'; import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
const root = resolve(import.meta.dirname, '..'), bin = process.env.PICAM_BIN || join(root, 'target/debug/picam');
const T = mkdtempSync(join(tmpdir(), 'picam-web-')), DAY = 864e5, first = 22000 + process.pid % 500 * 20;
const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));
const wrong = [], procs = [], only = process.argv.slice(2);
const check = async (what, f) => {
  if (only.length && !only.some((x) => what.includes(x))) return;
  try { await f(); console.log('  ok', what); } catch (e) { wrong.push(what); console.log('  WRONG', what + ':', (e.message || String(e)).split('\n').slice(0, 6).join(' | ')); }
};
const soon = (p, s, what) => Promise.race([p, sleep(s).then(() => { throw Error(`${what} took more than ${s} s`); })]);
execFileSync('cc', ['-shared', '-fPIC', '-o', join(T, 'odd.so'), '-xc', '-'], { input: `
#define _GNU_SOURCE
#include <time.h>
#include <stdio.h>
#include <stdlib.h>
#include <unistd.h>
#include <sys/syscall.h>
int clock_gettime(clockid_t c, struct timespec *t) {
  int r = syscall(SYS_clock_gettime, c, t); char *p = getenv("SHIFT_FILE"); FILE *f = c == CLOCK_REALTIME && p ? fopen(p, "r") : 0; long s = 0;
  if (f) { if (fscanf(f, "%ld", &s) != 1) s = 0; fclose(f); t->tv_sec += s; }
  return r;
}
ssize_t read(int fd, void *b, size_t n) {
  ssize_t r = syscall(SYS_read, fd, b, n); char *p = getenv("SLOW_CARD");
  if (p && r >= 8192) usleep(r / atoi(p));
  return r;
}` });

let count = 0;
async function pi({ files = 0, ulimit = 0, old = false, extra = {}, prepare = () => {} } = {}) {
  const n = count++, d = join(T, 'pi' + n), run = join(d, 'run'), port = first + n * 2, asked = [], watching = new Set();
  mkdirSync(run, { recursive: true }); mkdirSync(join(d, 'media'));
  const env = { ...process.env, PICAM_DATA: d, PICAM_RUN: run, PICAM_AUTH: join(d, 'web/auth.json'), PICAM_HELPER: join(run, 'helper.sock'), PICAM_LISTEN: `0.0.0.0:${port}`, PICAM_LISTEN_TLS: `0.0.0.0:${port + 1}`, PICAM_TLS: join(d, 'tls'), PICAM_CA: join(d, 'ca'), SHIFT_FILE: join(d, 'shift'), ...extra };
  const talk = (path, f) => new Promise((r) => { const s = net.createServer((c) => { let b = ''; c.on('error', () => {}); c.on('data', (x) => { b += x; if (b.endsWith('\n')) f(JSON.parse(b), c); }); }); s.listen(path, () => r(s)); });
  const sockets = [await talk(join(run, 'recorder.sock'), (q, c) => {
    if (q.cmd === 'watch') { if (watching.size >= 12) return c.end(); watching.add(c); c.on('close', () => watching.delete(c)); const t = setInterval(() => c.write('{"x":1}\n'), 1000); c.on('close', () => clearInterval(t)); return c.write('{"x":1}\n'); }
    asked.push({ t: Date.now(), ...q }); c.end(JSON.stringify(q.cmd === 'saving' && old ? { error: 'unknown command' } : { ok: {} }) + '\n');
  }), await talk(env.PICAM_HELPER, (q, c) => { asked.push(q); if (q.cmd === 'set_clock' && !p.stuck) writeFileSync(env.SHIFT_FILE, String(Math.round((q.unix_ms - Date.now()) / 1000))); c.end('{"ok":{}}\n'); })];
  const odd = { ...env, LD_PRELOAD: join(T, 'odd.so') };
  const certs = () => execFileSync(bin, ['make-certs'], { env: odd, stdio: ['ignore', 'pipe', 'pipe'] });
  execFileSync(bin, ['set-login', 'owner'], { env, input: 'correct horse\n' }); certs();
  const names = Array.from({ length: files }, (_, i) => `000001-000000000${i + 1}v`);
  const p = { d, port, env: odd, asked, names, certs, clip: (i) => join(d, 'media', names[i] + '.mp4'), jar: '' };
  p.start = async () => {
    p.web = spawn('bash', ['-c', `${ulimit ? `ulimit -n ${ulimit};` : ''} exec "${bin}" web`], { env: odd, stdio: ['ignore', 'ignore', process.env.V ? 'inherit' : 'ignore'] }); procs.push(p.web);
    for (let i = 0; ; i++) try { return await p.http('/'); } catch { if (i > 80) throw Error('the page does not start'); await sleep(0.1); }
  };
  p.stop = () => new Promise((r) => { p.web.on('exit', r); p.web.kill('SIGKILL'); });
  p.http = (path, o = {}) => fetch(`http://127.0.0.1:${port}${path}`, { signal: AbortSignal.timeout(6000), ...o, headers: { 'x-picam': '1', cookie: p.jar, 'content-type': 'application/json', ...o.headers } });
  p.post = async (path, b) => { const r = await p.http(path, { method: 'POST', body: typeof b === 'string' ? b : JSON.stringify(b) }); return { code: r.status, r, ...(await r.json().catch(() => ({}))) }; };
  p.login = async () => { const r = await p.post('/api/login', { user: 'owner', password: 'correct horse' }); assert.equal(r.code, 200); p.jar = r.r.headers.get('set-cookie').split(';')[0]; };
  p.open = (secure = false, from = '127.0.0.1') => new Promise((r, j) => { const o = { port: port + secure, host: '127.0.0.1', localAddress: from, rejectUnauthorized: false }, s = secure ? tls.connect(o, () => r(s)) : net.connect(o, () => r(s)); s.on('error', (e) => { s.why = e.code; j(e); }); s.on('close', () => { s.gone = Date.now(); }); });
  p.ask = (path, more = '') => `GET ${path} HTTP/1.1\r\nHost: x\r\nCookie: ${p.jar}\r\n${more}\r\n`;
  p.from = async (address, password) => { const s = await p.open(false, address), b = JSON.stringify({ user: 'owner', password }); s.write(`POST /api/login HTTP/1.1\r\nHost: x\r\nx-picam: 1\r\nconnection: close\r\ncontent-type: application/json\r\ncontent-length: ${b.length}\r\n\r\n${b}`); let r = ''; s.on('data', (x) => { r += x; }); await gone(s, 40); return r.slice(9, 12); };
  p.end = async () => { await p.stop(); sockets.forEach((s) => s.close()); };
  prepare(p); await p.start(); return p;
}
const gone = (s, secs) => soon(new Promise((r) => { if (s.gone) r(); s.on('close', r); s.resume(); }), secs, 'closing');
const receive = (s, { rate = 0, pause = 0 } = {}) => new Promise((done, bad) => {
  let head = '', want = -1, got = 0, paused = false; const all = [], from = Date.now(); s.gaps = []; let last = from;
  s.on('close', () => got !== want && bad(Error(`cut off after ${got} of ${want}`)));
  s.on('data', (x) => {
    if (Date.now() - last > 400) s.gaps.push([got, Date.now() - last]); last = Date.now();
    if (want < 0) { head += x.toString('latin1'); const i = head.indexOf('\r\n\r\n'); if (i < 0) return; want = +/content-length: (\d+)/i.exec(head)[1]; x = Buffer.from(head.slice(i + 4), 'latin1'); }
    got += x.length; all.push(x); if (got >= want) return done({ head, body: Buffer.concat(all), secs: (Date.now() - from) / 1000 });
    const wait = !paused && pause && got > 1e6 ? (paused = true, pause * 1000) : rate ? got / rate - (Date.now() - from) : 0;
    if (wait > 5) { s.pause(); setTimeout(() => { last = Date.now(); s.resume(); }, wait); }
  });
});
function unzip(b) {
  const end = b.length - 22, out = {}; assert.equal(b.readUInt32LE(end), 0x06054b50, 'the end of the zip file'); let at = b.readUInt32LE(end + 16);
  for (let i = 0; i < b.readUInt16LE(end + 10); i++) {
    assert.equal(b.readUInt32LE(at), 0x02014b50); const local = b.readUInt32LE(at + 42), n = b.readUInt16LE(at + 28), size = b.readUInt32LE(at + 20);
    assert.ok(b.subarray(at + 8, at + 30).equals(b.subarray(local + 6, local + 28)), 'both lists agree'); assert.equal(b.readUInt32LE(local), 0x04034b50);
    const name = b.toString('utf8', at + 46, at + 46 + n), inside = b.subarray(local + 30 + n, local + 30 + n + size), data = b.readUInt16LE(at + 10) ? inflateRawSync(inside) : inside;
    assert.equal(data.length, b.readUInt32LE(at + 24)); assert.equal(crc32(data), b.readUInt32LE(at + 16)); out[name] = data; at += 46 + n;
  }
  return out;
}
const zip = async (p, names = p.names) => (await p.post('/api/zip', { name: 'a.zip', files: names.map((n) => ({ id: n, name: n.slice(-3) + '.mp4', stamp: 0 })) })).id;
const fill = (p, mb) => p.names.forEach((_, i) => writeFileSync(p.clip(i), Buffer.alloc(mb * 1e6, 65 + i)));

const parts = {
  async idle() {
    const p = await pi(); const c = []; for (const secure of [false, true]) for (const text of ['', 'GET / HTTP/1.1\r\nHost: x\r\n', p.ask('/icon.png')]) { const s = await p.open(secure); s.on('error', () => {}); s.write(text); c.push(s); }
    const half = await p.open(); half.on('error', () => {}); half.write('POST /api/login HTTP/1.1\r\nHost: x\r\nx-picam: 1\r\ncontent-type: application/json\r\ncontent-length: 500\r\n\r\n{');
    const quiet = await p.open(true).then((s) => s, () => null);
    await sleep(1); await check('keepalive is on', async () => { const list = execFileSync('ss', ['-tnoH', 'state', 'established', `( sport = :${p.port} or sport = :${p.port + 1} )`]).toString().trim().split('\n'); assert.ok(list.length > 5 && list.every((x) => x.includes('timer:(keepalive')), list.join(' | ')); });
    await check('idle and half sent requests are closed on both ports', () => Promise.all([...c, half, quiet].map((s) => gone(s, 34)))); [...c, half, quiet].forEach((s) => s.destroy()); await p.end();
  },
  async crowd() {
    const p = await pi({ ulimit: 128 }), c = await Promise.all(Array.from({ length: 140 }, () => p.open().then((s) => { s.on('error', () => {}); s.write(p.ask('/')); s.resume(); return s; }, () => null)));
    await check('many idle visitors block the page for half a minute at most', async () => { const from = Date.now(), s = await p.open(); s.on('error', () => {}); s.write(p.ask('/')); await soon(new Promise((r) => s.once('data', r)), 36, 'the page'); s.destroy(); console.log('    blocked for', Math.round((Date.now() - from) / 1000), 's with 128 files'); });
    c.forEach((s) => s?.destroy()); await p.end();
  },
  async long() {
    const p = await pi({ files: 1 }); fill(p, 45); mkdirSync(join(p.d, 'run/live/1'), { recursive: true }); writeFileSync(join(p.d, 'run/live/1/7.m4s'), Buffer.alloc(3e5)); await p.login();
    await Promise.all([false, true].flatMap((secure) => { const where = secure ? ' (https)' : '', get = async (path, o) => { const s = await p.open(secure); s.write(p.ask(path)); return receive(s, o); }; return [
      check('a slow download is not cut off' + where, async () => { const r = await get(`/media/${p.names[0]}.mp4?save=a.mp4`, { rate: 700 }); assert.ok(r.secs > 60, 'took ' + r.secs); assert.equal(r.body.length, 45e6); }),
      check('a video that is paused for 50 s goes on' + where, async () => { const r = await get(`/media/${p.names[0]}.mp4`, { pause: 50 }); assert.ok(r.secs > 49); assert.equal(r.body.length, 45e6); }),
      check('the status stream stays open' + where, async () => { const s = await p.open(secure); let n = 0; s.on('data', (x) => { n += x.toString().split('data:').length - 1; }); s.write(p.ask('/api/stream')); await sleep(70); assert.ok(!s.gone && n > 60, `${n} messages`); s.destroy(); }),
      check('live video over one connection' + where, async () => { const s = await p.open(secure); s.on('error', () => {}); for (let i = 0; i < 35; i++) { let n = 0; const f = (x) => { n += x.length; }; s.on('data', f); s.write(p.ask('/live/1/7.m4s')); await sleep(2); s.off('data', f); assert.ok(n > 3e5 && !s.gone, 'cut off'); } s.destroy(); }),
    ]; })); await p.end();
  },
  async zips() {
    const p = await pi({ files: 3 }), late = p.names[2]; fill(p, 21); await p.login();
    await check('the recorder is told what a zip still needs', async () => {
      const s = await p.open(); s.write(p.ask('/api/zip/' + await zip(p))); const r = await receive(s, { rate: 850 }); assert.equal(Object.keys(unzip(r.body)).length, 3); assert.ok(r.secs > 65);
      const told = p.asked.filter((q) => q.cmd === 'saving'); assert.equal(told.length, 2, told.length + ' times'); assert.deepEqual(told[0].ids, p.names); assert.ok(told[1].t - told[0].t < 62e3); assert.ok(told[1].ids.length && told[1].ids.length < 3 && told[1].ids.at(-1) === late, 'still ' + told[1].ids);
      await sleep(1); assert.equal((await p.post('/api/saving', {})).n, 0);
    }); await p.end();
  },
  async gone() {
    const p = await pi({ files: 4, old: true }); fill(p, 3); await p.login();
    await check('a clip that disappears does not break the zip', async () => {
      const id = await zip(p); unlinkSync(p.clip(1)); writeFileSync(p.clip(3), 'short'); const s = await p.open(); s.write(p.ask('/api/zip/' + id)); const r = unzip((await receive(s)).body);
      assert.deepEqual(Object.keys(r), ['01v.mp4', '02v.txt', '03v.mp4', '04v.txt']); assert.match(r['02v.txt'].toString(), /^This recording was deleted/); assert.ok(r['03v.mp4'].equals(Buffer.alloc(3e6, 67)));
    }); await p.end();
  },
  async silence() {
    const p = await pi({ files: 2, extra: { SLOW_CARD: '20' } }); fill(p, 100); await p.login();
    await check('no silence between the files of a zip', async () => {
      const s = await p.open(); s.write(p.ask('/api/zip/' + await zip(p))); await receive(s, { rate: 12000 }); const at = s.gaps.map(([n, ms]) => `${(ms / 1000).toFixed(1)} s after ${Math.round(n / 1e6)} MB`); console.log('    100 MB files, card at 20 MB/s, nothing sent for:', at.join(', '));
      assert.ok(!s.gaps.some(([n, ms]) => n > 50e6 && ms > 1000), at.join(', '));
    }); await p.end();
  },
  async certs() {
    const p = await pi(), f = (n) => join(p.d, n), ca = readFileSync(f('tls/ca.crt'), 'utf8'), read = (n) => readFileSync(f(n), 'utf8'), a = JSON.parse(readFileSync(p.env.PICAM_AUTH)); a.https_only = true;
    const good = () => new Promise((r) => { const s = tls.connect({ port: p.port + 1, host: '127.0.0.1', ca, checkServerIdentity: (h, c) => c.subjectaltname === 'IP Address:10.42.0.1' ? undefined : Error('name') }, () => { s.destroy(); r(true); }); s.on('error', () => r(false)); });
    const seen = async () => { const s = await p.open(); s.write('GET / HTTP/1.1\r\nHost: 10.42.0.1\r\nConnection: close\r\n\r\n'); let b = ''; s.on('data', (x) => { b += x; }); await gone(s, 5); return b.slice(9, 12); };
    const again = async (certs = true) => { await p.stop(); writeFileSync(p.env.PICAM_AUTH, JSON.stringify(a)); if (certs) p.certs(); await p.start(); };
    await again(); await check('always the secure page: sent on', async () => { assert.equal(await seen(), '307'); assert.ok(await good()); });
    const keep = read('tls/cert.pem'), damaged = keep.slice(0, 200) + (keep[200] === 'A' ? 'B' : 'A') + keep.slice(201);
    await check('a certificate that works is kept', () => { p.certs(); assert.equal(read('tls/cert.pem'), keep); });
    await check('no way to https: the page stays on http', async () => { writeFileSync(f('tls/cert.pem'), ''); await again(false); assert.equal(await seen(), '200'); });
    for (const [what, files] of [['empty certificate', { 'tls/cert.pem': '' }], ['one wrong letter', { 'tls/cert.pem': damaged }], ['empty key', { 'tls/key.pem': '' }], ['lost list', { 'tls/made.json': '' }], ['lost CA file', { 'ca/ca.pem': '', 'tls/cert.pem': '' }], ['lost CA name', { 'ca/name': '', 'tls/cert.pem': '' }], ['wrong CA name', { 'ca/name': 'Picam 000000', 'tls/cert.pem': '' }], ['damaged copy of the CA', { 'tls/ca.crt': 'x', 'tls/cert.pem': '' }]])
      await check(`certificate, ${what}: https again, same CA`, async () => { for (const [n, t] of Object.entries(files)) writeFileSync(f(n), t); await again(); assert.ok(await good(), 'the phone does not trust it'); assert.equal(await seen(), '307'); assert.equal(read('tls/ca.crt'), ca); assert.equal(read('ca/ca.pem'), ca); });
    await check('a damaged CA key does not end a page that works', () => { const k = read('ca/key.pem'), c = read('tls/cert.pem'); writeFileSync(f('ca/key.pem'), 'x'); p.certs(); assert.equal(read('tls/cert.pem'), c); assert.equal(read('ca/ca.pem'), ca); writeFileSync(f('ca/key.pem'), k); });
    await check('a certificate from the future is made anew', async () => { writeFileSync(f('tls/cert.pem'), ''); writeFileSync(p.env.SHIFT_FILE, String(3 * 365 * 86400)); p.certs(); const c = read('tls/cert.pem'); writeFileSync(p.env.SHIFT_FILE, '0'); await again(); assert.notEqual(read('tls/cert.pem'), c); assert.ok(await good()); });
    await check('a clock at 1970 gives a certificate that works today', async () => { writeFileSync(f('tls/cert.pem'), ''); writeFileSync(p.env.SHIFT_FILE, String(-Math.floor(Date.now() / 1000) + 100)); p.certs(); writeFileSync(p.env.SHIFT_FILE, '0'); await p.stop(); await p.start(); assert.ok(await good()); });
    await check('without anything left a new CA is made', async () => { for (const n of ['ca/key.pem', 'ca/ca.pem', 'ca/name', 'tls/ca.crt', 'tls/cert.pem']) writeFileSync(f(n), ''); await again(); assert.equal(await seen(), '307'); assert.notEqual(read('tls/ca.crt'), ca); });
    await p.end();
  },
  async clock() {
    const p = await pi({ prepare: (p) => writeFileSync(p.env.SHIFT_FILE, String(-40 * 86400)) });
    await check('the first login after a long time without power stays', async () => {
      await p.login(); const s = await p.open(); let b = ''; s.on('data', (x) => { b += x; }); s.write(p.ask('/api/stream')); await sleep(1);
      assert.equal((await p.post('/api/time', { unix_ms: Date.now(), source: 'phone' })).code, 200); assert.equal((await p.post('/api/saving', {})).code, 200); await sleep(2); assert.ok(!b.includes('event: out'), 'the open page was logged out'); s.destroy();
      const t = JSON.parse(readFileSync(p.env.PICAM_AUTH)).tokens; assert.ok(Math.abs(t[0].used - Date.now()) < 1e4);
    });
    await check('a date by hand never logs out', async () => {
      const day = async (to) => { assert.equal((await p.post('/api/time', { unix_ms: to, source: 'manual' })).code, 200); assert.equal((await p.post('/api/saving', {})).code, 200); };
      await day(Date.now() - 200 * DAY); await day(Date.now() + 200 * DAY); await day(Date.now()); p.stuck = true; await day(Date.now() - 200 * DAY); await day(Date.now() + 200 * DAY); await day(Date.now());
    }); await p.end();
  },
  async guess() {
    const p = await pi(), from = p.from;
    await check('wrong guesses lock out only the guesser', async () => {
      const c = []; for (let i = 0; i < 7; i++) c.push(await from('127.0.0.2', 'nope')); assert.deepEqual(c, ['401', '401', '401', '401', '401', '429', '429']); assert.equal(await from('127.0.0.3', 'correct horse'), '200'); assert.equal(await from('127.0.0.2', 'correct horse'), '429');
    });
    await check('guessing from many addresses is slow too', async () => { let n = 0; for (let i = 10; i < 50; i++) n += await from('127.0.0.' + i, 'nope') === '401'; assert.ok(n < 25, n + ' tries went through'); });
    await p.end();
  },
  async memory() {
    const p = await pi(), used = () => +/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${p.web.pid}/status`))[1] / 1024;
    await check('half sent logins do not fill the memory', async () => {
      const a = used(), c = await Promise.all(Array.from({ length: 100 }, () => p.open())); c.forEach((s) => { s.on('error', () => {}); s.resume(); s.write('POST /api/login HTTP/1.1\r\nHost: x\r\nx-picam: 1\r\ncontent-type: application/json\r\ncontent-length: 1040000\r\n\r\n' + 'x'.repeat(1030000)); }); await sleep(4);
      const b = used(); c.forEach((s) => s.destroy()); assert.ok(b - a < 25, `${a.toFixed(0)} to ${b.toFixed(0)} MB`); assert.equal((await p.post('/api/login', { user: 'x'.repeat(5000), password: 'x' })).code, 413);
    });
    await check('many logins at once do not fill the memory', async () => { let most = 0; const t = setInterval(() => { most = Math.max(most, used()); }, 5), a = used(); const codes = await Promise.all(Array.from({ length: 15 }, (_, i) => p.from('127.0.1.' + i, 'y'))); assert.ok(codes.every((c) => c === '401'), codes.join()); clearInterval(t); assert.ok(most - a < 45, `${a.toFixed(0)} to ${most.toFixed(0)} MB`); });
    await check('strange requests get an answer', async () => { await sleep(6); await p.login(); for (const [path, b] of [['/api/network', '[1]'], ['/api/network', '"x"'], ['/api/network', '3']]) assert.equal((await p.post(path, b).catch((e) => ({ code: e.cause?.code }))).code, 400, path + ' ' + b); });
    await p.end();
  },
  async handshakes() {
    const p = await pi(), c = []; let on = true; const hold = (async () => { while (on) { for (let i = 0; i < 40; i++) c.push(net.connect(p.port + 1, '127.0.0.1').on('error', () => {})); await sleep(4); } })(); await sleep(1);
    await check('silent visitors do not block https', async () => { for (let i = 0; i < 3; i++) { const s = await soon(p.open(true), 2, 'https'); s.on('error', () => {}); s.destroy(); await sleep(1); } }); on = false; await hold; c.forEach((s) => s.destroy()); await p.end();
  },
  async watchers() {
    const p = await pi(); await p.login(); const c = []; for (let i = 0; i < 13; i++) { const s = await p.open(); s.b = ''; s.on('data', (x) => { s.b += x; }); s.write(p.ask('/api/stream')); c.push(s); if (i === 11) await sleep(1); } await sleep(1);
    await check('one page too many hears the real reason', () => { assert.match(c[12].b, /event: down\r?\ndata: Too many pages/); assert.ok(!c[0].b.includes('down')); }); c.forEach((s) => s.destroy()); await p.end();
  },
  async install() {
    const d = join(T, 'install'), src = join(d, 'repo'), pi = join(d, 'pi'), tools = join(d, 'tools'); for (const x of ['camera', 'target/aarch64-unknown-linux-musl/release']) mkdirSync(join(src, x), { recursive: true }); for (const x of ['local/bin', 'system/system', 'boot', 'home', 'net']) mkdirSync(join(pi, x), { recursive: true });
    cpSync(join(root, 'deploy'), join(src, 'deploy'), { recursive: true }); cpSync(join(root, 'src'), join(src, 'src'), { recursive: true }); mkdirSync(tools);
    const tool = (n, t) => { writeFileSync(n, '#!/bin/bash\n' + t + '\n'); chmodSync(n, 0o755); }; tool(join(src, 'camera/build.sh'), ''); writeFileSync(join(pi, 'boot/dietpi.txt'), '');
    for (const n of ['cargo', 'getent', 'id', 'groupadd', 'useradd']) tool(join(tools, n), 'exit 0'); tool(join(tools, 'systemctl'), `echo "$*" >> ${d}/log`); tool(join(tools, 'ssh'), 'eval "${@: -1}"');
    const run = (program, text, wlan) => { writeFileSync(join(src, 'target/aarch64-unknown-linux-musl/release/picam'), program); writeFileSync(join(src, 'target/picam-text.so'), text); writeFileSync(join(d, 'log'), ''); rmSync(join(pi, 'net'), { recursive: true }); mkdirSync(join(pi, wlan ? 'net/wlan0' : 'net'), { recursive: true });
      const r = spawnSync('unshare', ['-Urm', 'bash', '-c', `set -e; mount --bind ${pi}/local /usr/local; mount --bind ${pi}/system /etc/systemd; mount --bind ${pi}/boot /boot; mount --bind ${pi}/home /root; mount --bind ${pi}/net /sys/class/net; cd ${src}; PATH=${tools}:/usr/bin:/usr/sbin:/bin; deploy/install.sh root@pi`], { encoding: 'utf8' }); return { code: r.status, said: r.stdout + r.stderr, log: readFileSync(join(d, 'log'), 'utf8') }; };
    const has = (f) => { try { return readFileSync(join(pi, 'local', f), 'utf8'); } catch { return null; } };
    await check('the installer keeps a way back, also when run twice', () => {
      let r = run('one', 'text one', true); assert.equal(r.code, 0, r.said); assert.equal(has('bin/picam'), 'one'); assert.equal(has('bin/picam.previous'), null); assert.match(r.log, /restart picam-wifi/);
      run('two', 'text two', true); r = run('two', 'text two', true); assert.equal(r.code, 0, r.said); assert.equal(has('bin/picam'), 'two'); assert.equal(has('bin/picam.previous'), 'one'); assert.equal(has('lib/picam/picam-text.so'), 'text two'); assert.equal(has('lib/picam-text.previous'), 'text one'); assert.equal(statSync(join(pi, 'local/bin/picam')).mode & 0o777, 0o755); assert.doesNotMatch(r.log, /restart picam-wifi/, 'the Wi-Fi is left alone');
    });
    await check('the installer says when there is no Wi-Fi', () => { const r = run('three', 'text three', false); assert.equal(has('bin/picam'), 'three'); assert.match(r.said, /no wlan0/); assert.notEqual(r.code, 0); });
  },
  async units() {
    const d = join(T, 'units'), at = join(d, 'etc/systemd/system'); cpSync(join(root, 'deploy'), at, { recursive: true });
    await check('the Wi-Fi starts again when its device comes back', () => { execFileSync('systemctl', ['--root', d, 'enable', 'picam-wifi.service'], { stdio: 'pipe' }); for (const x of ['multi-user.target', 'sys-subsystem-net-devices-wlan0.device']) assert.ok(readdirSync(at).includes(x + '.wants') && readlinkSync(join(at, x + '.wants/picam-wifi.service')), x); });
    await check('files and memory in the services', () => { const u = (n) => readFileSync(join(at, n), 'utf8'); assert.match(u('picam-web.service'), /^LimitNOFILE=8192$/m); assert.match(u('picam-web.service'), /^OOMScoreAdjust=500$/m); assert.match(u('picam-recorder.service'), /^OOMScoreAdjust=-500$/m); });
  },
};
try {
  await Promise.all(Object.entries(parts).filter(([n]) => !process.env.PART || process.env.PART.split(',').includes(n)).map(([n, f]) => f().catch((e) => { wrong.push(n); console.log('  WRONG', n + ':', e.message); })));
  console.log(wrong.length ? `FAILED: ${wrong.length}` : 'ALL OK'); process.exitCode = wrong.length ? 1 : 0;
} finally { for (const p of procs) p.kill('SIGKILL'); process.env.KEEP ? console.log(T) : rmSync(T, { recursive: true, force: true }); }
process.exit();
