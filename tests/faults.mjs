import { spawn, execFileSync } from 'node:child_process';
import net from 'node:net';
import { mkdtempSync, mkdirSync, writeFileSync, appendFileSync, readdirSync, readFileSync, existsSync, rmSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
const root = resolve(import.meta.dirname, '..'), bin = process.env.PICAM_BIN || join(root, 'target/debug/picam'), [only, given] = process.argv.slice(2);
const T = given || mkdtempSync(join(tmpdir(), 'picam-faults-')), so = join(T, 'badcard.so');
if (!given) {
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=640x480:rate=25', '-t', '10', '-c:v', 'libx264', '-preset', 'ultrafast', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-g', '25', '-bf', '0', '-x264-params', 'scenecut=0:slices=1:sliced-threads=0', '-threads', '1', '-f', 'h264', join(T, 'cam.h264')]);
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=3280x2464', '-frames:v', '1', join(T, 'still.jpg')]);
  execFileSync('cc', ['-shared', '-fPIC', '-O1', '-o', so, join(root, 'tests/badcard.c')]);
}
const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));
const until = async (what, f, s = 20) => { const e = Date.now() + s * 1000; for (;;) { const v = await f().catch(() => null); if (v) return v; if (Date.now() > e) throw Error('timeout: ' + what); await sleep(0.1); } };
const all = [];
class Recorder {
  constructor(name, s = {}) {
    this.dir = join(T, name); [this.data, this.run] = ['data', 'run'].map((x) => join(this.dir, x)); this.media = join(this.data, 'media'); mkdirSync(this.media, { recursive: true }); mkdirSync(this.run); all.push(this);
    this.settings({ system: { min_free_mb: 300 }, ...s, recording: { still_secs: 3, pre_secs: 3, arm_delay_secs: 0, ...s.recording } });
  }
  settings(s) { writeFileSync(join(this.data, 'settings.json'), JSON.stringify(s)); }
  start(extra = {}) {
    this.log = ''; const env = { ...process.env, PICAM_DATA: this.data, PICAM_RUN: this.run, PICAM_CAMERA: join(root, 'tests/fakecam.sh'), FAKE_DIR: T, PICAM_BOOT: 'one', LD_PRELOAD: so, BAD_SYNC: join(this.dir, 'bad-sync'), BAD_DISK: join(this.dir, 'bad-disk'), DOG: join(this.dir, 'dog'), NOTIFY_SOCKET: join(this.dir, 'none'), ...extra };
    this.p = spawn(bin, ['recorder'], { env, stdio: ['ignore', 'ignore', 'pipe'], detached: true }); this.p.stderr.on('data', (d) => this.log += d); this.gone = new Promise((r) => this.p.on('exit', r)); return this;
  }
  ask(cmd, o = {}) { return new Promise((res, rej) => { const s = net.connect(join(this.run, 'recorder.sock')); let b = ''; s.on('error', rej); s.on('data', (d) => b += d); s.on('end', () => { try { const v = JSON.parse(b); res(v.ok ?? v); } catch (e) { rej(e); } }); s.write(JSON.stringify({ cmd, ...o }) + '\n'); }); }
  move(on) { appendFileSync(join(this.run, 'motion.txt'), on ? 'Motion detected\n' : 'Motion stopped\n'); }
  up(s = 20) { return until('camera', async () => { const x = await this.ask('status'); return x.camera.ok && x; }, s); }
  async items() { return (await this.ask('list')).items.reverse(); }
  async says(t) { return (await this.ask('events')).filter((e) => e.text.includes(t)).length; }
  photo(id, size = 2, o = {}) { writeFileSync(join(this.media, id + '.jpg'), Buffer.alloc(size)); writeFileSync(join(this.media, id + '.json'), JSON.stringify({ id, kind: 'photo', up: +id.slice(7, -1) / 1000, size, ...o })); return id; }
  times(id) { return execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', join(this.media, id + '.mp4')]).toString().trim().split('\n').map(parseFloat); }
  async kill() { try { process.kill(-this.p.pid, 'SIGKILL'); } catch {} await this.gone; }
}
const hole = (t) => Math.max(...t.slice(1).map((x, i) => x - t[i]));
const short = (n) => `000001-${String(n * 1000).padStart(10, '0')}p`;
const tests = {
  async early() {
    const r = new Recorder('early').start(), first = await r.up(); await sleep(1); r.move(true); await sleep(1);
    assert.equal((await r.ask('status')).recording, null, 'the first seconds do not count');
    const s = await until('recording', async () => { const s = await r.ask('status'); return s.recording && s; }, 6); assert.ok(s.up - first.up > 3 && s.detect.moving);
    await r.ask('full_photo'); await until('camera stops', async () => !(await r.ask('status')).camera.ok, 5); await r.up(); r.move(true);
    await until('recording after the photo', async () => (await r.ask('status')).recording, 8); return 'a movement in the first 4 s is recorded when it goes on, also after a full photo';
  },
  async slow() {
    const r = new Recorder('slow'), ids = Array.from({ length: 300 }, (_, i) => r.photo(short(i + 1))); r.start({ SLOW_MS: '20', PICAM_FFMPEG: '/bin/false' }); await r.up(40); await sleep(6);
    r.move(true); await sleep(4); const t = Date.now(), done = r.ask('trash', { ids }); await sleep(0.5); r.move(false); await sleep(3.8); r.move(true); assert.equal((await done).count, 300); const took = (Date.now() - t) / 1000;
    await sleep(3); r.move(false); await sleep(5); const v = (await r.items()).filter((i) => i.kind === 'video'); assert.equal(v.length, 2); for (const i of v) assert.ok(hole(r.times(i.id)) < 0.4, `hole of ${hole(r.times(i.id))} s`);
    const dog = readFileSync(join(r.dir, 'dog'), 'utf8').trim().split('\n').map(Number); assert.ok(hole(dog) < 3, `watchdog silent for ${hole(dog)} s`); assert.ok((await r.items()).filter((i) => i.trashed).length === 300);
    return `a slow card: 300 to the trash in ${took.toFixed(1)} s, largest hole in a clip ${Math.max(...v.map((i) => hole(r.times(i.id)))).toFixed(2)} s, watchdog at most ${hole(dog).toFixed(1)} s`;
  },
  async refused() {
    const r = new Recorder('refused').start(); await r.up(); await sleep(6); chmodSync(r.media, 0o555); r.move(true); await until('fault', async () => { const s = await r.ask('status'); return s.disk.fault && s.camera.fault && !s.recording; }, 5); await sleep(1); chmodSync(r.media, 0o755);
    await until('recording again', async () => { const s = await r.ask('status'); return s.recording && !s.disk.fault; }, 8); await sleep(2); r.move(false); const [i, more] = await until('clip', async () => { const v = await r.items(); return v.length && v; }, 10);
    assert.ok(!more && i.secs > 9, `clip of ${i.secs} s`); assert.equal(await r.says('Writing to the card failed'), 1); return `the card refuses a new clip for a while: nothing is lost (${i.secs.toFixed(1)} s)`;
  },
  async error() {
    const r = new Recorder('error').start(); await r.up(); await sleep(6); r.move(true); await sleep(6); writeFileSync(join(r.dir, 'bad-sync'), ''); await until('error', async () => !existsSync(join(r.dir, 'bad-sync')), 4); await sleep(6); r.move(false);
    const [a, b, more] = await until('two clips', async () => { const v = await r.items(); return v.length > 1 && v; }, 12); assert.ok(!more && a.cut && !b.cut); assert.ok(a.secs > 6 && b.secs > 8, `${a.secs} and ${b.secs} s`);
    const lost = b.up - (a.up + a.secs); assert.ok(lost < 1.05, `${lost} s lost`); assert.ok(!readdirSync(r.media).some((n) => /part|idx/.test(n))); const s = await r.ask('status'); assert.equal(s.camera.fault, null);
    return `one write error in a clip: ${a.secs.toFixed(1)} s and ${b.secs.toFixed(1)} s, ${lost.toFixed(2)} s between them`;
  },
  async disk() {
    const r = new Recorder('disk'); for (let i = 1; i <= 60; i++) r.photo(short(i)); writeFileSync(join(r.dir, 'bad-disk'), ''); r.start(); await r.up(); await sleep(17); assert.equal((await r.items()).length, 60); return 'free space cannot be read: nothing is deleted';
  },
  async photos() {
    const r = new Recorder('photos', { recording: { mode: 'photo', photo_every_secs: 1 } }), ff = join(r.dir, 'ff'); writeFileSync(ff, '#!/bin/sh\nsleep 1.5\nexec ffmpeg "$@"\n'); chmodSync(ff, 0o755); r.start({ PICAM_FFMPEG: ff }); await r.up(); await sleep(5);
    r.move(true); await sleep(12); const { id } = await r.ask('photo'); await sleep(8); r.move(false); const end = Date.now(); await until('the photo that was asked for', async () => (await r.items()).some((i) => i.id === id && i.trigger === 'manual'), 10);
    await sleep(8 - (Date.now() - end) / 1000); const n = (await r.items()).length; await sleep(5); assert.equal((await r.items()).length, n, 'photos still come long after the movement'); assert.ok(n >= 8, `${n} photos`); return `photos do not pile up (${n} in 20 s with a slow processor)`;
  },
  async twice() {
    const r = new Recorder('twice').start(); await r.up(); await sleep(1); await r.ask('full_photo'); await sleep(0.4); assert.match((await r.ask('full_photo')).error, /already/);
    const full = async () => (await r.items()).filter((i) => i.w === 3280).length; await until('photo', full); await r.up(); await sleep(3); assert.equal(await full(), 1); await r.ask('restart_camera'); await sleep(4); assert.equal(await full(), 1);
    await r.up(); await r.ask('full_photo'); await until('a later one', async () => await full() === 2); return 'a second press during a full photo is refused';
  },
  async better() {
    const r = new Recorder('better').start(); await r.up(); await sleep(6); chmodSync(r.media, 0o555); r.move(true); await until('fault', async () => (await r.ask('status')).disk.fault, 5); r.move(false); await until('no more movement', async () => (await r.ask('status')).detect.moving === false); await sleep(9); assert.ok((await r.ask('status')).disk.fault, 'still broken');
    chmodSync(r.media, 0o755); await until('works again without a recording', async () => !(await r.ask('status')).disk.fault, 18); assert.equal(await r.says('works again'), 1); assert.ok(!readdirSync(r.media).some((n) => n.startsWith('card'))); return 'a card that works again is noticed without a recording';
  },
  async stuck() {
    const r = new Recorder('stuck'), path = join(r.dir, 'helper'), asked = [], helper = net.createServer((s) => s.on('data', (d) => { asked.push(JSON.parse(d).cmd); s.end('{"ok":{}}\n'); })).listen(path), env = { PICAM_HELPER: path, PICAM_STUCK: '4' };
    try {
      r.start(env); await r.up(); await sleep(6); assert.deepEqual(asked, [], 'a camera that works'); writeFileSync(join(r.run, 'broken'), ''); await r.ask('restart_camera'); await until('the Pi is restarted', async () => asked.length, 12); assert.ok(existsSync(join(r.data, 'restarted.json'))); await sleep(6); assert.deepEqual(asked, ['reboot']); await r.kill();
      r.start({ ...env, PICAM_BOOT: 'two' }); await until('no second time', async () => await r.says('a restart did not help') === 1, 12); await sleep(5); assert.deepEqual(asked, ['reboot']); assert.equal(await r.says('a restart did not help'), 1); assert.equal(await r.says('could not restart itself'), 0); return 'a camera that gives nothing: the Pi restarts once, not again';
    } finally { helper.close(); }
  },
  async settings() {
    const r = new Recorder('settings', { camera: { preset: 'wide' } }).start({ FAKE_BAD_PRESET: '640' }); await until('kept', async () => existsSync(join(r.data, 'settings.good.json')), 20); await r.kill();
    const preset = async () => (await r.ask('get_settings')).settings; r.settings({ camera: { preset: 'fast' }, recording: { still_secs: 7 } }); r.start({ FAKE_BAD_PRESET: '640' });
    await until('good settings back', async () => (await preset()).camera.preset === 'wide', 20); assert.equal((await preset()).recording.still_secs, 7); await r.up(); await r.kill();
    rmSync(join(r.data, 'settings.good.json')); r.settings({ camera: { preset: 'fast' } }); r.start({ FAKE_BAD_PRESET: '640' }); await until('defaults', async () => (await preset()).camera.preset === 'whole', 20); return 'bad camera settings are undone after a restart too';
  },
  async full() {
    const small = join(T, 'small'); mkdirSync(small, { recursive: true });
    if (!given) { const o = spawn('unshare', ['-Urm', 'sh', '-c', `mount -t tmpfs -o size=460m none "${small}" && exec "$0" "$@"`, process.execPath, import.meta.filename, 'full', T], { stdio: ['ignore', 'pipe', 'inherit'] }); let t = ''; o.stdout.on('data', (d) => t += d); const code = await new Promise((r) => o.on('exit', r)); assert.equal(code, 0, 'see above'); return t.trim().replace(/^ok /, ''); }
    const r = new Recorder('small/full').start(); await r.up(); await sleep(4); await r.ask('record', { on: true }); await sleep(7); await r.kill(); assert.ok(readdirSync(r.media).some((n) => n.endsWith('.part')));
    const [a, b] = [r.photo(short(0.001), 5 << 20, { fav: true }), r.photo(short(0.002), 50 << 20)], big = Array.from({ length: 6 }, (_, i) => r.photo(short(0.003 + i / 1000), 50 << 20)); let n = 0; for (const k of [1 << 20, 4096]) try { for (;;) writeFileSync(join(r.data, 'fill' + n++), Buffer.alloc(k)); } catch {}
    r.settings({ system: { min_free_mb: 300 } }); const over = readdirSync(r.data).filter((f) => f.startsWith('fill')); r.start({ PICAM_BOOT: 'two' }); await r.up(); let v = await r.items(); assert.ok(v.some((i) => i.id === a && i.fav)); assert.ok(!v.some((i) => i.id === b)); assert.ok(v.some((i) => i.cut && i.trigger === 'manual' && i.secs > 4), 'the clip that was cut is repaired'); await sleep(2); assert.ok((await r.items()).some((i) => i.cut), 'and it stays');
    over.forEach((f) => rmSync(join(r.data, f), { force: true })); await until('space again', async () => !(await r.ask('status')).disk.full, 20); await r.kill();
    const [c, d] = [0, 0.011].map((x) => r.photo(short(x), 2 << 20)); r.start({ PICAM_BOOT: 'three' }); const s = await r.up(); assert.equal((await r.ask('saving', { ids: [c, 'x', '../../etc'] })).count, 1); const before = (await r.items()).map((i) => i.id); assert.ok(before.includes(c) && before.includes(d));
    writeFileSync(join(r.data, 'fill'), Buffer.alloc(s.disk.free - s.disk.reserve + (1 << 20))); await until('deleted', async () => (await r.items()).length < before.length, 20); await sleep(1); v = (await r.items()).map((i) => i.id); assert.ok(v.includes(c), 'the one being saved stays'); return 'a full card at the start: space is made, the clip repaired, and what is being saved goes last';
  },
};
const run = async ([name, f]) => { try { console.log(given ? 'ok ' : '  ok', await f()); return true; } catch (e) { console.error('FAILED', name, e, process.env.V ? all.map((r) => r.log).join('\n') : ''); return false; } };
const done = await Promise.all(Object.entries(tests).filter((t) => !only || only.split(',').includes(t[0])).map(run));
await Promise.all(all.filter((r) => r.p).map((r) => r.kill()));
if (!given) process.env.KEEP ? console.log(T) : rmSync(T, { recursive: true, force: true });
if (done.every(Boolean)) { if (!given) console.log('ALL OK'); } else process.exitCode = 1;
