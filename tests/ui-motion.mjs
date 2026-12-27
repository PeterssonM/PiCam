import { p, step, go, finish, assert, film, travels, calm, motion, props, watch } from './motionkit.mjs';
const hash = () => p.evaluate(() => location.hash), send = (c) => p.evaluate((x) => fetch('/api/cmd', { method: 'POST', headers: { 'x-picam': '1', 'content-type': 'application/json' }, body: JSON.stringify(x) }), c);
const slow = (cmd, how) => p.route('**/api/cmd', (r) => r.request().postDataJSON().cmd === cmd ? how(r) : r.continue());
await go('live'); await send({ cmd: 'arm', on: true }); await p.waitForSelector('.guard >> text=Turn guard off'); await calm();

await step('the mark of the tab glides, turns round, the page is there at once', async () => {
  const all = await film(`() => $('.tabs a[href="#settings"]').click()`, `() => ({ x: at('.tabs .mark').x, page: $('main').className, seen: getComputedStyle($('main')).opacity })`);
  travels(all.map((x) => x.x), 'mark'); assert.ok(all.findIndex((x) => /settings/.test(x.page)) <= 3); assert.ok(all.every((x) => x.seen === '1'), 'no fade of the page');
  travels((await film(`async () => { $('.tabs a[href="#live"]').click(); await wait(160); $('.tabs a[href="#settings"]').click(); }`, `() => at('.tabs .mark').x`)), 'turned', { back: true });
  for (const w of [320, 393, 1280]) { await p.setViewportSize({ width: w, height: 660 }); await calm(); const off = await p.evaluate(() => { const m = document.querySelector('.tabs .mark').getBoundingClientRect(), a = document.querySelector('.tabs [aria-current]').getBoundingClientRect(); return [m.left - a.left, a.right - m.right, m.top - a.top, a.bottom - m.bottom]; }); assert.ok(off.every((x) => x >= -0.5 && x <= 5), `${w}: ${off}`); }
  await p.setViewportSize({ width: 393, height: 660 });
  await p.evaluate(async () => { for (let i = 0; i < 10; i++) { document.querySelectorAll('.tabs a')[i * 3 % 4].click(); await new Promise((r) => setTimeout(r, 25)); } }); await calm(); assert.equal(await hash(), '#settings'); assert.ok(await p.locator('.page.settings').count());
});
await step('play and pause: the shape turns, the name at once', async () => {
  await go('live'); await p.waitForSelector('.play[aria-label="Watch live"]'); await p.waitForTimeout(200); const d = `() => +$('.play .face').getAttribute('d').match(/V([\\d.]+)/)[1]`;
  const start = await film(`() => $('.play').click()`, d, 400); travels(start, 'play', { least: 1, most: 0.95 }); assert.equal(await p.locator('.play').getAttribute('aria-label'), 'Pause');
  await p.waitForSelector('.frame.seen'); assert.equal(await p.evaluate(() => [...document.querySelectorAll('.edge')].length), 2);
  await calm(); const veil = await film(`() => $('.play').click()`, `() => +getComputedStyle($('.back'), '::after').opacity`, 700); travels(veil, 'veil', { most: 0.8 }); assert.equal(veil.at(-1), 0.45); assert.equal(await p.locator('video').count(), 0);
  await p.evaluate(async () => { for (let i = 0; i < 10; i++) { document.querySelector('.play').click(); await new Promise((r) => setTimeout(r, 30)); } }); await p.waitForTimeout(400); assert.equal(await p.locator('.play').getAttribute('aria-label'), 'Watch live'); assert.match(await p.locator('.play .face').getAttribute('d'), /V12L|V12\.0+L|V12$/, 'a triangle again');
});
await step('the buttons fade in and out over the picture', async () => {
  await watch(); await p.waitForSelector('.frame.seen'); await p.waitForTimeout(400); const seen = `() => +getComputedStyle($('.play')).opacity`, tap = `() => { const f = $('.frame'); f.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' })); f.dispatchEvent(new MouseEvent('click', { bubbles: true })); }`;
  travels(await film(tap, seen, 600), 'in', { most: 0.8 }); travels(await film(tap, seen, 600), 'out', { most: 0.8 }); assert.equal(await p.evaluate(() => getComputedStyle(document.querySelector('.play')).backgroundImage), 'none', 'no cloud behind the icon');
});
const line = `() => ({ guard: $('.tabs').dataset.guard, fill: new DOMMatrix(getComputedStyle($('.line i')).transform).a, color: getComputedStyle($('.line')).backgroundColor, over: getComputedStyle($('.line i')).backgroundColor, word: $('.guard .now').textContent, x: at('.shield').x, busy: $('.guard').hasAttribute('aria-busy'), wide: at('.guard strong').width, tall: at('.guard').height })`;
await step('guard: nothing new before the camera said yes, then all together', async () => {
  await slow('arm', async (r) => { await new Promise((ok) => setTimeout(ok, 700)); await r.continue(); });
  const all = await film(`() => $('.guard').click()`, line, 1600), wait = all.filter((x) => x.busy && x.guard === 'on'), moving = all.filter((x) => x.fill > 0 && x.fill < 1);
  assert.ok(wait.length > 20 && wait.every((x) => x.word === 'Turn guard off' && x.color === all[0].color && x.fill === 1), 'as before while it waits'); assert.equal(all.at(-1).guard, 'off'); assert.equal(all.at(-1).word, 'Turn guard on'); assert.equal(all.at(-1).busy, false);
  assert.ok(moving.length >= 4 && moving.every((x) => x.guard === 'off' && x.color === all[0].color && x.over !== x.color), `${moving.length} pictures of the line`); assert.notEqual(all.at(-1).color, all[0].color); assert.equal(new Set(all.map((x) => Math.round(x.x * 10))).size, 1, 'the shield stays'); assert.equal(new Set(all.filter((x) => !x.busy).map((x) => x.tall)).size, 1);
  await p.unroute('**/api/cmd'); await calm();
});
await step('guard: refused, and changed by itself', async () => {
  await slow('arm', (r) => r.fulfill({ status: 400, json: { error: 'Not now.' } })); const no = await film(`() => $('.guard').click()`, line, 500); assert.ok(no.every((x) => x.guard === 'off' && x.word === 'Turn guard on' && x.color === no[0].color && x.fill === 1)); await p.waitForSelector('#toast >> text=Not now.'); await p.unroute('**/api/cmd');
  const alone = await film(`() => fetch('/api/cmd', { method: 'POST', headers: { 'x-picam': '1', 'content-type': 'application/json' }, body: '{"cmd":"arm","on":true}' })`, line, 1500); assert.equal(alone.at(-1).guard, 'on'); assert.ok(alone.every((x) => x.fill === 1), 'at once'); assert.equal(await p.locator('.guard.own').count(), 0);
  await p.evaluate(async () => { for (let i = 0; i < 10; i++) { document.querySelector('.guard').click(); await new Promise((r) => setTimeout(r, 60)); } }); await p.waitForFunction(() => !document.querySelector('.guard[aria-busy]')); await calm(); const [says, is] = await p.evaluate(async () => { const v = await (await fetch('/api/cmd', { method: 'POST', headers: { 'x-picam': '1', 'content-type': 'application/json' }, body: '{"cmd":"status"}' })).json(); return [document.querySelector('.guard .now').textContent, v.detect.paused]; }); assert.equal(says, is ? 'Turn guard on' : 'Turn guard off');
});
const open = `() => $('.opens').click()`, size = `() => { const m = $('.menu'); return m && 100 * new DOMMatrix(getComputedStyle(m).transform).a; }`, away = `() => { const o = $('.over'); o && o.click(); }`;
await step('the hidden words are not read out', async () => { const s = await p.locator('main').ariaSnapshot(); assert.equal((s.match(/button "Turn guard/g) || []).length, 1, JSON.stringify(s)); assert.equal((s.match(/button "(Record now|Stop recording)/g) || []).length, 1, JSON.stringify(s)); });
await step('photo choices grow from their button, and go back', async () => {
  await p.evaluate(() => { document.activeElement.blur(); }); travels(await film(open, size), 'in', { most: 0.8 }); assert.equal(await p.locator('.opens').getAttribute('aria-expanded'), 'true'); assert.equal(await p.evaluate(() => document.activeElement.closest('.menu') !== null), true);
  const [m, b, from] = await p.evaluate(() => { const m = document.querySelector('.menu'), r = m.getBoundingClientRect(), b = document.querySelector('.opens').getBoundingClientRect(); return [[r.left, r.bottom], [b.left, b.right, b.top], getComputedStyle(m).transformOrigin.split(' ').map(parseFloat)]; }); assert.ok(m[0] + from[0] > b[0] && m[0] + from[0] < b[1] && b[2] - m[1] < 8);
  travels(await film(away, size), 'out', { least: 2, most: 0.8 }); assert.equal(await p.locator('.over').count(), 0, 'really gone'); assert.equal(await p.evaluate(() => document.activeElement.className), 'opens');
  travels(await film(`async () => { $('.opens').click(); await wait(170); $('.over').click(); }`, size), 'turned', { back: true, least: 2, most: 0.9 }); assert.equal(await p.locator('.over').count(), 0);
  await p.evaluate(async () => { for (let i = 0; i < 10; i++) { const o = document.querySelector('.over'); o && !o.inert ? o.click() : document.querySelector('.opens').click(); await new Promise((r) => setTimeout(r, 40)); } }); await calm(); assert.equal(await p.locator('.menu').count(), 0); assert.equal(await p.locator('.opens').getAttribute('aria-expanded'), 'false');
  await p.focus('.opens'); await p.keyboard.press('Enter'); await p.waitForSelector('.menu'); await p.keyboard.press('Escape'); await p.waitForSelector('.menu', { state: 'detached' }); await p.keyboard.press('Enter'); await p.waitForSelector('.menu'); await p.keyboard.press('Tab'); await p.waitForSelector('.menu', { state: 'detached' });
});
await step('a press beside an open menu only closes it', async () => {
  await go('library'); await p.waitForSelector('.tile'); const b = await p.locator('.tile').nth(3).boundingBox(), tap = () => p.touchscreen.tap(b.x + 20, b.y + 60), click = () => p.mouse.click(b.x + 20, b.y + 60);
  for (const press of [tap, click]) { await p.click('[aria-label="Show and select"]'); await p.waitForTimeout(260); await press(); await p.waitForSelector('.menu', { state: 'detached' }); await p.waitForTimeout(150); assert.equal(await hash(), '#library'); }
  await tap(); await p.waitForFunction(() => location.hash.startsWith('#item/')); await p.click('.tabs a[href="#library"]'); await p.waitForSelector('.lib');
  await p.click('[aria-label="Show and select"]'); await p.locator('.menu >> text=Photos').click(); await p.waitForSelector('.chip'); assert.equal(await p.locator('.menu >> visible=true').count() <= 1, true); await p.click('.chip'); await p.waitForSelector('.menu', { state: 'detached' });
  await p.click('[aria-label="Show and select"]'); await p.locator('.menu >> text=Trash').click(); await p.waitForSelector('h1 >> text=Trash'); assert.equal(await p.locator('.menu').count(), 0, 'gone with the page');
});
await step('questions come and go, the answer counts at once', async () => {
  await go('settings/restart'); const see = `() => { const d = $('dialog'); return d && 100 * new DOMMatrix(getComputedStyle(d.firstChild).transform).a; }`; await p.focus('text=Restart the Pi');
  travels(await film(`() => [...document.querySelectorAll('button')].find((b) => b.textContent === 'Restart the Pi').click()`, see), 'in', { most: 0.8 }); assert.equal(await p.evaluate(() => document.activeElement.textContent), 'Cancel');
  travels(await film(`() => $('dialog [value="no"]').click()`, see), 'out', { least: 2, most: 0.8 }); assert.equal(await p.locator('dialog').count(), 0); assert.equal(await p.evaluate(() => document.activeElement.textContent), 'Restart the Pi', 'the focus is back');
  await p.click('text=Restart the Pi'); await p.waitForSelector('dialog[open]'); await p.keyboard.press('Escape'); await p.waitForSelector('dialog', { state: 'detached' });
  await p.click('text=Restart the Pi'); await p.waitForTimeout(250); assert.equal(await p.evaluate(() => { document.querySelector('dialog [value="no"]').click(); const b = document.querySelector('.pref-back').getBoundingClientRect(); return document.elementFromPoint(b.x + 9, b.y + 20).closest('.pref-back') !== null; }), true, 'the page can be used while the question goes'); await p.waitForSelector('dialog', { state: 'detached' });
});
await step('messages rise and leave nothing behind', async () => {
  await go('live'); await p.click('text=Take photo'); await calm(); const y = `() => $('#toast.show') ? new DOMMatrix(getComputedStyle($('#toast')).transform).f : null`;
  travels(await film(`() => $('.menu button').click()`, y, 1200), 'in', { least: 3, most: 0.8 }); await p.waitForSelector('#toast >> text=Photo saved'); await go('monitor'); assert.ok(await p.locator('#toast.show').count(), 'its choice stays on the next page');
  await p.waitForFunction(() => !document.querySelector('#toast.show'), null, { timeout: 9000 }); await p.waitForFunction(() => !document.querySelector('#toast').childNodes.length, null, { timeout: 1000 }); assert.equal(await p.locator('#toast button').count(), 0); assert.equal(await p.evaluate(() => document.querySelector('#toast').inert), false, 'it can speak again');
});
await step('less motion: only fades', async () => {
  await motion(false); await go('live'); const seen = new Set(), look = async () => { for (const k of await props()) seen.add(k); };
  const tryIt = async (f) => { await f(); await look(); await p.waitForTimeout(30); await look(); };
  await tryIt(() => p.click('text=Take photo')); assert.ok(seen.has('opacity'), 'a fade is left'); await tryIt(() => p.keyboard.press('Escape')); await p.waitForSelector('.menu', { state: 'detached' });
  await tryIt(() => p.evaluate(() => document.querySelector('.guard').click())); await p.waitForTimeout(300); await tryIt(() => p.evaluate(() => document.querySelector('.play').click())); for (const x of ['library', 'monitor', 'settings', 'settings/restart', 'settings', 'live']) await tryIt(() => p.evaluate((y) => { location.hash = y; }, x));
  await go('settings/restart'); await tryIt(() => p.click('text=Restart the Pi')); await tryIt(() => p.click('dialog >> text=Cancel')); await p.waitForSelector('dialog', { state: 'detached' });
  const moving = [...seen].filter((k) => !['opacity', 'color', 'backgroundColor', 'visibility'].includes(k) && !/^border.*Color$/.test(k)); assert.deepEqual(moving, [], moving.join());
});
await finish();
