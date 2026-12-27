import { spawn, execFileSync } from 'node:child_process';
import https from 'node:https';
import { crc32 } from 'node:zlib';
import { mkdtempSync, mkdirSync, writeFileSync, appendFileSync, readdirSync, existsSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
const root = resolve(import.meta.dirname, '..'), bin = process.env.PICAM_BIN || join(root, 'target/debug/picam');
const T = mkdtempSync(join(tmpdir(), 'picam-e2e-')), data = join(T, 'data'), run = join(T, 'run'), port = 18000 + process.pid % 2000;
mkdirSync(data); mkdirSync(run);
execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=1296x972:rate=25', '-t', '10', '-c:v', 'libx264', '-preset', 'ultrafast', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-g', '25', '-bf', '0', '-x264-params', 'scenecut=0:slices=1:sliced-threads=0', '-threads', '1', '-f', 'h264', join(T, 'cam.h264')]);
execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=3280x2464', '-frames:v', '1', join(T, 'still.jpg')]);
const env = { ...process.env, PICAM_DATA: data, PICAM_RUN: run, PICAM_AUTH: join(data, 'web/auth.json'), PICAM_HELPER: join(run, 'none'), PICAM_LISTEN: `127.0.0.1:${port}`, PICAM_LISTEN_TLS: `127.0.0.1:${port + 1}`, PICAM_TLS: join(T, 'tls'), PICAM_CA: join(T, 'ca'), PICAM_HEALTH: join(T, 'health.csv'), PICAM_CAMERA: join(root, 'tests/fakecam.sh'), FAKE_DIR: T, FAKE_BAD_PRESET: '640', PICAM_TEXT: T, PICAM_BOOT: 'one' };
execFileSync(bin, ['make-certs'], { env });
execFileSync(bin, ['set-login', 'owner'], { env, input: 'correct horse\n' });
writeFileSync(join(T, 'picam-text.so'), '');
const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));
const start = (what, extra = {}) => spawn(bin, [what], { env: { ...env, ...extra }, stdio: ['ignore', 'ignore', process.env.V ? 'inherit' : 'ignore'], detached: true });
const kill9 = (p) => new Promise((r) => { p.on('exit', r); process.kill(-p.pid, 'SIGKILL'); });
let jar = '';
const http = (p, o = {}) => fetch(`http://127.0.0.1:${port}${p}`, { ...o, headers: { 'x-picam': '1', cookie: jar, 'content-type': 'application/json', ...o.headers } });
const post = async (p, b) => { const r = await http(p, { method: 'POST', body: JSON.stringify(b) }); return { code: r.status, r, ...(await r.json()) }; };
const cmd = (c, b = {}) => post('/api/cmd', { cmd: c, ...b });
const until = async (what, f, s = 20) => { const e = Date.now() + s * 1000; for (;;) { const v = await f().catch(() => null); if (v) return v; if (Date.now() > e) throw Error('timeout: ' + what); await sleep(0.2); } };
const move = (on) => appendFileSync(join(run, 'motion.txt'), on ? 'Motion detected\n' : 'Motion stopped\n');
const ok = (m) => console.log('  ok', m);
const probe = (f) => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-show_entries', 'stream=nb_read_frames,width,profile:format=duration', '-of', 'json', f]));
const clean = (f) => assert.equal(execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-i', f, '-f', 'null', '-'], { stdio: ['ignore', 'pipe', 'pipe'] }).toString(), '');
let rec = start('recorder'), web = start('web');
try {
  await until('web', async () => (await http('/')).ok);
  for (const p of ['/media/000001-0000000001v.mp4', '/live/1/live.m3u8', '/thumb/000001-0000000001v.jpg']) assert.equal((await http(p)).status, 401);
  assert.equal((await cmd('status')).code, 401);
  assert.equal((await post('/api/login', { user: 'owner', password: 'nope' })).code, 401);
  let r = await http('/api/login', { method: 'POST', headers: { 'x-picam': '' , 'content-type': 'application/json' }, body: '{}' });
  r = await fetch(`http://127.0.0.1:${port}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"user":"owner","password":"correct horse"}' });
  assert.equal(r.status, 403, 'other sites are refused');
  r = await post('/api/login', { user: 'Owner', password: 'correct horse' });
  assert.equal(r.code, 200); jar = r.r.headers.get('set-cookie').split(';')[0]; ok('login');

  let st = await until('camera', async () => { const s = await cmd('status'); return s.camera?.ok && s; });
  assert.equal(st.camera.live_ready, false, 'no live video before someone asks');
  const seen = []; {
    const c = new AbortController(), r = await http('/api/stream', { signal: c.signal }); let text = '';
    (async () => { try { for await (const x of r.body) { text += new TextDecoder().decode(x); let k; while ((k = text.indexOf('\n\n')) >= 0) { seen.push([Date.now(), text.slice(0, k)]); text = text.slice(k + 2); } } } catch {} })();
    await until('first message', async () => seen.length); const n = seen.length, t = Date.now(); await cmd('arm', { on: false, mins: 60 });
    const m = await until('change arrives', async () => seen.slice(n).find((x) => x[1].includes('"paused":true')), 3); assert.ok(m[0] - t < 600, 'took ' + (m[0] - t));
    const d = JSON.parse(m[1].slice(6)).detect; assert.ok(Math.abs(d.back_in - 3600) < 3); assert.ok(d.off_for < 3); await sleep(6); assert.ok(seen.length < n + 6, 'too many messages: ' + (seen.length - n)); c.abort(); ok('status arrives by itself');
  }
  assert.equal((await fetch(`http://127.0.0.1:${port}/api/stream`)).status, 401);
  const asked = Date.now(); await cmd('live'); st = await until('live', async () => { const s = await cmd('status'); return s.camera?.live_ready && s; }); assert.ok(Date.now() - asked < 2500, 'live after ' + (Date.now() - asked));
  assert.equal(st.detect.armed, false);
  const live = `/live/${st.camera.live}/`, list = await (await http(live + 'live.m3u8')).text();
  { const d = [...list.matchAll(/DATE-TIME:(\S+)/g)].map((x) => (Date.parse(x[1]) - Date.UTC(2020, 0, 1)) / 1000), up = (await cmd('status')).up, day = Math.floor(up / 86400); if (day < 28) assert.ok(d.length >= 2 && up - d.at(-1) < 6 && up > d.at(-1), 'the stream carries the time of the Pi'); }
  const parts = ['init.mp4', ...list.match(/\d+\.m4s/g)];
  writeFileSync(join(T, 'live.mp4'), Buffer.concat(await Promise.all(parts.map(async (p) => Buffer.from(await (await http(live + p)).arrayBuffer())))));
  clean(join(T, 'live.mp4')); assert.ok(probe(join(T, 'live.mp4')).streams[0].nb_read_frames >= 50);
  await until('live stops by itself', async () => !(await cmd('status')).camera.live_ready, 20); ok('live video, only while someone watches');
  await cmd('arm', { on: true });

  const base = (await cmd('get_settings')).settings;
  base.recording = { ...base.recording, still_secs: 3, pre_secs: 3 };
  assert.equal((await cmd('set_settings', { settings: base })).camera_restarts, false);
  assert.equal((await cmd('set_settings', { settings: { ...base, camera: { ...base.camera, awb: 'x' } } })).code, 400);
  await cmd('arm', { on: true }); await sleep(3);
  move(true); await until('recording', async () => (await cmd('status')).recording); await sleep(2); move(false);
  let it = await until('clip', async () => (await cmd('list')).items.find((i) => i.thumb), 15);
  let f = join(data, 'media', it.id + '.mp4'); clean(f);
  assert.equal(it.trigger, 'motion'); assert.ok(it.secs > 7.5 && it.secs < 10.5, 'clip length ' + it.secs); assert.equal(it.at, null);
  assert.ok(Math.abs(probe(f).format.duration - it.secs) < 0.1); ok(`motion clip with pre-recording (${it.secs.toFixed(1)} s)`);

  r = await http(`/media/${it.id}.mp4?save=a"b/../c.mp4`, { headers: { range: 'bytes=10-19' } });
  assert.equal(r.status, 206); assert.equal((await r.arrayBuffer()).byteLength, 10); assert.equal(r.headers.get('content-disposition'), 'attachment; filename="ab..c.mp4"');
  assert.equal((await http(`/media/${it.id}.mp4`, { headers: { range: 'bytes=-5' } })).headers.get('content-length'), '5');
  assert.equal((await http(`/media/${it.id}.mp4`, { headers: { range: 'bytes=999999999-' } })).status, 416);
  const about = await (await http(`/api/file/${it.id}`)).json(); assert.equal(about.pictures, +probe(join(data, 'media', it.id + '.mp4')).streams[0].nb_read_frames); assert.equal(about.coding, 'H.264'); assert.ok(probe(join(data, 'media', it.id + '.mp4')).streams[0].profile.endsWith(about.profile) && about.profile && about.level > 0); assert.equal((await http('/api/file/..%2fsettings')).status, 404);
  for (const p of ['/media/..%2f..%2fsettings.json', '/media/..%2fsettings.json.mp4', '/live/1/..%2f..%2fmotion.json']) assert.equal((await http(p)).status, 404); ok('download and ranges');

  const ph = (await cmd('photo')).id; await until('photo', async () => (await cmd('list')).items.find((i) => i.id === ph && i.thumb));
  assert.equal(readFileSync(join(data, 'media', ph + '.jpg')).readUInt16BE(0), 0xffd8);
  {
    const stamp = ((2026 - 1980) << 25 | 12 << 21 | 27 << 16 | 21 << 11 | 5 << 5 | 3) >>> 0;
    const files = [{ id: it.id, name: 'a.mp4', stamp }, { id: ph, name: '../a b.jpg', stamp }, { id: ph, name: 'a.mp4', stamp }], { id } = await post('/api/zip', { name: 'x"y.zip', files });
    const z = await http('/api/zip/' + id), b = Buffer.from(await z.arrayBuffer()); assert.equal(+z.headers.get('content-length'), b.length); assert.equal(z.headers.get('content-disposition'), 'attachment; filename="xy.zip"');
    if (process.env.KEEP_ZIP) writeFileSync(process.env.KEEP_ZIP, b);
    const names = []; let at = 0; while (b.readUInt32LE(at) === 0x04034b50) { const sum = b.readUInt32LE(at + 14), size = b.readUInt32LE(at + 18), n = b.readUInt16LE(at + 26), from = at + 30 + n, inside = b.subarray(from, from + size); names.push(b.toString('utf8', at + 30, from)); assert.equal(crc32(inside), sum); assert.deepEqual(inside, readFileSync(join(data, 'media', names.length === 1 ? it.id + '.mp4' : ph + '.jpg'))); at = from + size; }
    assert.deepEqual(names, ['a.mp4', '..ab.jpg', ph + '.jpg']); assert.equal((await post('/api/zip', { name: 'x', files: [{ id: '../../x', name: 'x', stamp: 0 }] })).code, 400); assert.equal((await fetch(`http://127.0.0.1:${port}` + '/api/zip/' + id)).status, 401, 'only when logged in');
    assert.equal((await post('/api/saving', {})).n, 0); ok('several in one zip');
  }
  const g = (await cmd('status')).camera.live; await cmd('full_photo');
  await until('full photo', async () => (await cmd('list')).items.find((i) => i.w === 3280 && i.thumb));
  await until('camera back', async () => { const s = await cmd('status'); return s.camera.ok && s.camera.live > g; }); ok('quick and full photo');
  {
    const log = () => readFileSync(join(run, 'text.log'), 'utf8').trim().split('\n').map((x) => { assert.ok(x.endsWith(' Europe/Stockholm'), 'Swedish time'); return x.slice(0, -17); }), gen = async () => (await cmd('status')).camera.live, again = (g, s = 20) => until('camera again', async () => { const s = await cmd('status'); return s.camera.ok && s.camera.live > g; }, s);
    assert.deepEqual(log(), [T, 'still ' + T, T]); const m = readFileSync(join(run, 'motion.json'), 'utf8'); assert.ok(m.indexOf('motion_detect') < m.indexOf('picam_text')); assert.deepEqual(JSON.parse(m).picam_text, { clock: join(run, 'clock'), night: true, video: true });
    const { settings } = await cmd('get_settings'); assert.equal(settings.camera.text, true); let g = await gen(); await cmd('set_settings', { settings: { ...settings, camera: { ...settings.camera, text: false } } }); await again(g);
    assert.equal(log().at(-1), 'no text'); assert.equal((await cmd('status')).camera.text, false); assert.ok(!readFileSync(join(run, 'motion.json'), 'utf8').includes('picam_text'));
    g = await gen(); await cmd('set_settings', { settings }); await again(g); assert.equal(log().at(-1), T); assert.equal((await cmd('status')).camera.text, true); await sleep(9);
    const n = log().length; writeFileSync(join(run, 'bad-text'), ''); g = await gen(); await cmd('restart_camera'); await again(g + 1, 30); assert.deepEqual(log().slice(n), [T, T, 'no text']); assert.equal((await cmd('get_settings')).settings.camera.text, true);
    rmSync(join(run, 'bad-text')); g = await gen(); await cmd('restart_camera'); await again(g); assert.equal(log().at(-1), T); ok('text in the picture: on, off, and the camera goes on without it');
  }

  assert.equal((await cmd('delete', { ids: [ph] })).count, 0, 'only trash can be deleted');
  await cmd('trash', { ids: [ph, it.id] }); await cmd('restore', { ids: [it.id] }); assert.equal((await cmd('empty_trash')).count, 1);
  assert.ok(!existsSync(join(data, 'media', ph + '.jpg')) && existsSync(f)); ok('trash');

  {
    const a = await cmd('sync', { limit: 1 }); assert.equal(a.items.length, 1); assert.equal(a.more, true);
    const all = await cmd('sync', {}); assert.equal(all.items.length, (await cmd('list')).items.length);
    assert.deepEqual((await cmd('sync', { run: all.run, since: all.rev })).items, []);
    await cmd('fav', { ids: [it.id], on: true }); const b = await cmd('sync', { run: all.run, since: all.rev }); assert.deepEqual(b.items.map((x) => x[0]), [it.id]); assert.equal(b.items[0][6] & 1, 1);
    await cmd('fav', { ids: [it.id], on: false }); assert.equal((await cmd('sync', { run: 'other', since: 1 })).reset, true); ok('only changes are sent');
  }
  {
    const ca = readFileSync(join(T, 'tls/ca.crt')), agent = new https.Agent({ ca, keepAlive: true, checkServerIdentity: (h, c) => c.subjectaltname === 'IP Address:10.42.0.1' ? undefined : Error('wrong name') });
    const get = (p, o = {}) => new Promise((res, rej) => { const q = https.request({ host: '127.0.0.1', port: port + 1, path: p, agent, ...o, headers: { 'x-picam': '1', 'content-type': 'application/json', ...o.headers } }, (r) => { const b = []; r.on('data', (x) => b.push(x)); r.on('end', () => res({ status: r.statusCode, headers: r.headers, cipher: q.socket.getCipher?.()?.name, body: Buffer.concat(b) })); }); q.on('error', rej); q.end(o.body); });
    let r = await get('/api/login', { method: 'POST', body: JSON.stringify({ user: 'owner', password: 'correct horse' }) }); assert.equal(r.status, 200); assert.match(r.cipher, /CHACHA20/);
    const c = r.headers['set-cookie'][0]; assert.match(c, /^picams=.*HttpOnly; SameSite=Strict; Max-Age=2592000; Secure$/); const cookie = c.split(';')[0];
    assert.equal((await get(`/media/${it.id}.mp4`)).status, 401); r = await get(`/media/${it.id}.mp4`, { headers: { cookie } }); assert.ok(r.body.equals(readFileSync(f)));
    assert.match((await post('/api/secure', { only: true })).error, /secure page first/);
    r = await get('/api/secure', { method: 'POST', body: '{"only":true}', headers: { cookie } }); assert.equal(JSON.parse(r.body).only, true);
    const raw = (p) => execFileSync('curl', ['-s', '-o', '/dev/null', '-w', '%{http_code} %{redirect_url}', '-H', 'Host: 10.42.0.1', `http://127.0.0.1:${port}${p}`]).toString();
    assert.equal(raw('/'), '307 https://10.42.0.1/'); assert.equal(raw('/picam.crt').slice(0, 3), '200');
    await get('/api/secure', { method: 'POST', body: '{"only":false}', headers: { cookie } }); assert.equal(raw('/').slice(0, 3), '200');
    assert.match(execFileSync('curl', ['-sv', '-o', join(T, 'got.crt'), `http://127.0.0.1:${port}/picam.crt`, '--stderr', '-']).toString(), /application\/x-x509-ca-cert/); assert.ok(readFileSync(join(T, 'got.crt')).equals(ca));
    agent.destroy(); ok('https, certificate and secure cookie');
  }
  await sleep(5); await cmd('record', { on: true }); await sleep(6);
  await kill9(rec);
  assert.ok(readdirSync(join(data, 'media')).some((n) => n.endsWith('.part')));
  assert.match((await cmd('status')).error, /not running/);
  rec = start('recorder', { PICAM_BOOT: 'two' });
  it = await until('repaired clip', async () => (await cmd('list')).items.find((i) => i.cut));
  f = join(data, 'media', it.id + '.mp4'); clean(f); assert.equal(it.trigger, 'manual'); assert.ok(it.secs > 3.5, 'saved ' + it.secs);
  assert.ok(!readdirSync(join(data, 'media')).some((n) => /part|idx/.test(n))); ok(`clip repaired after power cut (${it.secs.toFixed(1)} of about 6 s)`);
  assert.ok((await cmd('list')).sessions.length === 2);
  assert.equal(readFileSync(join(run, 'clock'), 'utf8'), '', 'nobody has told the time');
  await cmd('fix_session', { session: 1, item: it.id, unix_ms: 1.8e12 }); await post('/api/time', { unix_ms: 1.8e12 + 9e6, source: 'phone' });
  let all = (await cmd('list')).items; assert.equal(all.find((i) => i.id === it.id).at, 1.8e12); assert.ok(all.every((i) => i.at > 1.7e12)); await until('the text gets the time', async () => { const s = await cmd('status'); return Math.abs(+readFileSync(join(run, 'clock'), 'utf8') + s.up * 1000 - s.now_ms) < 5; }, 4); ok('times corrected afterwards');
  writeFileSync(join(T, 'health.csv'), 'head\n' + [100, 400, 700].map((u) => `x,two,${u},61.5,0x0,7,6,1,0,0,0,8,26979,0\n`).join('')); assert.deepEqual((await cmd('history', { hours: 24 })).rows, [], 'unknown start is left out');

  await until('settled', async () => (await cmd('status')).camera.ok); await sleep(10);
  await cmd('set_settings', { settings: { ...base, camera: { ...base.camera, preset: 'fast' } } });
  await until('old settings back', async () => (await cmd('get_settings')).settings.camera.preset === 'whole', 30);
  await until('camera works', async () => (await cmd('status')).camera.ok, 30); ok('bad camera settings are undone');

  const left = (await cmd('status')).disk.free;
  await cmd('fav', { ids: [it.id], on: true });
  const small = Math.min(10000, Math.floor(left / 1048576) + 500);
  if (left < 9e9) { await cmd('set_settings', { settings: { ...base, system: { ...base.system, min_free_mb: small } } }); await until('full', async () => (await cmd('status')).disk.full, 25); assert.deepEqual((await cmd('list')).items.map((i) => i.id), [it.id]); assert.equal((await cmd('photo')).code, 400); ok('storage full: favourites stay'); }
  else console.log('  skipped: storage test needs a small disk');
  {
    await kill9(web); const af = join(data, 'web/auth.json'), a = JSON.parse(readFileSync(af)); a.tokens = a.tokens.map((t) => ({ ...t, used: Date.now() - 31 * 864e5 })); writeFileSync(af, JSON.stringify(a)); web = start('web');
    await until('web again', async () => (await http('/')).ok); assert.equal((await cmd('status')).code, 401);
    await kill9(web); a.tokens = a.tokens.map((t) => t.id); writeFileSync(af, JSON.stringify(a)); web = start('web'); await until('web again', async () => (await http('/')).ok); assert.equal((await cmd('status')).code, 200, 'logins from the older version still work'); ok('old logins end');
  }
  const codes = []; for (let i = 0; i < 7; i++) codes.push((await post('/api/login', { user: 'owner', password: 'x' })).code);
  assert.ok(codes.includes(429)); ok('password guessing is slowed down');
  process.kill(rec.pid, 'SIGTERM'); await new Promise((r) => rec.on('exit', r)); assert.ok(existsSync(join(data, 'clean-stop'))); ok('clean stop');
  console.log('ALL OK');
} catch (e) { console.error('FAILED', e); process.exitCode = 1; } finally {
  for (const p of [rec, web]) try { process.kill(-p.pid, 'SIGKILL'); } catch {}
  process.env.KEEP ? console.log(T) : rmSync(T, { recursive: true, force: true });
}
