import { p, step, shot, go, run, T, procs, signIn, watch, pause, finish, assert, appendFileSync } from './uikit.mjs';
import { join } from 'node:path';
import { writeFileSync, rmSync } from 'node:fs';
const bar = (x) => p.waitForSelector(`nav.tabs[data-guard="${x}"]`);
const box = () => p.evaluate(() => { const r = document.querySelector('.frame').getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round); });
const plays = () => p.waitForFunction(() => { const v = document.querySelector('.frame video'); return v && v.videoWidth === 1296 && v.currentTime > 1 && !v.paused && document.querySelector('.cover').hidden; }, null, { timeout: 25000 });
const cmd = (c) => p.evaluate((x) => fetch('/api/cmd', { method: 'POST', headers: { 'x-picam': '1', 'content-type': 'application/json' }, body: JSON.stringify(x) }), c);
const motion = (x) => appendFileSync(join(run, 'motion.txt'), `Motion ${x}\n`);
const writes = async (yes) => { for (let i = 0; i < 60; i++) { const c = await p.evaluate(async () => (await (await fetch('/api/cmd', { method: 'POST', headers: { 'x-picam': '1', 'content-type': 'application/json' }, body: '{"cmd":"status"}' })).json()).camera); if (c?.ok && c.text === yes) return; await p.waitForTimeout(200); } throw Error('text in the picture: not ' + yes); };
let before;

await step('wrong password', async () => { await p.fill('#u', 'owner'); await p.fill('#p', 'wrong'); await p.click('text=Log in'); await p.waitForSelector('text=Wrong name'); });
await signIn(); await p.evaluate(async () => { const ask = async (x) => (await fetch('/api/cmd', { method: 'POST', headers: { 'x-picam': '1', 'content-type': 'application/json' }, body: JSON.stringify(x) })).json(), { settings } = await ask({ cmd: 'get_settings' }); settings.recording.still_secs = 3; await ask({ cmd: 'set_settings', settings }); });
await step('first visit: a blurred picture, no stream', async () => {
  await p.waitForSelector('.back[data-kind="blurred"] img'); assert.match(await p.evaluate(() => getComputedStyle(document.querySelector('.back img')).filter), /blur/); assert.equal(await p.locator('video').count(), 0); await p.waitForTimeout(700); await shot('00-first', false);
  await p.route('**/api/cmd', async (q) => { const c = q.request().postDataJSON(); c.cmd === 'sync' ? q.fulfill({ json: { items: [], sessions: [], rev: 1, run: 'x', reset: true, more: false } }) : q.continue(); }); await p.reload(); await p.waitForSelector('.play[aria-label="Watch live"]'); await p.waitForTimeout(500); assert.equal(await p.locator('.back').getAttribute('data-kind'), 'made'); await shot('00-nothing', false); await p.unroute('**/api/cmd'); await p.reload(); await p.waitForSelector('nav.tabs');
});
await step('during the start delay', async () => { await p.waitForSelector('.guard >> text=Turn guard on now'); await p.waitForSelector('text=/or by itself in \\d+ s/'); await bar('off'); await p.waitForSelector('.play[aria-label="Watch live"]'); await shot('01-delay', false); await p.click('.guard'); await p.waitForSelector('.guard >> text=Turn guard off'); await bar('on'); });
await step('no picture until asked, all on one screen', async () => {
  await p.waitForTimeout(1200); assert.equal(await p.locator('video').count(), 0); before = await box(); assert.deepEqual([before[0], before[2]], [0, 393]);
  for (const [w, h] of [[393, 852], [375, 667], [320, 640], [852, 393], [667, 375], [1280, 800]]) {
    await p.setViewportSize({ width: w, height: h }); await p.waitForTimeout(150); await shot(`02-idle-${w}`, false);
    assert.ok(await p.evaluate(() => document.documentElement.scrollHeight <= innerHeight), `${w}x${h} scrolls`);
  }
  await p.setViewportSize({ width: 393, height: 852 });
});
await step('plays, in the same place, with a glow', async () => { const lit = () => p.evaluate(() => Number(getComputedStyle(document.querySelector('.glow')).opacity)); await watch(); await p.waitForTimeout(100); assert.deepEqual(await box(), before); await plays(); assert.deepEqual(await box(), before); await p.waitForTimeout(700); assert.ok(await lit() > 0.2, 'glow'); });
await step('guard off and on', async () => {
  await p.click('.guard'); await p.waitForSelector('.guard >> text=Turn guard on'); await bar('off'); await p.waitForTimeout(400); assert.equal(await p.locator('#toast.show').count(), 0, 'no questions'); await shot('03-guard-off', false);
  await p.setViewportSize({ width: 320, height: 640 }); await shot('03-guard-off-320', false); await p.setViewportSize({ width: 852, height: 393 }); await shot('03-guard-off-852', false); await p.setViewportSize({ width: 393, height: 852 });
  await p.click('.guard'); await bar('on'); await p.waitForSelector('.guard >> text=Turn guard off');
});
await step('sensitivity test', async () => { await cmd({ cmd: 'test_mode', on: true }); await p.click('.guard >> text=Stop the sensitivity test'); await p.waitForSelector('.guard >> text=Turn guard off'); await bar('on'); });
await step('movement and recording', async () => {
  const wait = async () => { const t = Date.now(); motion('detected'); await p.waitForSelector('.tag.cool'); return Date.now() - t; };
  const live = await wait(); assert.ok(live > 700 && live < 4500, `with a picture the sign waits for it: ${live} ms`); console.log(`     sign after ${live} ms with the picture`); await p.waitForSelector('.tag.person >> text=/Recording \\d+ s/');
  for (const [w, h] of [[393, 852], [375, 667], [320, 640], [852, 393], [1280, 800]]) { await p.setViewportSize({ width: w, height: h }); await p.waitForTimeout(150); await shot(`05-play-${w}`, false); }
  await p.setViewportSize({ width: 393, height: 852 }); motion('stopped');
  await p.click('text=Record now'); await p.waitForSelector('button.on >> text=Stop recording'); await p.click('text=Stop recording'); await p.waitForSelector('text=Record now');
});
const info = async (x) => { let t; for (let i = 0; i < 150; i++) { t = await p.locator('.info').textContent(); if (x.test(t)) return; await p.waitForTimeout(100); } throw Error(t); };
await step('what is measured', async () => {
  await info(/Now1296×97\d, 2[3-7] fps/); assert.match(await p.locator('.info').textContent(), /Target1640×1232, 30 fpsNightauto$/);
  const clear = () => p.evaluate(() => { const r = (q) => document.querySelector(q).getBoundingClientRect(), a = r('.info'), b = r('.frame'), s = r('.stage'); return a.width > 0 && a.top >= b.bottom && a.left >= s.left && a.bottom <= s.bottom; });
  for (const [w, h] of [[393, 852], [320, 640], [852, 393], [1280, 800]]) { await p.setViewportSize({ width: w, height: h }); await p.waitForTimeout(150); assert.ok(await clear(), `${w}: in the way`); } await p.setViewportSize({ width: 393, height: 852 });
});
await step('the sign belongs to the very picture', async () => {
  await p.waitForFunction(() => !document.querySelector('.tag.cool'), null, { timeout: 15000 });
  writeFileSync(join(run, 'flash'), '');
  await p.evaluate(() => { const v = document.querySelector('.frame video'), c = Object.assign(document.createElement('canvas'), { width: 8, height: 6 }), g = c.getContext('2d', { willReadFrequently: true }); window.looks = [];
    const look = (now, m) => { const f = new VideoFrame(v), same = Math.abs(f.timestamp / 1e6 - m.mediaTime) < 0.002; g.drawImage(f, 0, 0, 8, 6); f.close(); if (same) window.looks.push([Math.round(m.mediaTime * 1000), g.getImageData(4, 3, 1, 1).data[0] > 200, !!document.querySelector('.tag.cool')]); v.requestVideoFrameCallback(look); }; v.requestVideoFrameCallback(look); });
  await p.waitForFunction(() => window.looks.filter((x, i, a) => i && x[1] !== a[i - 1][1]).length >= 6 && window.looks.filter((x) => x[1]).length > 50, null, { timeout: 40000 }); rmSync(join(run, 'flash'));
  const looks = await p.evaluate(() => window.looks), wrong = looks.filter((x) => x[1] !== x[2]); console.log(`     ${looks.length} pictures looked at, ${looks.filter((x) => x[1]).length} with movement, ${wrong.length} with a wrong sign`);
  assert.deepEqual(wrong, []); assert.ok(looks.filter((x) => x[1]).length > 50);
});
await step('night mode', async () => {
  assert.equal(await p.locator('.tag >> text=Night mode').count(), 0); writeFileSync(join(run, 'dark'), ''); await p.waitForSelector('.tag >> text=Night mode 3', { timeout: 15000 }); await info(/Now1296×97\d, (9|10|11) fps/); await shot('05-night', false);
  rmSync(join(run, 'dark')); await p.waitForFunction(() => !/Night/.test(document.querySelector('.tags').textContent), null, { timeout: 15000 });
});
await step('full screen', async () => { const at = await p.evaluate(() => { const f = document.querySelector('.frame').getBoundingClientRect(), b = document.querySelector('.full').getBoundingClientRect(); return [f.right - b.right, f.bottom - b.bottom]; }); assert.ok(at.every((x) => Math.abs(x) < 1), 'in the corner'); await p.tap('.frame', { position: { x: 24, y: 48 } }); await p.tap('[aria-label="Full screen"]'); await p.waitForSelector('[aria-label="Leave full screen"]'); await shot('06-full', false); if (!await p.locator('.frame.peek').count()) await p.tap('.frame', { position: { x: 24, y: 48 } }); await p.tap('[aria-label="Leave full screen"]'); await p.waitForSelector('[aria-label="Full screen"]'); });
await step('photo', async () => {
  const r = await p.locator('.opens').boundingBox(), at = [r.x + r.width / 2, r.y + r.height / 2];
  for (const press of ['click', 'tap', 'click']) { await p[press]('text=Take photo'); await p.waitForSelector('.menu'); await p.waitForTimeout(450); await (press === 'tap' ? p.touchscreen.tap(...at) : p.mouse.click(...at)); await p.waitForFunction(() => !document.querySelector('.menu'), null, { timeout: 1000 }); }
  await p.click('text=Take photo'); await p.waitForSelector('.menu'); await p.waitForTimeout(200); await shot('07-photo', false);
  await p.click('.menu >> text=Quick'); await p.waitForSelector('#toast >> text=Photo saved'); await p.waitForTimeout(250);
  const clash = () => p.evaluate(() => { const r = (q) => document.querySelector(q).getBoundingClientRect(), t = r('#toast'), f = r('.frame'), b = r('.controls button'), hits = (top, bottom) => t.top < bottom - 1 && top < t.bottom - 1; return [hits(f.bottom - f.height / 26, f.bottom) && 'the text', innerWidth < 600 && hits(f.top, f.bottom) && 'the picture', innerWidth < 600 && hits(b.top, b.bottom) && 'a button'].filter(Boolean); });
  for (const [w, h] of [[393, 660], [320, 568], [375, 548], [852, 393]]) { await p.setViewportSize({ width: w, height: h }); for (let i = 0; i < 20 && (await clash()).length; i++) await p.waitForTimeout(50); assert.deepEqual(await clash(), [], `${w}x${h}: the message covers`); await shot(`07-saved-${h}`, false); } await p.setViewportSize({ width: 393, height: 852 }); await p.click('#toast >> text=See it'); await p.waitForFunction(() => /^#item\/.*p$/.test(location.hash) && document.querySelector('main img')?.naturalWidth); await shot('08-see', false);
});
const seen = async (q) => { await p.waitForTimeout(80); return p.evaluate((x) => { const e = document.querySelector(x), c = e && getComputedStyle(e); return !!e && !e.hidden && c.opacity !== '0' && c.pointerEvents !== 'none'; }, q); };
await step('controls: a tap shows them, a tap or a moment hides them', async () => {
  await go('live'); assert.ok(await seen('.play'), 'play is there while nothing plays'); assert.equal(await seen('.full'), false); assert.equal(await p.locator('text=Watch live').count(), 0, 'no words');
  await p.tap('.frame', { position: { x: 30, y: 60 } }); await p.mouse.click(40, 80); await p.waitForTimeout(200); assert.equal(await p.locator('.play').getAttribute('aria-label'), 'Watch live', 'beside the button nothing starts'); await p.tap('.play'); await p.waitForSelector('.play[aria-label="Pause"]'); await plays(); assert.equal(await seen('.play'), false, 'away while it plays');
  const tap = () => p.tap('.frame', { position: { x: 30, y: 60 } }); await tap(); assert.ok(await seen('.play') && await seen('.full')); await tap(); assert.equal(await seen('.play'), false, 'a second tap hides');
  await p.tap('.frame'); await p.waitForTimeout(200); assert.ok(await seen('.play')); assert.equal(await p.locator('.play').getAttribute('aria-label'), 'Pause', 'the first tap in the middle only shows'); await p.waitForFunction(() => !document.querySelector('.frame.peek'), null, { timeout: 4000 });
  await p.focus('.play'); await p.keyboard.press('Shift+Tab'); await p.keyboard.press('Tab'); assert.ok(await seen('.play'), 'with the keyboard'); await p.evaluate(() => document.activeElement.blur());
  await p.waitForFunction(() => !document.querySelector('.frame.peek')); const c = await p.context().newCDPSession(p), at = await p.evaluate(() => { const r = document.querySelector('.play').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  await tap(); await p.waitForTimeout(2200); await c.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] }); await p.waitForTimeout(600); await c.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await p.waitForSelector('.play[aria-label="Watch live"]', { timeout: 1500 }); await watch(); await plays();
});
await step('paused: the last picture stays, the stream ends', async () => {
  await pause(); assert.equal(await p.locator('video').count(), 0); const back = () => p.evaluate(() => { const b = document.querySelector('.back'), c = b.firstChild, d = c.getContext && c.getContext('2d').getImageData(c.width >> 1, c.height >> 1, 1, 1).data; return { kind: b.dataset.kind, w: c.width, dot: d && [...d] }; });
  const one = await back(); assert.equal(one.kind, 'still'); assert.equal(one.w, 1280); assert.ok(one.dot[3] === 255 && one.dot[1] > 40, String(one.dot)); assert.ok(await seen('.play')); assert.ok(await p.evaluate(() => Number(getComputedStyle(document.querySelector('.glow')).opacity)) > 0.2, 'its glow'); await shot('08-paused', false);
  const asks = []; const on = (r) => asks.push(r.url()); p.on('request', on); await p.waitForTimeout(3000); p.off('request', on); assert.deepEqual(asks.filter((x) => /live\//.test(x)), []);
  await p.waitForFunction(async () => !(await (await fetch('/api/cmd', { method: 'POST', headers: { 'x-picam': '1', 'content-type': 'application/json' }, body: '{"cmd":"status"}' })).json()).camera.live_ready, null, { timeout: 20000, polling: 500 });
  await go('monitor'); await go('live'); assert.equal((await back()).kind, 'still', 'also after another tab'); await watch(); assert.equal((await back()).kind, 'still', 'no empty box while it starts'); assert.ok(await p.locator('.frame.waiting').count()); await shot('08-starting', false); await plays(); await pause();
  assert.deepEqual(await p.evaluate(async () => [Object.keys(localStorage).filter((k) => /data:|blob:/.test(localStorage[k])), Object.keys(sessionStorage), (await indexedDB.databases()).length, (await caches.keys()).length]), [[], [], 0, 0], 'nothing is stored');
});
await step('off after coming back, and with Stop', async () => { await go('live'); assert.equal(await p.locator('video').count(), 0); await watch(); await plays(); await pause(); assert.equal(await p.locator('video').count(), 0);
  await p.waitForFunction(() => !document.querySelector('.tag')); const t = Date.now(); motion('detected'); await p.waitForSelector('.tag.cool'); const ms = Date.now() - t; motion('stopped'); assert.ok(ms < 1000, `without a picture at once: ${ms} ms`); console.log(`     sign after ${ms} ms without`); });
await step('with the text in the picture the page does not repeat it', async () => {
  writeFileSync(join(T, 'picam-text.so'), ''); await p.waitForFunction(() => !document.querySelector('.tag'), null, { timeout: 25000 }); await cmd({ cmd: 'restart_camera' }); await writes(true); await watch(); await plays(); await info(/^Nightauto$/); await shot('12-text', false);
  await cmd({ cmd: 'record', on: true }); await info(/^Recordingmanual, \d+ sNightauto$/); assert.equal(await p.locator('.tag').count(), 0); await shot('12-text-manual', false); await cmd({ cmd: 'record', on: false }); await info(/^Nightauto$/);
  await p.waitForTimeout(4500); motion('detected'); await info(/^Recordingmovement, \d+ sNightauto$/); assert.equal(await p.locator('.tag').count(), 0, 'movement is in the picture'); for (const [w, h] of [[320, 640], [852, 393], [393, 852]]) { await p.setViewportSize({ width: w, height: h }); await p.waitForTimeout(200); await shot(`12-text-${w}`, false); }
  await pause(); await p.waitForSelector('.tag.cool'); motion('stopped');
  rmSync(join(T, 'picam-text.so')); await cmd({ cmd: 'restart_camera' }); await writes(false);
});
await step('a hidden page asks for nothing', async () => {
  const seen = []; const on = (r) => seen.push(r.url()); await p.evaluate(() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }); await p.waitForTimeout(500); p.on('request', on); await p.waitForTimeout(6000); p.off('request', on); assert.deepEqual(seen, []);
  await p.evaluate(() => { delete document.hidden; document.dispatchEvent(new Event('visibilitychange')); }); await p.waitForTimeout(500);
});
await step('light', async () => { await p.emulateMedia({ colorScheme: 'light' }); await shot('09-light', false); await watch(); await plays(); await shot('09-light-play', false); await p.setViewportSize({ width: 1280, height: 800 }); await p.waitForTimeout(150); await shot('09-light-1280', false); await p.setViewportSize({ width: 393, height: 852 }); });
await step('sharpest photo, the picture comes back', async () => { const old = await p.evaluate(() => document.querySelector('.frame video').src); await p.click('text=Take photo'); await p.click('.menu >> text=Sharpest'); await p.waitForSelector('.cover >> text=The camera is starting'); await shot('10-starting', false); await p.waitForFunction((o) => document.querySelector('.frame video').src !== o, old, { timeout: 20000 }); await plays(); });
await step('recorder stops', async () => { process.kill(-procs[0].pid, 'SIGKILL'); await p.waitForSelector('.cover >> text=not running'); await p.waitForTimeout(600); assert.equal(await p.evaluate(() => getComputedStyle(document.querySelector('.glow')).opacity), '0', 'no glow without a picture'); await bar('off'); assert.ok(await p.locator('.guard').isDisabled()); await p.waitForTimeout(200); await shot('11-lost', false); await p.setViewportSize({ width: 320, height: 640 }); await shot('11-lost-320', false); });
await step('presses and transitions are short and move nothing', async () => {
  await p.emulateMedia({ reducedMotion: 'no-preference' }); await p.setViewportSize({ width: 393, height: 852 });
  const running = () => p.evaluate(() => document.getAnimations().map((a) => ({ ms: a.effect.getTiming().duration, props: [...new Set(a.effect.getKeyframes().flatMap((k) => Object.keys(k)))].filter((k) => !['offset', 'easing', 'composite', 'computedOffset'].includes(k)), name: a.animationName || a.transitionProperty, long: a.effect.target.matches('.glow') })));
  const all = []; for (const h of ['library', 'monitor', 'settings', 'live']) { await p.evaluate((x) => { location.hash = x; }, h); await p.waitForSelector('.page.' + h); all.push(...await running()); }
  await p.evaluate(() => { location.hash = 'library'; }); await p.waitForSelector('.tile'); await p.click('[aria-label="Show and select"]'); all.push(...await running()); await p.keyboard.press('Escape'); await p.waitForTimeout(400);
  const b = await p.locator('.seg button').nth(1).boundingBox(); await p.mouse.move(b.x + 20, b.y + 20); await p.mouse.down(); await p.waitForTimeout(250); const m = await p.evaluate(() => getComputedStyle(document.querySelectorAll('.seg button')[1]).transform); await p.mouse.up(); assert.match(m, /0\.96/, 'pressed: ' + m);
  const props = new Set(all.flatMap((a) => a.props)); assert.ok(props.has('transform') && props.has('opacity'), JSON.stringify(all)); for (const a of all) { assert.ok(a.ms <= (a.name === 'opacity' && a.long ? 420 : 240), JSON.stringify(a)); assert.ok(a.props.every((x) => ['opacity', 'transform', 'backgroundColor', 'borderTopColor', 'borderRightColor', 'borderBottomColor', 'borderLeftColor', 'color', 'visibility'].includes(x)), JSON.stringify(a)); }
});
await finish();
