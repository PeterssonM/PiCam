process.env.BIG = '1';
const { p, ctx, step, shot, go, signIn, finish, assert, problems } = await import('./uikit.mjs');
const say = (cmd, more) => p.evaluate((q) => fetch('/api/cmd', { method: 'POST', headers: { 'x-picam': '1', 'content-type': 'application/json' }, body: JSON.stringify(q) }).then((r) => r.json()), { cmd, ...more });
const ids = async () => (await say('sync', { limit: 9000 })).items.filter((r) => !(r[6] & 2)).map((r) => r[0]).sort().reverse(), id = () => p.evaluate(() => location.hash.slice(6)), size = (width, height) => p.setViewportSize({ width, height });
const calm = (want) => p.waitForFunction((want) => { const s = document.querySelector('.window'), e = document.querySelector('.slide:not([inert])'), i = location.hash.slice(6); return e && Math.abs(e.getBoundingClientRect().left - s.getBoundingClientRect().left) < 1 && (!want || i === want) && (!e.querySelector('.small') || e.querySelector('.small').src.includes(i)) && new Promise((r) => setTimeout(() => r(location.hash.slice(6) === i && Math.abs(e.getBoundingClientRect().left - s.getBoundingClientRect().left) < 1 && !e.inert), 160)); }, want, { timeout: 5000 });
const sharp = () => p.waitForFunction(() => { const w = document.querySelector('.slide:not([inert]) .whole'); return w && (w.tagName === 'IMG' ? w.naturalWidth > 0 : w.matches('.on') && w.currentTime > 0); });
const cdp = await ctx.newCDPSession(p), touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] }), nap = (ms) => new Promise((r) => setTimeout(r, ms));
const slide = async (from, to, y = 200, up = 0, steps = 6) => { await touch('touchStart', from, y); for (let i = 1; i <= steps; i++) { await touch('touchMove', from + (to - from) * i / steps, y + up * i / steps); await nap(8); } };
const swipe = async (...x) => { await p.evaluate(() => scrollTo(0, 0)); await slide(...x); await touch('touchEnd'); }, older = () => swipe(350, 60), newer = () => swipe(40, 330);
const at = () => p.evaluate(() => Math.abs(Math.round(document.querySelector('.slide:not([inert])').getBoundingClientRect().left))), row = (name) => p.locator('.facts > div', { has: p.locator(`dt:text-is("${name}")`) }).locator('dd').textContent();
const open = async (x) => { await p.evaluate((h) => { location.hash = h; }, 'item/' + x); await p.waitForSelector('.shot'); await calm(x); };
await size(393, 660); await p.emulateMedia({ reducedMotion: 'no-preference' }); await signIn(); await go('library'); await p.waitForSelector('.tile');
let all = await ids(); const top = all.findIndex((x) => x.startsWith('000001-007')), list = all.slice(top), some = (n) => list[n], photo = (x) => x.endsWith('p');

await step('a photo and a video: everything about the file, no More', async () => {
  await say('record', { on: true }); await p.waitForTimeout(3500); await say('record', { on: false }); while ((await ids())[0] === all[0]) await p.waitForTimeout(100); const real = (await ids())[0]; await open(real);
  await p.waitForFunction(() => /fps/.test(document.querySelector('.facts').textContent)); const rows = Object.fromEntries(await p.evaluate(() => [...document.querySelectorAll('.facts > div')].map((d) => [...d.children].map((e) => e.textContent)))); console.log('     ' + JSON.stringify(rows));
  assert.match(rows.Recorded, /^\d+ \w+ \d{4}, \d\d:\d\d:\d\d to \d\d:\d\d:\d\d$/); assert.match(rows.Resolution, /^1640×1232, 2\d(\.\d)? fps$/); assert.match(rows.Type, /^MP4 video, H\.264 \w+.* \d\.\d$/); assert.match(rows['File name'], /^picam_.*\.mp4$/); assert.equal(rows.Sound, 'None'); assert.ok(Object.values(rows).every(Boolean)); await shot('01-video-facts');
  await open(some(1)); await sharp(); assert.match(await row('Resolution'), /^3280×2464, 8\.1 megapixels$/); assert.equal(await row('Type'), 'JPEG photo'); assert.equal(await p.locator('summary').count() + await p.locator('dt >> text=Sound').count(), 0); await shot('02-photo-facts');
});
await step('one swipe, one recording; a small drag springs back', async () => {
  await open(some(4)); for (const x of [5, 6, 7]) { await older(); await calm(some(x)); } await newer(); await calm(some(6)); await swipe(380, 5, 200, 0, 2); await calm(some(7)); await slide(300, 270, 200, 0, 8); await nap(250); await touch('touchEnd'); await nap(100); await calm(some(7));
  await swipe(200, 214, 260, -160); await nap(200); await calm(some(7)); assert.ok(await p.evaluate(() => scrollY) > 60, 'up and down scrolls the page'); await p.evaluate(() => scrollTo(0, 0)); assert.equal(await p.locator('.slide .whole').count() <= 3, true);
});
await step('nothing heavy before it rests, the text follows at half', async () => {
  const was = some(7), asked = [], on = (r) => { if (/media|api.file/.test(r.url())) asked.push(r.url()); }; await open(was); await sharp(); await p.waitForTimeout(400); const head = await p.locator('h1').textContent(); p.on('request', on);
  await slide(330, 230); await p.waitForFunction(() => document.querySelector('.slide:not([inert])').getBoundingClientRect().left < -60); assert.equal(await p.locator('h1').textContent(), head); assert.equal(await id(), was); await shot('03-dragging', false);
  for (let x = 220; x >= 60; x -= 20) await touch('touchMove', x, 200); await p.waitForFunction((t) => document.querySelector('h1').textContent !== t, head); assert.equal(await id(), was, 'the address waits'); await p.waitForTimeout(300); assert.deepEqual(asked, []); assert.equal(await id(), was, 'also with the finger still');
  for (let x = 80; x <= 325; x += 20) await touch('touchMove', x, 200); await p.waitForFunction((t) => document.querySelector('h1').textContent === t, head); await nap(150); await touch('touchEnd'); await calm(was); p.off('request', on);
});
await step('twenty quick swipes all count, then turned round', async () => {
  await open(some(2)); const asked = new Set(), on = (r) => { if (r.url().includes('/media/')) asked.add(r.url()); }; await p.waitForTimeout(300); p.on('request', on); const t = Date.now(), now = await ids();
  for (let n = 0; n < 20; n++) { await older(); await p.waitForFunction((n) => { const s = document.querySelector('.window'); return s.scrollLeft / s.clientWidth > n - 0.02; }, now.indexOf(some(3 + n))); }
  await calm(some(22)); console.log(`     20 in ${Date.now() - t} ms, ${asked.size} big files asked for`); p.off('request', on); assert.ok(await p.locator('.slide').count() <= 7); await sharp(); assert.equal(await p.locator('video').count(), photo(some(22)) ? 0 : 1);
  await older(); await newer(); await newer(); await calm(some(21));
});
await step('the sharp photo next door is there before it is reached', async () => {
  const n = [...Array(20).keys()].find((k) => photo(some(k)) && photo(some(k + 1))), x = n ?? 0; await open(some(x)); await sharp(); await p.waitForFunction(() => { const l = [...document.querySelectorAll('.slide')].map((e) => [e.getBoundingClientRect().left, e.querySelector('img.whole')?.naturalWidth]); return l.find((e) => Math.round(e[0]) === innerWidth)[1] === 3280; });
  assert.ok(await p.evaluate(() => [...document.querySelectorAll('.slide')].every((e) => Math.abs(e.getBoundingClientRect().left) < 400 || !e.querySelector('.whole'))), 'only next door');
});
await step('never black: the small picture stays until the video has one', async () => {
  const held = []; await ctx.route('**/media/*.mp4', (r) => { held.push(r); }); const n = [...Array(20).keys()].find((k) => photo(some(k)) && !photo(some(k + 1))); await open(some(n)); await older(); await calm(some(n + 1));
  const look = () => p.evaluate(() => { const e = document.querySelector('.slide:not([inert])'), v = e.querySelector('video'); return [e.querySelector('.small').naturalWidth > 0, getComputedStyle(v).opacity, v.readyState > 1]; }); assert.deepEqual(await look(), [true, '0', false]); await shot('04-waiting', false);
  await ctx.unroute('**/media/*.mp4'); for (const r of held) await r.continue().catch(() => {}); await sharp(); assert.deepEqual(await look(), [true, '1', true]);
});
await step('a new one and a deleted one do not move what is shown', async () => {
  await open(some(5)); const mark = () => p.evaluate(() => { window.moves = []; const e = document.querySelector('.slide:not([inert])'); e.mine = 1; window.on = 1; const f = () => { if (!window.on) return; const [n] = [...document.querySelectorAll('.slide')].filter((x) => Math.abs(x.getBoundingClientRect().left) < 200); moves.push(n?.mine ? Math.round(n.getBoundingClientRect().left) : 'other'); requestAnimationFrame(f); }; f(); });
  const place = () => p.evaluate(() => { const s = document.querySelector('.window'); return Math.round(s.scrollLeft / s.clientWidth); }), moved = async () => [...new Set(await p.evaluate(() => { window.on = 0; return moves; }))];
  await mark(); let n = await place(); await say('photo'); await p.waitForFunction((n) => { const s = document.querySelector('.window'); return s.scrollLeft / s.clientWidth > n + 0.9; }, n); assert.deepEqual(await moved(), [0], 'a new one'); assert.equal(await id(), some(5));
  n = await place(); await touch('touchStart', 200, 200); await say('trash', { ids: [some(3)] }); await p.waitForTimeout(500); assert.equal(await place(), n, 'not while a finger is down'); await mark(); await touch('touchEnd'); await p.waitForFunction((n) => { const s = document.querySelector('.window'); return s.scrollLeft / s.clientWidth < n - 0.9; }, n); assert.deepEqual(await moved(), [0], 'a deleted one'); assert.equal(await id(), some(5)); await newer(); await calm(some(4)); await newer(); await calm(some(2)); await say('restore', { ids: [some(3)] }); await p.waitForTimeout(300); await older(); await calm(some(3));
});
await step('first and last, Newer and Older, five quick ones', async () => {
  const now = await ids(); await open(now[0]); await newer(); await nap(100); await calm(now[0]); assert.ok(await p.locator('.near button').first().isDisabled()); await p.click('text=Older'); await calm(now[1]); for (let n = 0; n < 5; n++) await p.click('text=Older'); await calm(now[6]);
  await p.focus('text=Newer'); await p.keyboard.press('Enter'); await calm(now[5]); assert.equal(await p.evaluate(() => document.activeElement.textContent), 'Newer'); await p.focus('.window'); await p.keyboard.press('ArrowRight'); await calm(now[6]);
  await p.click('text=Older'); await slide(100, 300); await touch('touchEnd'); await calm(); assert.ok(now.indexOf(await id()) >= 5); await open(now.at(-1)); await older(); await nap(100); await calm(now.at(-1)); assert.ok(await p.locator('.near button').last().isDisabled());
  await p.emulateMedia({ reducedMotion: 'reduce' }); await p.click('text=Newer'); assert.equal(await at(), 0, 'at once'); await calm(now.at(-2)); await p.emulateMedia({ reducedMotion: 'no-preference' });
});
await step('one press, one recording, also when the phone stutters', async () => {
  const now = await ids(); await open(now[0]);
  await p.evaluate(() => { window.late = 0; addEventListener('scroll', (e) => { if (performance.now() < window.late) e.stopImmediatePropagation(); }, true); });
  for (let n = 1; n <= 12; n++) { await p.evaluate(() => { window.late = performance.now() + 260; [...document.querySelectorAll('.near button')].at(-1).click(); }); await nap(900); await calm(now[n]); }
});
await step('a jump in the middle of a slide lands where it should', async () => {
  const now = await ids();
  for (const wait of [30, 60, 90, 120, 160, 200, 260, 320]) { await open(now[6]); await slide(330, 90); await touch('touchEnd'); await nap(wait); await open(now[40]); await nap(500); await calm(now[40]); }
  for (const wait of [60, 120, 180, 240]) { await open(now[6]); await slide(330, 90); await touch('touchEnd'); await nap(60); await p.evaluate((h) => { location.hash = h; }, 'item/' + now[40]); await nap(wait); await older(); await nap(700); await calm(now[41]); }
});
await step('the bar of the video, and a page made larger', async () => {
  const n = [...Array(20).keys()].find((k) => !photo(some(k))); await open(some(n)); await sharp(); const b = await p.locator('.shot').boundingBox(); await swipe(320, 80, b.y + b.height - 20); await nap(200); await calm(some(n));
  await swipe(320, 80); await calm(some(n + 1)); await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 2 }); await p.waitForSelector('.window.locked'); await swipe(180, 40, 100); await nap(200); await calm(some(n + 1)); await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 1 }); await p.waitForSelector('.window:not(.locked)'); await p.evaluate(() => scrollTo(0, 0)); await swipe(320, 80); await calm(some(n + 2));
});
await step('other shapes: the page stands still until it rests', async () => {
  const n = [...Array(40).keys()].find((k) => /v$/.test(some(k)) && (Number(some(k).slice(7, -1)) / 1000 - 70000) / 60 % 4 === 3), below = () => p.evaluate(() => [document.querySelector('.near').getBoundingClientRect().top, document.querySelector('.shot').getBoundingClientRect()].flatMap((r) => r.width ? [Math.round(r.width / r.height * 1000)] : [Math.round(r)]));
  await open(some(n + 1)); const was = await below(); await slide(60, 330); await p.waitForFunction(() => document.querySelector('.slide:not([inert])').getBoundingClientRect().left > 200); assert.deepEqual(await below(), was); await shot('05-shapes', false); await touch('touchEnd'); await calm(some(n)); assert.equal((await below())[1], 1778);
  for (const [w, h] of [[852, 393], [1280, 800], [393, 660]]) { await size(w, h); await calm(some(n)); const b = await p.locator(".shot").boundingBox(); assert.ok(Math.abs(b.width / b.height - 16 / 9) < 0.02 && b.x >= -1 && b.x + b.width <= w + 1, w + JSON.stringify(b)); }
  await slide(330, 200); await size(852, 393); await touch('touchEnd'); await calm(); await size(393, 660); await calm();
});
await step('back goes to the list and its place, the address opens again', async () => {
  await go('library'); await p.evaluate(() => scrollTo(0, 300)); await p.waitForTimeout(200); const y = await p.evaluate(() => scrollY), t = p.locator(`.tile[data-id="${some(8)}"]`); await t.evaluate((e) => e.click()); await p.waitForSelector('.shot'); await calm(some(8)); for (const n of [9, 10]) { await older(); await calm(some(n)); }
  await p.reload(); await p.waitForSelector('.shot'); await calm(some(10)); await p.goBack(); await p.waitForSelector('.lib'); await p.waitForSelector('.tile'); await go('item/' + some(8)); await older(); await calm(some(9)); await p.goBack(); await p.waitForSelector('.lib .tile'); assert.ok(y > 0);
  await p.evaluate(() => scrollTo(0, 300)); await p.waitForTimeout(100); await t.evaluate((e) => e.click()); await p.waitForSelector('.shot'); await older(); await calm(some(9)); await p.goBack(); await p.waitForSelector('.lib .tile'); assert.equal(await p.evaluate(() => scrollY), 300);
  await open(some(8)); await touch('touchStart', 200, 200); await p.evaluate(() => { location.hash = 'monitor'; }); await p.waitForSelector('.page.monitor'); await touch('touchEnd'); await p.waitForTimeout(300); assert.equal(await p.evaluate(() => location.hash), '#monitor', 'a finger lifted after leaving changes nothing');
});
await step('trash, undo and favourite stay on the right one', async () => {
  await open(some(8)); await older(); await calm(some(9)); await p.click('text=Move to trash'); await calm(some(10)); await p.waitForSelector('#toast.offers'); await newer(); await calm(some(8)); await p.click('#toast >> text=Undo'); await calm(some(9)); await p.click('.doing >> text=Favourite'); await p.waitForSelector('.doing [aria-pressed="true"]'); assert.equal((await say('sync', { limit: 9000 })).items.find((r) => r[6] & 1 && r[0] === some(9))?.[0], some(9));
  await older(); await calm(some(10)); assert.equal(await p.locator('.doing [aria-pressed="true"]').count(), 0); await newer(); await calm(some(9)); assert.equal(await p.locator('.doing [aria-pressed="true"]').count(), 1);
});
await step('a damaged one says so, and one can go on', async () => {
  await ctx.route(`**/media/${some(12)}*`, (r) => r.fulfill({ body: 'no', contentType: photo(some(12)) ? 'image/jpeg' : 'video/mp4' })); await open(some(11)); await older(); await calm(some(12)); await p.waitForSelector('.slide:not([inert]) .wait >> text=does not open'); await shot('06-damaged', false); await older(); await calm(some(13)); await sharp(); await ctx.unroute(`**/media/${some(12)}*`); await newer(); await calm(some(12)); await p.waitForSelector('.slide:not([inert]) .wait');
});
await step('sizes, dark and light', async () => {
  const video = all.find((x) => x.startsWith('000002') && x.endsWith('v')); await p.evaluate(() => { localStorage.speed = 2e6; }); for (const c of ['dark', 'light']) { await p.emulateMedia({ colorScheme: c }); for (const [w, h] of [[393, 660], [852, 393], [320, 640], [1280, 800]]) { await size(w, h); for (const [k, x] of [['video', some([...Array(9).keys()].find((k) => !photo(some(k)) && k > 1))], ['photo', some(1)], ['unsure', video]]) { if (k !== 'video' && (c === 'light') !== (k === 'photo')) continue; await open(x); await sharp().catch(() => {}); await shot(`10-${k}-${c}-${w}`); } } }
  await size(393, 660);
});
await step('a double tap throws away one, a quick undo comes back, the star shows', async () => {
  const tap = (name) => p.evaluate((n) => [...document.querySelectorAll('.doing button')].find((b) => b.textContent === n).click(), name), left = (await ids()).length;
  for (const gap of [120, 300]) { await open(some(8)); await tap('Move to trash'); await p.waitForTimeout(gap); await tap('Move to trash'); await p.waitForSelector('#toast.offers'); await calm(some(9)); await p.waitForTimeout(700); assert.equal((await ids()).length, left - 1, 'one, ' + gap); assert.ok(await p.locator('.doing >> text=Move to trash').isEnabled()); await p.click('#toast >> text=Undo'); await calm(some(8)); }
  await tap('Move to trash'); await p.waitForSelector('#toast.offers'); await p.evaluate(() => [...document.querySelectorAll('#toast button')].find((b) => b.textContent === 'Undo').click()); await p.waitForTimeout(1200); await calm(some(8)); assert.equal((await ids()).length, left);
  await p.focus('.doing >> text=Favourite'); await p.evaluate(() => { window.stars = 0; const f = () => { if (document.querySelector('.doing .fav svg')?.getAnimations().length) window.stars++; if (window.stars < 3) requestAnimationFrame(f); }; f(); }); const was = await p.locator('.doing [aria-pressed="true"]').count(); if (was) { await p.keyboard.press('Enter'); await p.waitForSelector('.doing [aria-pressed="false"]'); }
  await p.keyboard.press('Enter'); await p.waitForSelector('.doing [aria-pressed="true"]'); await p.waitForFunction(() => window.stars > 2); assert.equal(await p.evaluate(() => document.activeElement.textContent), 'Favourite'); await p.keyboard.press('Enter'); await p.waitForSelector('.doing [aria-pressed="false"]');
});
await step('only the picture grows when it opens, not its glow', async () => {
  await go('library'); await p.waitForSelector('.tile'); const run = await p.evaluate((h) => new Promise((ok) => { location.hash = h; const f = () => { const e = document.querySelector('.shot > .window'); e ? ok([e.parentNode.getAnimations().length, e.getAnimations().length]) : requestAnimationFrame(f); }; f(); }), 'item/' + some(8)); assert.deepEqual(run, [0, 1]); await calm(some(8));
});
await step('a lost request while the list loads is asked again', async () => {
  let lost = 0; await ctx.route('**/api/cmd', async (r) => { const q = r.request().postDataJSON(); if (q.cmd !== 'sync' || q.since != null) return r.continue(); if (q.before && lost++ < 1) return r.abort(); if (q.before) return r.continue(); const v = await (await r.fetch()).json(); v.items = v.items.slice(0, all.indexOf(some(6))); v.more = true; await r.fulfill({ json: v }); });
  await p.evaluate((h) => { location.hash = h; }, 'item/' + some(3)); await p.reload(); await p.waitForSelector('.shot'); await calm(some(3)); await p.waitForTimeout(3500); assert.ok(lost > 1, 'asked again'); for (const n of [4, 5, 6, 7]) { await older(); await calm(some(n)); assert.ok((await row('File name')).endsWith(photo(some(n)) ? '.jpg' : '.mp4')); }
  await ctx.unroute('**/api/cmd');
});
await step('thousands of them', async () => {
  await ctx.route('**/api/cmd', async (r) => { const q = r.request().postDataJSON(); if (q.cmd !== 'sync' || q.since != null) return r.continue(); const v = await (await r.fetch()).json(); if (!q.before) v.items = v.items.concat(Array.from({ length: 9000 }, (_, n) => [`000000-${String(9e8 - n * 6e4).padStart(10, '0')}v`, 'motion', 20, 1e6, 1296, 972, 0])).sort((a, b) => a[0] < b[0] ? 1 : -1); v.more = false; await r.fulfill({ json: v }); });
  const x = (n) => `000000-${String(9e8 - n * 6e4).padStart(10, '0')}v`; await p.evaluate((h) => { location.hash = h; }, 'item/' + x(8000)); await p.reload(); await p.waitForSelector('.shot'); await calm(x(8000)); await older(); await calm(x(8001)); await newer(); await calm(x(8000)); assert.equal(await at(), 0); assert.equal(await p.locator('.slide').count(), 7); await ctx.unroute('**/api/cmd');
});
problems.splice(0, 1e3, ...problems.filter((x) => !/404|ERR_/.test(x)));
await finish();
