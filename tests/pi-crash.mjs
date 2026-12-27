import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os'; import { join } from 'node:path';
const [url, user, password] = readFileSync(new URL('../secrets/login.txt', import.meta.url), 'utf8').trim().split('\n').map((l) => l.slice(l.indexOf(': ') + 2));
const ssh = (c) => spawnSync('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=4', process.argv[2], c], { input: '', encoding: 'utf8' }).stdout.trim();
const openHome = () => ssh("nft add element inet picam home '{ 80 timeout 1h, 443 timeout 1h }' 2>/dev/null");
openHome();
const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000)); let jar = '';
const http = (p, o = {}) => fetch(url + p, { ...o, signal: AbortSignal.timeout(4000), headers: { 'x-picam': '1', cookie: jar, 'content-type': 'application/json' } });
const post = async (p, b) => { const r = await http(p, { method: 'POST', body: JSON.stringify(b) }); if (!r.ok) throw Error(p + ' ' + r.status); return p === '/api/login' ? r : r.json(); };
const cmd = (c, m) => post('/api/cmd', { cmd: c, ...m });
jar = (await post('/api/login', { user, password })).headers.get('set-cookie').split(';')[0];
const test = async (name, breakIt, limit) => {
  const known = new Set((await cmd('list')).items.map((i) => i.id)); await cmd('record', { on: true }); await sleep(8);
  const boot = ssh('cat /proc/sys/kernel/random/boot_id'), t = Date.now(); ssh(breakIt); await sleep(2); let clip, st;
  for (;;) { if (Date.now() - t > 15e3) openHome(); try { await cmd('live'); st = await cmd('status'); clip = (await cmd('list')).items.find((i) => !known.has(i.id) && i.kind === 'video'); if (st.camera.ok && st.camera.live_ready && clip) break; } catch { } if ((Date.now() - t) / 1000 > limit) throw Error(name + ': not back in time'); await sleep(0.5); }
  const f = join(mkdtempSync(join(tmpdir(), 'picam-')), 'c.mp4'); writeFileSync(f, Buffer.from(await (await http(`/media/${clip.id}.mp4`)).arrayBuffer()));
  const err = spawnSync('ffmpeg', ['-nostdin', '-v', 'error', '-i', f, '-f', 'null', '-'], { encoding: 'utf8' }).stderr.trim();
  const secs = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).toString().trim();
  console.log(name, `recording again after ${((Date.now() - t) / 1000).toFixed(0)} s; interrupted clip ${secs} s, errors: ${err || 'none'}; new boot: ${boot !== ssh('cat /proc/sys/kernel/random/boot_id')}`);
};
await test('recorder killed:', 'systemctl kill -s KILL --kill-whom=all picam-recorder', 30);
await test('Pi restarted:   ', '(sleep 1; reboot) >/dev/null 2>&1 &', 80);
await test('power cut:     ', '(sleep 1; echo b > /proc/sysrq-trigger) >/dev/null 2>&1 &', 80);
console.log(ssh('systemctl --no-legend --no-pager list-units "picam-*"; systemctl --failed --no-legend; iw dev wlan0 info | grep type; nft list table inet picam | grep -c dport; vcgencmd get_throttled; vcgencmd measure_temp; ls /var/lib/picam/media | grep -c part'));
await http('/api/logout', { method: 'POST' });
