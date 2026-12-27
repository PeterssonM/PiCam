import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { p, data, step, shot, go, signIn, finish, assert, procs, T } from './uikit.mjs';

const pretend = (x) => p.evaluate((v) => { window.pretend = v; }, x);
const PI = { disk: { free: 17.6e9, total: 31.3e9, reserve: 1500 * 1048576, full: false }, health: { temp: 61.3, throttled: 0x50000, dips: 0, dip_up: null, mhz: 700, load: 12, mem: 640, mem_all: 861, core: 1.2875 } };
await p.context().addInitScript((x) => {
  window.pretend = x;
  const put = (v) => { if (v?.health && v.disk && window.pretend) { Object.assign(v.health, window.pretend.health); Object.assign(v.disk, window.pretend.disk); } return v; };
  const parse = JSON.parse, json = Response.prototype.json;
  JSON.parse = (...a) => put(parse(...a));
  Response.prototype.json = async function () { return put(await json.call(this)); };
}, PI);
{
  const start = new Date(); start.setHours(0, 0, 0, 0);
  const end = (Date.now() - start.getTime()) / 1000 + 86400, HOUR = 3600, DAY = 86400; let csv = 'time\n';
  for (let u = Math.ceil(end - 29 * DAY); u < end; u += 300) {
    const ago = end - u; if (ago > 12 * DAY && ago < 14 * DAY || ago > 9 * HOUR && ago < 12 * HOUR) continue;
    const warm = 58 + 6 * Math.sin((u / HOUR - 9) / 24 * 2 * Math.PI) + 2 * Math.sin(u / 5000) + (Math.abs(ago - 5 * DAY) < 2 * HOUR ? 8 : 0), free = Math.max(1500, ago > 6 * DAY ? 27000 - (29 * DAY - ago) / DAY * 1900 : 26000 - (6 * DAY - ago) / DAY * 1550);
    csv += `x,aaaaaaaa,${u},${warm.toFixed(1)},${Math.abs(ago - 4 * HOUR) < 150 || Math.abs(ago - 3 * DAY) < 150 ? '0x1' : '0x0'},700,6,1,0,0,0,8,${free | 0},0\n`;
  }
  writeFileSync(join(T, 'health.csv'), csv);
}
const views = async (n) => {
  for (const [w, h2] of [[320, 640], [1280, 800]]) { await p.setViewportSize({ width: w, height: h2 }); await p.waitForTimeout(300); await shot(`${n}-${w}`); await inside(); }
  await p.setViewportSize({ width: 393, height: 852 }); await p.waitForTimeout(300);
};
const inside = async () => {
  const g = await p.evaluate(() => [...document.querySelectorAll('.graph')].map((e) => { const o = e.getBoundingClientRect(); return { y: [...e.querySelectorAll('text[text-anchor="end"]:not(.named)')].map((x) => x.textContent), all: [...e.querySelectorAll('text')].map((x) => { const r = x.getBoundingClientRect(); return { t: x.textContent, px: r.height, a: r.left, b: r.right, c: r.top, d: r.bottom, ok: r.left >= o.left - 0.5 && r.right <= o.right + 0.5 && r.top >= o.top - 4 && r.bottom <= o.bottom + 1 }; }) }; }));
  assert.equal(g.length, 3);
  assert.ok(g[0].y.includes('70') && g[1].y.includes('0') && g[1].y.includes('20'), JSON.stringify(g.map((x) => x.y))); assert.deepEqual(g[2].y, ['On', 'Low', 'Off']);
  for (const x of g) {
    assert.deepEqual(x.all.filter((t) => !t.ok), []);
    assert.ok(x.all.length > x.y.length + 1, 'times along the bottom');
    for (const t of x.all) for (const o of x.all) if (t !== o && t.a < o.b - 1 && o.a < t.b - 1) assert.ok(t.c >= o.d - 5 || o.c >= t.d - 5, `${t.t} on ${o.t}`);
  }
};
const readings = () => p.locator('.reading').allTextContents();
const ready = () => p.waitForSelector('.trace[d^="M"]', { state: 'attached' });

await p.reload(); await signIn();
await step('numbers', async () => {
  await go('monitor'); await ready();
  assert.equal(await p.textContent('.well'), 'Everything is normal');
  assert.deepEqual(await p.locator('.now').allTextContents(), ['61.3 °C', '17.6 GB', 'OK']);
  const words = await p.locator('.trend').evaluateAll((l) => l.map((x) => x.innerText.replace(/\s+/g, ' '))); console.log('    ', words.join(' | ')); assert.ok(words.every((x) => (x.match(/[a-z]{2,}/gi) || []).length <= 7), 'few words');
  await inside(); await shot('1-day'); await views('1-day');
});
await step('touch', async () => {
  const g = p.locator('.graph').first(), r = await g.boundingBox(), before = await readings();
  await p.touchscreen.tap(r.x + r.width * 0.8, r.y + 40); await p.waitForTimeout(100);
  const at = await readings(); assert.notDeepEqual(at, before); assert.match(at[0], /°C, .*\d\d:\d\d/); assert.match(at[1], /\d GB,/); assert.match(at[2], /^On/);
  assert.equal(new Set(await p.locator('.hair').evaluateAll((l) => l.map((x) => x.getAttribute('x1') + x.getAttribute('visibility')))).size, 1);
  await shot('2-touch', false);
  await g.press('ArrowLeft'); assert.notDeepEqual(await readings(), at); await g.press('ArrowRight'); assert.deepEqual(await readings(), at);
  await p.touchscreen.tap(r.x + 32 + (r.width - 38) * (1 - 10.5 / 24), r.y + 40); assert.match((await readings())[2], /^Off/); await p.locator('.graph').last().scrollIntoViewIfNeeded(); await p.evaluate(() => scrollBy(0, 200)); await shot('2-touch-off', false); assert.match((await readings())[2], /^Off/, 'the reading stays'); assert.ok((await p.locator('.reading').evaluateAll((l) => l.map((x) => x.offsetHeight))).every((x) => x < 30), 'one line, so nothing jumps');
  await g.press('Escape'); assert.deepEqual(await readings(), before);
});
await step('longer', async () => {
  for (const n of ['7 days', '30 days']) { await p.click(`text=${n}`); await p.waitForTimeout(400); await inside(); await shot('3-' + n[0]); await views('3-' + n[0]); }
  await go('live'); await go('monitor'); await ready(); assert.equal(await p.textContent('.seg [aria-pressed="true"]'), '30 days');
});
await step('more', async () => {
  await p.click('.opener >> text="More"'); assert.equal(await p.locator('.curious tbody tr').count(), 6);
  const rows = () => p.locator('.readings tbody tr').count(), down = () => p.evaluate(() => { document.querySelector('.readings').scrollTop = 1e6; });
  await p.click('.opener >> text="Table"'); await p.waitForTimeout(300); const few = await rows(); assert.ok(few >= 20 && few <= 40, `only the first rows: ${few}`); await shot('4-more');
  await down(); await p.waitForTimeout(200); const then = await rows(); assert.ok(then > few && then <= few + 40, `the next ones by scrolling: ${then}`);
  let n = 0; for (let i = 0; i < 60 && n !== (n = await rows()); i++) { await down(); await p.waitForTimeout(80); } const all = await p.evaluate(async () => (await (await fetch('/api/cmd', { method: 'POST', headers: { 'x-picam': '1', 'content-type': 'application/json' }, body: '{"cmd":"history","hours":720}' })).json()).rows.length); assert.equal(n, all); console.log(`     table: ${few}, ${then}, at the end ${n}`);
  await p.click('.seg >> text=7 days'); await p.waitForTimeout(500); assert.ok(await rows() <= 40, 'another time: from the top'); assert.equal(await p.evaluate(() => document.querySelector('.readings').scrollTop), 0); await p.click('.seg >> text=30 days'); await p.waitForTimeout(400); await p.setViewportSize({ width: 320, height: 640 }); await shot('4-more-320'); await p.setViewportSize({ width: 393, height: 852 });
  await p.click('.opener >> text="Table"'); await p.click('.opener >> text="More"');
});
await step('what happened grows by scrolling, without a button', async () => {
  const text = (n) => n % 9 ? 'Settings were changed.' : 'The camera was switched on. Before that, the power was cut.', write = (n) => writeFileSync(join(data, 'events.old.jsonl'), Array.from({ length: n }, (_, i) => JSON.stringify({ s: i < 60 ? 0 : 1, up: 1000 + i * 700, kind: 'x', text: text(i) }) + '\n').join('')), li = () => p.locator('.happened li').count(), all = async () => (await p.evaluate(async () => (await (await fetch('/api/cmd', { method: 'POST', headers: { 'x-picam': '1', 'content-type': 'application/json' }, body: '{"cmd":"events"}' })).json()))).length;
  write(3); await go('live'); await go('monitor'); await p.waitForSelector('.happened li'); assert.equal(await li(), await all()); assert.equal(await p.locator('.all:visible').count(), 0);
  write(150); await go('live'); await go('monitor'); await p.waitForSelector('.happened li'); const total = await all(), first = await li(); assert.ok(first >= 20 && first < total, `${first} of ${total}`); assert.equal(await p.evaluate(() => { const r = document.querySelector('.all').getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, Math.min(innerHeight - 90, r.y))?.matches('.all') || false; }), false, 'no button to see');
  const jumps = await p.evaluate(async () => { let bad = 0, empty = 0; const frame = () => new Promise(requestAnimationFrame), row = () => [...document.querySelectorAll('.happened li')].find((e) => e.getBoundingClientRect().top > 0); scrollTo(0, document.querySelector('.happened').offsetTop); await frame();
    for (let i = 0; i < 400 && innerHeight + scrollY < document.documentElement.scrollHeight - 1; i++) { const e = row(), was = e?.getBoundingClientRect().top; scrollBy(0, 60); await frame(); await frame(); if (e && Math.abs(e.getBoundingClientRect().top - was + 60) > 1 && innerHeight + scrollY < document.documentElement.scrollHeight - 1) bad++; if (document.querySelector('.happened').getBoundingClientRect().bottom < innerHeight - 160 && document.querySelector('.all:not([hidden])')) empty++; } return [bad, empty]; });
  assert.deepEqual(jumps, [0, 0], 'no jump, no empty place'); assert.equal(await li(), total); assert.match(await p.locator('.happened > p').textContent(), new RegExp(`^${total} events$`)); await shot('4-events', false);
  const y = await p.evaluate(() => scrollY); await p.evaluate(() => fetch('/api/cmd', { method: 'POST', headers: { 'x-picam': '1', 'content-type': 'application/json' }, body: '{"cmd":"arm","on":false}' })); await p.waitForTimeout(1500); assert.equal(await p.evaluate(() => scrollY), y, 'a new event moves nothing while one reads'); assert.equal(await li(), total);
  await p.evaluate(() => scrollTo(0, 0)); await p.waitForFunction((n) => /guard/i.test(document.querySelector('.happened li').textContent), total);
  await p.evaluate(() => fetch('/api/cmd', { method: 'POST', headers: { 'x-picam': '1', 'content-type': 'application/json' }, body: '{"cmd":"arm","on":true}' })); await go('live'); await go('monitor'); await p.waitForSelector('.happened li');
  await p.focus('.all'); await p.keyboard.press('Shift+Tab'); await p.keyboard.press('Tab'); assert.ok(await p.locator('.all:focus-visible').count(), 'the keyboard finds it'); await shot('4-events-keys', false); await p.keyboard.press('Enter'); assert.equal(await li(), await all()); assert.ok(await p.evaluate(() => document.activeElement.matches('.happened > p')));
  await p.evaluate(() => scrollTo(0, 0));
});
await step('light', async () => { await p.emulateMedia({ colorScheme: 'light' }); await p.click('text=24 hours'); await p.waitForTimeout(300); await shot('5-light'); await views('5-light'); await p.emulateMedia({ colorScheme: 'dark' }); });
await step('trouble', async () => {
  await pretend({ ...PI, health: { ...PI.health, temp: 72.4, throttled: 0xd000d } });
  await p.waitForSelector('.well >> text=gives too little'); await p.waitForSelector('.well >> text=too warm'); assert.equal(await p.locator('.now.bad').count(), 2); await shot('6-trouble', false);
  await pretend({ ...PI, health: { ...PI.health, dips: 1, dip_up: null } }); await p.waitForSelector('.well >> text=was too low'); await shot('6-mild', false); await pretend(PI);
});
await step('recorder stops', async () => { process.kill(-procs[0].pid, 'SIGKILL'); await p.waitForSelector('.well >> text=No contact'); await p.waitForTimeout(300); await shot('7-lost', false); });
await finish();
