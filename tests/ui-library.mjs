import { p, ctx, step, shot, go, signIn, finish, assert, data, problems } from './uikit.mjs';
import { readdirSync, copyFileSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
{ const f = readdirSync(join(data, 'thumbs')), c = ['c9d4d8', '20262b', '6d7f5a', 'e8dcc0', '3c4f66', '8a5a44'];
  c.forEach((x, n) => execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `gradients=size=480x360:c0=0x${x}:c1=0x${c[(n + 2) % 6]}:x0=0:y0=${n * 60}:x1=480:y1=360`, '-frames:v', '1', '-threads', '1', join(data, `t${n}.jpg`)]));
  f.forEach((x, n) => copyFileSync(join(data, `t${n % 6}.jpg`), join(data, 'thumbs', x))); }
const tiles = p.locator('.tile'), hash = () => p.evaluate(() => location.hash), menuPick = async (t) => { await p.click('[aria-label="Show and select"]'); await p.locator('.menu >> text=' + t).click(); };
const firstInSight = () => p.evaluate(() => { const r = document.querySelector(".tile").getBoundingClientRect(), t = document.querySelector("nav.tabs").getBoundingClientRect().top; return r.bottom <= (t > 9 ? t : innerHeight); });
const sync = () => p.evaluate(async () => (await (await fetch('/api/cmd', { method: 'POST', headers: { 'x-picam': '1', 'content-type': 'application/json' }, body: '{"cmd":"sync","limit":2000}' })).json()).items);
const drag = (sel, from, to) => p.evaluate(([sel, from, to]) => {
  const e = document.querySelector(sel), b = e.getBoundingClientRect(), y = b.top + b.height / 3;
  const fire = (type, x) => { const t = new Touch({ identifier: 1, target: e.firstChild, clientX: x, clientY: y }); e.firstChild.dispatchEvent(new TouchEvent(type, { bubbles: true, touches: type === 'touchend' ? [] : [t], changedTouches: [t] })); };
  fire('touchstart', from); for (let i = 1; i < 5; i++) fire('touchmove', from + (to - from) * i / 4); fire('touchend', to);
}, [sel, from, to]);
const clean = async () => assert.doesNotMatch(await p.locator('.picks').innerText(), /false/), size = (w, h) => p.setViewportSize({ width: w, height: h });
let held = []; const hold = () => ctx.route('**/media/**', (r) => { held.push(r); }), free = async () => { await ctx.unroute('**/media/**'); for (const r of held.splice(0)) await r.continue().catch(() => {}); };
await signIn();
let total;
await step('all is the first view, tiles in sight', async () => {
  await go('library'); await tiles.first().waitFor(); assert.equal(await p.locator('.seg >> text="All"').getAttribute('aria-pressed'), 'true'); assert.ok(await firstInSight());
  const w = await p.evaluate(() => [...document.querySelectorAll('.tile')].slice(0, 9).map((e) => e.getBoundingClientRect().width)); assert.ok(w.every((x) => x > 128 && x < 132), String(w));
  assert.equal(await p.locator('.tile .mine').count() > 0, true); await shot('01-all', false);
});
await step('the rest by scrolling, place kept, no pictures again', async () => {
  total = (await sync()).filter((i) => !(i[6] & 2)).length; const first = await tiles.count(); assert.ok(first < total, `${first} of ${total}`);
  for (let i = 0; i < 40 && await tiles.count() < total; i++) { await p.evaluate(() => scrollTo(0, 1e6)); await p.waitForTimeout(60); } assert.equal(await tiles.count(), total);
  await p.evaluate(() => scrollTo(0, 1500)); await p.waitForTimeout(400); await shot('02-scrolled', false);
  const seen = [], on = (r) => seen.push(new URL(r.url()).pathname); p.on('request', on); await go('monitor'); await go('library');
  const near = () => p.evaluate(() => scrollY); assert.ok(Math.abs(await near() - 1500) < 40, 'place is kept'); assert.deepEqual(seen.filter((x) => x.startsWith('/thumb')), [], 'pictures are not loaded again'); p.off('request', on);
  await p.evaluate(() => { const e = document.elementFromPoint(200, 400).closest('.tile'); e.click(); }); await p.waitForSelector('.shot'); await p.click('[aria-label="Back to the library"]'); await tiles.first().waitFor(); assert.ok(Math.abs(await near() - 1500) < 40, 'place is kept after a recording');
});
await step('menu, filter and its chip', async () => {
  await p.click('[aria-label="Show and select"]'); await p.waitForTimeout(100); await shot('03-menu', false); await p.locator('.menu >> text=Photos').click(); await p.waitForFunction(() => document.querySelectorAll('.tile').length === 1); await shot('04-filter', false);
  await p.reload(); await p.waitForSelector('.chip'); assert.equal(await tiles.count(), 1, 'the filter is remembered'); await p.click('.chip'); await p.waitForFunction(() => document.querySelectorAll('.tile').length > 9);
  await menuPick('Favourites'); await p.waitForFunction(() => document.querySelectorAll('.tile').length === 1); await p.click('.chip');
});
await step('select, trash and undo', async () => {
  await menuPick('Select'); await tiles.nth(1).click(); await tiles.nth(2).click(); assert.equal(await p.locator('.tile[aria-checked="true"]').count(), 2); assert.equal(await hash(), '#library'); await clean(); await shot('05-select', false);
  const ids = await p.locator('.tile[aria-checked="true"]').evaluateAll((l) => l.map((e) => e.dataset.id));
  await p.click('.picks >> text=Move to trash'); await p.waitForSelector('#toast.show.offers'); assert.equal(await p.locator(`.lib .tile[data-id="${ids[0]}"]`).count(), 0); await shot('06-undo', false);
  await p.click('#toast >> text=Undo'); await p.waitForSelector(`.tile[data-id="${ids[0]}"]`); await p.waitForSelector(`.tile[data-id="${ids[1]}"]`);
  await menuPick('Select'); await p.click('.picks >> text="All"'); await p.waitForSelector(`text=${total} selected`); await p.click('.picks >> text=None'); await p.click('.picks >> text=Done'); assert.equal(await p.locator('.tile[role]').count(), 0);
});
const saveB = (x) => p.locator('.saves button', { hasText: x }), isBig = async (x) => assert.equal(await p.locator('.saves .primary').textContent(), x);
await step('save several to photos', async () => {
  await p.waitForTimeout(300);
  await menuPick('Select'); await isBig('Save to Photos'); assert.ok(await saveB('Save to Photos').isDisabled()); for (const n of [0, 1, 3]) await tiles.nth(n).click(); await p.waitForSelector('text=/^3 selected, [\\d.]+ [kM]B$/'); await shot('06-several', false);
  await hold(); await saveB('Save to Photos').click(); await p.waitForSelector('.picks >> text=Cancel'); await clean(); await shot('06-several-saving', false); await free(); await p.waitForFunction(() => window.shared || document.body.textContent.includes('Open the menu')); if (!await p.evaluate(() => window.shared)) { await shot('06-several-ready', false); await p.click('text=Open the menu'); }
  const x = await p.evaluate(() => window.shared); assert.equal(x.all.length, 3); assert.equal(new Set(x.all).size, 3); await isBig('Save to Photos'); await p.evaluate(() => { delete window.shared; }); await p.click('.picks >> text=Done');
});
await step('without the certificate: files first, several as zip', async () => {
  await p.evaluate(() => { localStorage.plain = 1; }); await p.reload(); await tiles.first().waitFor(); await menuPick('Select'); await isBig('Save to Files'); await tiles.nth(0).click(); await tiles.nth(1).click(); await shot('06-plain', false);
  const [d] = await Promise.all([p.waitForEvent('download'), saveB('Save to Files').click()]); assert.match(d.suggestedFilename(), /^picam_[\d_-]+\.zip$/); assert.equal(readFileSync(await d.path()).readUInt32LE(0), 0x04034b50); assert.equal(await p.locator('html.banner').count(), 0, 'only where there is a banner');
  await saveB('Save to Photos').click(); await p.waitForSelector('dialog >> text=Photos needs the secure page'); await shot('06-needs', false); await p.click('dialog >> text=Cancel'); await p.click('.picks >> text=Done');
  await tiles.first().click(); await p.waitForSelector('.shot'); await isBig('Save to Files'); await shot('06-plain-item', false); const [e] = await Promise.all([p.waitForEvent('download'), saveB('Save to Files').click()]); assert.match(e.suggestedFilename(), /^picam_.*\.(mp4|jpg)$/);
  await saveB('Save to Photos').click(); await p.click('dialog >> text=Show me how'); await p.waitForFunction(() => location.hash === '#settings/secure');
});
await step('brave: the tabs move above its banner, and back', async () => {
  await p.evaluate(() => { localStorage.brave = 1; }); await go('library'); await p.reload(); await tiles.first().waitFor(); const low = () => p.evaluate(async () => { document.body.offsetHeight; await Promise.all(document.querySelector('.tabs').getAnimations().map((a) => a.finished.catch(() => {}))); }).then(() => p.evaluate(() => Math.round(innerHeight - document.querySelector('.tabs').getBoundingClientRect().bottom))); assert.equal(await low(), 0);
  await tiles.first().click(); await p.waitForSelector('.shot'); await Promise.all([p.waitForEvent('download'), saveB('Save to Files').click()]); assert.equal(await low(), 56); await shot('06-brave', false); await go('live'); await shot('06-brave-live', false); assert.ok(await p.evaluate(() => document.documentElement.scrollHeight <= innerHeight), 'live does not scroll');
  await p.waitForFunction(() => !document.querySelector('html.banner'), null, { timeout: 3000 }); assert.equal(await low(), 0);
  let n = 1; await ctx.route('**/api/saving', (r) => r.fulfill({ json: { n } })); await go('library'); await tiles.first().click(); await p.waitForSelector('.shot'); await Promise.all([p.waitForEvent('download'), saveB('Save to Files').click()]);
  await p.waitForTimeout(3000); assert.equal(await low(), 56); n = 0; await p.waitForFunction(() => !document.querySelector('html.banner'), null, { timeout: 1000 }); await ctx.unroute('**/api/saving');
  await p.evaluate(() => { delete localStorage.brave; delete localStorage.plain; }); await go('library'); await p.reload(); await tiles.first().waitFor();
});
await step('selecting on its side, and a whole day', async () => {
  await menuPick('Select'); await tiles.nth(0).click(); for (const [w, h] of [[852, 393], [667, 375]]) {
    await size(w, h); await p.evaluate(() => scrollTo(0, 330)); await shot('06-side-' + w, false); const [part, low] = await p.evaluate(() => { let n = 0, all = 0; for (let x = 4; x < innerWidth; x += 8) for (let y = 4; y < innerHeight; y += 8) { all++; if (document.elementFromPoint(x, y)?.closest('.tile')) n++; } return [n / all, Math.min(...[...document.querySelectorAll('.picks button')].flatMap((b) => { const r = b.getBoundingClientRect(); return [r.width, r.height]; }))]; });
    console.log(`     ${w}x${h}: ${(part * 100).toFixed(0)} % to tap on`); assert.ok(part >= 0.35, String(part)); assert.ok(low >= 44, String(low));
  }
  await size(393, 852); await p.click('.picks >> text=Done'); await p.evaluate(() => scrollTo(0, 0)); assert.equal(await p.locator('.whole:visible').count(), 0, 'only while selecting');
  await menuPick('Select'); const n = +(await p.locator('.dayname .muted').first().textContent()).split(' ')[0]; await p.locator('.whole').first().click(); await p.waitForSelector(`.picks >> text=${n} selected`); await shot('06-day', false); await p.click('.whole >> text=Clear'); await p.waitForSelector('text=Tap what you want'); await p.click('.picks >> text=Done');
});
await step('a new recording moves nothing under the finger', async () => {
  const known = async () => (await sync()).length, make = async () => { const n = await known(); await p.evaluate(() => fetch('/api/cmd', { method: 'POST', headers: { 'x-picam': '1', 'content-type': 'application/json' }, body: '{"cmd":"photo"}' })); while (await known() === n) await p.waitForTimeout(50); await p.waitForTimeout(500); };
  const at = () => p.evaluate(() => [...document.querySelectorAll('.tile')].slice(0, 9).map((e) => { const r = e.getBoundingClientRect(); return [e.dataset.id, Math.round(r.x), Math.round(r.y)].join(); })), first = () => tiles.first().getAttribute('data-id'), changed = (x) => p.waitForFunction((y) => document.querySelector('.tile').dataset.id !== y, x);
  let top = await first(); await make(); assert.notEqual(await first(), top, 'at the top it comes at once'); top = await first();
  await p.evaluate(() => scrollTo(0, 150)); let was = await at(); await make(); assert.deepEqual(await at(), was); await p.evaluate(() => scrollTo(0, 0)); await changed(top); top = await first();
  await menuPick('Select'); was = await at(); await make(); assert.deepEqual(await at(), was); await p.click('.picks >> text=Done'); await changed(top); top = await first();
  await menuPick('Select'); for (const i of [0, 1, 2]) await tiles.nth(i).click(); await p.click('.picks >> text=Move to trash'); await changed(top); await p.evaluate(async (ids) => { await fetch('/api/cmd', { method: 'POST', headers: { 'x-picam': '1', 'content-type': 'application/json' }, body: JSON.stringify({ cmd: 'delete', ids }) }); }, (await sync()).filter((r) => r[0].startsWith('000003') && r[6] & 2).map((r) => r[0]));
});
await step('timeline, a day', async () => {
  await p.click('.seg >> text=Day'); await p.waitForSelector('.bars.hours'); await p.waitForSelector('.dayhead h2 >> text=Today'); await shot('07-today', false); for (let i = 0; i < 3 && !(await p.locator('h2', { hasText: 'Yesterday' }).count()); i++) await p.click('[aria-label="The day before"]');
  assert.equal(await p.locator('.lib > .tiles .tile').count(), 9); assert.ok(await firstInSight()); assert.equal(await p.locator('.key').count(), 1, 'both kinds: a legend');
  const above = await p.evaluate(() => document.querySelector('.bars').getBoundingClientRect().top); assert.ok(above < 150, `controls take ${above}`); await shot('07-day', false); await shot('07-day-full');
});
await step('three hours of the day', async () => {
  assert.match(await p.locator('.dayhead p').textContent(), /^Movement 7 times, last at 18:20$/); const w = await p.evaluate(() => document.querySelector('.pole').getBoundingClientRect().width); assert.ok(w > 28, 'wide bars: ' + w); await size(320, 640); const small = await p.evaluate(() => document.querySelector('.bars button').getBoundingClientRect().width); await size(393, 852); assert.ok(small >= 28, 'also on a small phone: ' + small);
  await p.click('[aria-label^="12:00 to 15:00"]'); await p.waitForFunction(() => document.querySelectorAll('.tile').length < 9); await shot('07-two-hours', false); await p.click('[aria-label^="12:00 to 15:00"]'); await p.waitForFunction(() => document.querySelectorAll('.lib > .tiles .tile').length === 9);
  await drag('.field-of-time', 100, 300); await p.waitForFunction(() => !document.querySelector('.dayhead h2').textContent.includes('Yesterday')); await p.waitForTimeout(100); await drag('.field-of-time', 300, 100); await p.waitForSelector('.dayhead h2 >> text=Yesterday');
  await p.click('[aria-label^="12:00 to 15:00"]'); await p.locator('.tile[data-id$="0043210000v"]').click(); await p.waitForFunction(() => location.hash.endsWith('0043210000v')); await p.waitForFunction(() => { const v = document.querySelector('.screen video'); return v?.readyState >= 2 && v.currentTime > 0; });
  assert.equal(await p.locator('.primary').count(), 1); await shot('08-recording', false);
});
const cdp = await ctx.newCDPSession(p), touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
await step('saving goes on while one looks at something else', async () => {
  await p.evaluate(() => { window.awake = []; Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request: async () => { awake.push('on'); return { release: () => awake.push('off') }; } } }); delete window.shared; });
  const at = await hash(), cancel = p.locator('.saves >> text=Cancel'); await hold(); await saveB('Save to Photos').click(); await cancel.waitFor(); await p.click('text=Older'); await p.waitForFunction((x) => location.hash !== x, at); await isBig('Save to Photos');
  await saveB('Save to Photos').click(); await p.waitForSelector('#toast >> text=Another one is still loading'); assert.equal(await cancel.count(), 0, 'one at a time'); await p.click('text=Newer'); await p.waitForFunction((x) => location.hash === x, at); await cancel.waitFor(); await cancel.click(); await isBig('Save to Photos');
  await saveB('Save to Photos').click(); await cancel.waitFor(); await go('live'); await p.waitForSelector('.page.live'); await free(); await p.waitForSelector('#toast.show >> text=Ready for Photos'); await shot('08-ready', false); assert.equal(await p.evaluate(() => window.shared), undefined);
  await p.click('#toast >> text=Open the menu'); assert.match(await p.evaluate(() => shared.name), /mp4$/); assert.deepEqual(await p.evaluate(() => awake), ['on', 'off', 'on', 'off'], 'the screen stays on meanwhile'); await go(at.slice(1)); await isBig('Save to Photos'); await p.evaluate(() => { delete window.shared; });
});
await step('keyboard: arrows in the menu', async () => {
  const at = await hash(), on = () => p.evaluate(() => document.activeElement.getAttribute('aria-label') || document.activeElement.textContent); await go('library'); await p.focus('[aria-label="Show and select"]'); await p.keyboard.press('Enter'); await p.waitForSelector('.menu'); assert.equal(await on(), 'Everything'); await p.keyboard.press('ArrowDown'); assert.equal(await on(), 'Videos'); await p.keyboard.press('ArrowUp'); await p.keyboard.press('ArrowUp'); assert.equal(await on(), 'Trash'); await p.keyboard.press('Home'); await p.keyboard.press('Enter'); assert.equal(await on(), 'Show and select'); await go(at.slice(1));
});
await step('save to photos', async () => { await saveB('Save to Photos').click(); await p.waitForFunction(() => window.shared || document.querySelector('.saves').textContent.includes('Open the menu')); if (!await p.evaluate(() => window.shared)) await p.click('.saves >> text=Open the menu'); const x = await p.evaluate(() => window.shared); assert.equal(x.type, 'video/mp4'); assert.ok(x.size > 1000 && /mp4$/.test(x.name)); await p.waitForSelector('text=Save to Photos'); });
await step('the other way to save', async () => { const [d] = await Promise.all([p.waitForEvent('download'), saveB('Save to Files').click()]); assert.match(d.suggestedFilename(), /^picam_\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d\.(mp4|jpg)$/); });
await step('trash goes on to the next, undo comes back', async () => {
  const at = await hash(); await p.click('text=Move to trash'); await p.waitForFunction((x) => location.hash !== x && location.hash.startsWith('#item/'), at); await p.waitForSelector('#toast.offers'); await shot('10-trashed', false); await p.click('#toast >> text=Undo'); await p.waitForFunction((x) => location.hash === x, at); await p.waitForSelector('text=Move to trash');
  await p.click('.doing >> text=Favourite'); await p.waitForSelector('.doing [aria-pressed="false"]'); await p.click('.doing >> text=Favourite'); await p.waitForSelector('.doing [aria-pressed="true"]');
  await p.click('text=Move to trash'); await p.waitForFunction((x) => location.hash !== x, at);
});
await step('trash view', async () => {
  await go('library'); await menuPick('Trash'); await p.waitForFunction(() => document.querySelectorAll('.tile').length === 2); await p.waitForTimeout(300); await shot('11-trash', false);
  await menuPick('Videos'); await p.waitForSelector('.chip >> text=Videos'); await p.click('.chip'); await menuPick('Select'); await clean(); await tiles.first().click(); await clean(); await shot('12-trash-select', false); await p.click('.picks >> text=Restore'); await p.waitForFunction(() => document.querySelectorAll('.tile').length === 1);
  await tiles.first().click(); await p.waitForSelector('text=Delete for good'); await shot('13-trash-item', false);
  await p.click('text=Delete for good'); await p.waitForSelector('dialog[open]'); const [no, yes] = await p.locator('dialog button').evaluateAll((l) => l.map((b) => [b.textContent, b.getBoundingClientRect().x, b === document.activeElement])); assert.deepEqual([no[0], no[2], yes[0]], ['Cancel', true, 'Delete for good']); assert.ok(no[1] < yes[1]); await shot('13-ask', false); const kept = (await sync()).length;
  await p.goBack(); await p.waitForSelector('.lib'); assert.equal(await p.locator('dialog[open]').count(), 0, 'back closes the question'); await p.waitForTimeout(200); assert.equal((await sync()).length, kept);
  await p.click('text=Empty the trash'); await p.waitForSelector('dialog[open]'); await p.click('dialog >> text=Delete for good'); await p.waitForSelector('text=The trash is empty'); await shot('14-trash-empty', false); await p.click('[aria-label="Back to the library"]'); await p.waitForSelector('.bars.hours');
});
await step('week and month', async () => {
  const scale = (x) => p.click('.seg >> text=' + x);
  await scale('Week'); assert.equal(await p.locator('.bars.days button').count(), 7); await shot('16-week', false); await p.click('[aria-label="The week before"]'); await p.waitForTimeout(100); assert.ok(await tiles.count()); await shot('16-week-before', false);
  await scale('Month'); await p.waitForSelector('.month button'); await shot('17-month', false); const b = p.locator('.month .some').first(), n = +(await b.locator('.measured').textContent()); await b.click(); await p.waitForSelector('.bars.hours'); assert.equal(await p.locator('.lib > .tiles .tile').count(), n); assert.equal(await p.locator('.seg [aria-pressed="true"]').textContent(), 'Day');
  await scale('Week'); await p.locator('.bars.days button:not(:disabled)').first().click(); await p.waitForSelector('.bars.hours'); await p.evaluate(() => scrollTo(0, 0));
});
await step('correct uncertain times', async () => { await p.click('text=Set the time'); await p.waitForSelector('dialog[open]'); await shot('18-fix-time', false); await p.click('text=Correct the times'); await p.waitForFunction(() => !document.body.textContent.includes('Time uncertain')); });
await step('the cut-out of the phone, and 200 %', async () => {
  const c = await ctx.newCDPSession(p), insets = (x) => c.send('Emulation.setSafeAreaInsetsOverride', { insets: { left: x, right: x, top: 0, bottom: x && 21 } }); await size(852, 393); await insets(59); await go('library'); await p.click('.seg >> text="All"');
  for (const x of ['library', 'settings', 'monitor']) { await go(x); const out = await p.evaluate(() => [...document.querySelectorAll('main :is(h1, h2, button, a, .cap)')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 1 && (r.left < 58 || r.right > innerWidth - 58); }).map((e) => e.outerHTML.slice(0, 60))); assert.deepEqual(out, [], x); await shot('19-side-' + x, false); } await insets(0);
  await size(197, 426); await go('library'); const over = await p.evaluate(() => [...document.querySelectorAll('.dayname')].filter((d) => { const [a, b] = [...d.children].map((e) => e.getBoundingClientRect()); return b && a.right > b.left && a.bottom > b.top + 1 && b.bottom > a.top + 1; }).length); await p.screenshot({ path: process.argv[2] + '/19-double.png' }); assert.equal(over, 0, 'words on words'); await size(393, 852);
});
await step('the current tab is marked without moving anything', async () => {
  for (const w of [393, 320, 1280]) { await size(w, 800); const where = []; for (const x of ['live', 'library', 'monitor', 'settings']) { await p.evaluate((y) => { location.hash = y; }, x); await p.waitForSelector('.page.' + x); where.push(await p.evaluate(() => [...document.querySelectorAll('.tabs a')].map((a) => { const g = document.createRange(); g.selectNodeContents(a.lastChild); return [a, a.firstChild, g].map((e) => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map((v) => Math.round(v * 100)).join(); }).join(); }).join('|'))); } assert.equal(new Set(where).size, 1, String(w)); }
  await size(393, 852); await go('library'); assert.ok(await p.evaluate(() => { const s = [...document.querySelectorAll('.tabs a svg')].map((e) => getComputedStyle(e).strokeWidth); return s[1] !== s[0] && s[0] === s[2]; }), 'not by colour alone');
  const edge = await p.evaluate(() => { const lum = (c) => { const g = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d'); g.fillStyle = c; g.fillRect(0, 0, 1, 1); const [r, gr, b] = [...g.getImageData(0, 0, 1, 1).data].map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * gr + 0.0722 * b; }, s = getComputedStyle(document.querySelector('.seg .mark')).boxShadow; if (s === 'none') return 0; const [a, b] = [lum(s.split(' 0px')[0]), lum(getComputedStyle(document.querySelector('.seg')).backgroundColor)].sort((x, y) => y - x); return (a + 0.05) / (b + 0.05); }); console.log(`     edge of what is chosen ${edge.toFixed(1)} to 1`); assert.ok(edge >= 3);
});
await step('other sizes, light', async () => {
  const id = (await sync()).find((i) => !(i[6] & 2) && i[1] === 'manual')[0], round = async (n) => { for (const [k, x] of [['all', 'All'], ['day', 'Day'], ['week', 'Week'], ['month', 'Month']]) { if (k === 'all') await go('library'); await p.click(`.seg >> text="${x}"`); await p.waitForTimeout(200); if (k === 'all') assert.ok(await firstInSight(), `${n} ${k}: a recording in sight`); await shot(`${n}-${k}`, false); } await go('item/' + id); await p.waitForTimeout(300); await shot(`${n}-item`, false); };
  await p.emulateMedia({ colorScheme: 'light' }); await round('20-light');
  await p.setViewportSize({ width: 320, height: 640 }); await go('library'); await menuPick('Made by you'); await shot('21-small-filter', false); await menuPick('Select'); await tiles.first().click(); await shot('21-small-select', false); await p.click('.picks >> text=Done'); await p.click('.chip'); await round('21-small');
  await p.setViewportSize({ width: 1280, height: 800 }); await round('22-wide-light'); await p.emulateMedia({ colorScheme: 'dark' }); await shot('23-wide-item', false); await go('library'); await p.click('.seg >> text="All"'); await p.evaluate(() => scrollTo(0, 500)); await menuPick('Select'); await tiles.nth(20).click(); await shot('24-wide-select', false);
});
await step('hold selects, a scroll or a tap does not', async () => {
  await p.setViewportSize({ width: 393, height: 852 }); const say = (c, ids) => p.evaluate(([c, ids]) => fetch('/api/cmd', { method: 'POST', headers: { 'x-picam': '1', 'content-type': 'application/json' }, body: JSON.stringify({ cmd: c, ids }) }).then((r) => r.ok), [c, ids]), two = (await sync()).filter((r) => !(r[6] & 2)).slice(-3).map((r) => r[0]), third = two.pop(); assert.ok(await say('trash', two));
  for (const place of ['library', 'library/trash']) {
    await go(place); if (place === 'library') await p.click('.seg >> text="All"'); await tiles.first().waitFor(); await p.evaluate(() => scrollTo(0, 0)); await p.waitForTimeout(200); const b = await tiles.first().boundingBox(), x = b.x + b.width / 2, y = b.y + b.height / 2, picked = () => p.locator('.tile[aria-pressed="true"], .tile.on, li.on .tile').count(), bar = p.locator('.picks:visible'), was = await hash();
    await touch('touchStart', x, y); if (place === 'library') { await p.waitForTimeout(80); assert.ok(await say('trash', [third])); } await p.waitForTimeout(650); assert.equal(await bar.count(), 1, place + ': while the finger is still down'); if (place === 'library') await shot('24-hold', false); await touch('touchEnd'); await p.waitForTimeout(500); assert.equal(await hash(), was, 'it does not open'); assert.match(await bar.innerText(), /1/);
    if (await tiles.count() > 1) { const c = await tiles.nth(1).boundingBox(); await p.touchscreen.tap(c.x + 30, c.y + 30); await p.waitForTimeout(200); assert.match(await bar.innerText(), /2/, 'the next tap picks one more'); }
    await p.click('.picks >> text=Done'); await p.waitForTimeout(150); assert.equal(await bar.count(), 0);
  }
  assert.ok(await say('restore', [...two, third]));
  await go('library'); await tiles.first().waitFor(); const b = await tiles.nth(2).boundingBox(), y = b.y + b.height / 2;
  await touch('touchStart', b.x + 40, y); for (let i = 1; i <= 6; i++) { await touch('touchMove', b.x + 40, y - i * 12); await p.waitForTimeout(16); } await p.waitForTimeout(600); await touch('touchEnd'); assert.equal(await p.locator('.picks:visible').count(), 0, 'a scroll'); await p.evaluate(() => scrollTo(0, 0)); await p.waitForTimeout(200);
  await tiles.first().tap(); await p.waitForSelector('.shot'); assert.match(await hash(), /^#item/, 'a tap opens');
});
await step('5000 recordings stay quick', async () => {
  await p.setViewportSize({ width: 393, height: 852 });
  await ctx.route('**/api/cmd', async (r) => {
    const q = r.request().postDataJSON(); if (q.cmd !== 'sync') return r.continue(); if (q.since != null) return r.continue();
    const v = await (await r.fetch()).json(); if (!q.before) v.items = v.items.concat(Array.from({ length: 5000 }, (_, n) => [`000000-${String(4e8 - n * 6e4).padStart(10, '0')}v`, 'motion', 20, 1e6, 1296, 972, 0])).sort((a, b) => a[0] < b[0] ? 1 : -1);
    v.more = false; await r.fulfill({ json: v });
  });
  await p.evaluate(() => { location.hash = 'library'; }); await p.reload(); await tiles.first().waitFor(); assert.ok(await tiles.count() < 200);
  for (let i = 0; i < 25; i++) { await p.evaluate(() => scrollTo(0, 1e6)); await p.waitForTimeout(30); }
  const [n, ms] = await p.evaluate(async () => { const n = document.querySelectorAll('.tile').length, b = [...document.querySelectorAll('.seg button')], t = performance.now(); b[1].click(); document.body.offsetHeight; document.querySelectorAll('.seg button')[0].click(); document.body.offsetHeight; return [n, performance.now() - t]; });
  console.log(`     ${n} tiles drawn, there and back in ${ms.toFixed(0)} ms`); assert.ok(n > 600 && ms < 400, `${n} tiles, ${ms} ms`);
});
await step('no contact while loading', async () => { await ctx.unroute('**/api/cmd'); await ctx.route('**/api/cmd', (r) => r.request().postDataJSON().cmd === 'sync' ? r.abort() : r.continue()); await p.reload(); await p.waitForSelector('text=The library did not load'); await shot('25-error', false); await ctx.unroute('**/api/cmd'); await p.click('text=Try again'); await tiles.first().waitFor(); problems.splice(0, 1e3, ...problems.filter((x) => !x.includes('ERR_FAILED'))); });
await step('the menu fits on its side and closes when the phone turns', async () => {
  await p.setViewportSize({ width: 852, height: 340 }); await go('library'); await p.click('[aria-label="Show and select"]'); await p.waitForTimeout(400); const m = await p.locator('.menu').boundingBox(); assert.ok(m.y >= 0 && m.y + m.height <= 340, JSON.stringify(m)); await shot('20-menu-side', false);
  await p.locator('.menu >> text=Trash').scrollIntoViewIfNeeded(); const t = await p.locator('.menu >> text=Trash').boundingBox(); assert.ok(t.y + t.height <= 340); await p.setViewportSize({ width: 393, height: 700 }); await p.waitForSelector('.menu', { state: 'detached' }); await p.click('[aria-label="Show and select"]'); await p.click('.menu >> text=Trash'); await p.waitForFunction(() => location.hash === '#library/trash');
});
await finish();
