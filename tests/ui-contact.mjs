import { p, ctx, step, shot, go, run, data, procs, signIn, watch, pause, finish, assert, problems, appendFileSync } from './uikit.mjs';
import { chmodSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { join } from 'node:path';
const motion = (x) => appendFileSync(join(run, 'motion.txt'), `Motion ${x}\n`), web = (x) => process.kill(-procs[1].pid, x);
const plays = () => p.waitForFunction(() => { const v = document.querySelector('.frame.seen video'); return v && v.currentTime > 1 && !v.paused && document.querySelector('.cover').hidden; }, null, { timeout: 25000 });
const within = async (ms, f, what) => { const t = Date.now(); await p.waitForFunction(f, null, { timeout: ms + 20000, polling: 50 }); const took = Date.now() - t; console.log(`     ${what}: ${took} ms`); assert.ok(took <= ms, `${what} took ${took} ms`); };
const lost = () => /No contact/.test(document.querySelector('.cover').textContent) && !document.querySelector('.cover').hidden;
const line = () => p.evaluate(() => document.querySelector('nav.tabs').dataset.guard), away = (x) => p.evaluate((y) => { if (y) Object.defineProperty(document, 'hidden', { value: true, configurable: true }); else delete document.hidden; document.dispatchEvent(new Event('visibilitychange')); }, x);
const note = () => p.evaluate(() => { window.marks = []; const f = document.querySelector('.frame'), look = () => { const x = `${f.className} ${document.querySelector('.cover').hidden ? '' : document.querySelector('.cover').textContent}`; if (x !== marks.at(-1)) marks.push(x); }; window.seer?.disconnect(); window.seer = new MutationObserver(look); seer.observe(f, { attributes: true, subtree: true, childList: true }); });
const seen = () => p.evaluate(() => { seer.disconnect(); return marks; });
await signIn(); await p.click('.guard'); await p.waitForSelector('nav.tabs[data-guard="on"]');

await step('a picture that stopped is marked, and comes back by itself', async () => {
  await watch(); await plays(); motion('detected'); await p.waitForSelector('.tag.cool'); await p.waitForSelector('.tag.person');
  await p.evaluate(() => { const v = document.querySelector('.frame video'), f = () => { window.pic = performance.now(); v.requestVideoFrameCallback(f); }; f(); });
  web('SIGSTOP');
  try {
    await p.waitForSelector('.frame.waiting:not(.seen)', { timeout: 30000 }); const old = await p.evaluate(() => performance.now() - window.pic); console.log(`     marked ${old.toFixed(0)} ms after the last picture`); assert.ok(old > 2900 && old < 4500, `${old} ms`);
    assert.equal(await p.locator('.cover').innerText(), 'Waiting for the picture'); assert.equal(await p.locator('.tag').count(), 0); assert.ok(await p.locator('.info').isHidden()); assert.equal(await p.locator('.back').getAttribute('data-kind'), 'still');
    assert.equal(await p.evaluate(() => document.querySelector('.play svg').getAnimations()[0]?.effect.getTiming().iterations), Infinity, 'the sign moves, also with reduced motion'); await shot('01-stopped', false);
    await within(7000, lost, 'no contact'); assert.equal(await line(), 'off');
  } finally { web('SIGCONT'); }
  await plays(); assert.equal(await line(), 'on'); motion('stopped');
});
await step('a hiccup of 1.5 s is not marked', async () => { await p.waitForTimeout(1500); await note(); web('SIGSTOP'); await p.waitForTimeout(1500); web('SIGCONT'); await p.waitForTimeout(2500); assert.deepEqual((await seen()).filter((x) => /waiting|contact/i.test(x)), []); });
await step('slow wi-fi is no alarm', async () => {
  const c = await ctx.newCDPSession(p); await c.send('Network.enable'); await c.send('Network.emulateNetworkConditions', { offline: false, latency: 400, downloadThroughput: 60e3, uploadThroughput: 30e3 }); await p.waitForTimeout(1500); await note();
  await p.waitForTimeout(5000); const was = await seen(); await c.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }); assert.deepEqual(was.filter((x) => /waiting|contact/i.test(x)), []);
});
await step('a short break keeps the way it is played', async () => {
  await p.evaluate(() => { HTMLMediaElement.prototype.canPlayType = () => 'maybe'; }); await ctx.route('**/live/**', (r) => r.abort()); await p.waitForSelector('.frame.waiting'); assert.equal(await p.locator('.tag').count(), 0);
  await ctx.unroute('**/live/**'); await p.waitForFunction(() => document.querySelector('.frame video').src); const src = await p.evaluate(() => document.querySelector('.frame video').src); assert.match(src, /^blob:/); await plays(); await pause();
});
await step('the guard button without contact', async () => {
  web('SIGSTOP'); try { await p.click('.guard'); await within(6000, lost, 'no contact'); await p.waitForTimeout(4000); assert.ok(await p.evaluate(lost), 'it stays'); assert.equal(await line(), 'off'); assert.ok(await p.locator('.guard').isDisabled()); } finally { web('SIGCONT'); }
  await p.waitForSelector('.cover', { state: 'hidden' }); if (await p.locator('.guard .now >> text=Turn guard on').count()) await p.click('.guard'); await p.waitForSelector('nav.tabs[data-guard="on"]');
});
await step('opened again without contact: no old green line', async () => {
  await away(true); web('SIGSTOP'); try { await p.waitForTimeout(300); await away(false); await within(1000, () => document.querySelector('nav.tabs').dataset.guard !== 'on', 'not green'); await within(6000, lost, 'no contact'); } finally { web('SIGCONT'); }
  await p.waitForSelector('nav.tabs[data-guard="on"]'); await away(true); await p.waitForTimeout(300);
  await p.evaluate(() => { window.lines = []; new MutationObserver(() => lines.push(document.querySelector('nav.tabs').dataset.guard)).observe(document.querySelector('nav.tabs'), { attributes: true }); }); await away(false); await p.waitForTimeout(800); assert.deepEqual(await p.evaluate(() => lines), [], 'with contact nothing flickers');
});
await step('a card that fails is said, also while the camera works', async () => {
  await watch(); await plays(); await p.waitForTimeout(1500); chmodSync(join(data, 'media'), 0o555);
  try {
    motion('detected'); await p.waitForSelector('nav.tabs[data-guard="off"]'); await p.waitForSelector('.tag.full >> text=The card is not working'); assert.equal(await p.locator('.tag.person').count(), 0, 'no Recording'); assert.equal(await p.getAttribute('nav.tabs', 'aria-label'), 'Main. The card is not working'); await shot('02-card', false);
    await pause(); await p.waitForSelector('.cover >> text=Nothing is recorded'); await p.waitForSelector('.tag.cool'); for (const w of [320, 393]) { await p.setViewportSize({ width: w, height: 852 }); assert.ok(await p.evaluate(() => document.querySelector('.tag').getBoundingClientRect().top >= document.querySelector('.cover [role]').getBoundingClientRect().bottom), 'the sign is on the words'); } await shot('02-card-paused', false); await go('monitor'); await p.waitForSelector('.well .note >> text=nothing is recorded'); assert.equal(await p.locator('.well .fine').count(), 0); await shot('02-card-monitor', false);
  } finally { chmodSync(join(data, 'media'), 0o755); }
  await p.waitForSelector('nav.tabs[data-guard="on"]', { timeout: 15000 }); motion('stopped'); await go('live');
});
await step('no old signs beside a camera that hangs', async () => {
  await watch(); await plays(); motion('detected'); await p.waitForSelector('.tag.person'); const cam = execSync(`pgrep -g ${procs[0].pid} -f fakecam.mjs`).toString().trim().split('\n').map(Number);
  cam.forEach((x) => process.kill(x, 'SIGSTOP')); try { await p.waitForSelector('.cover >> text=The camera is starting'); assert.equal(await p.locator('.tag').count(), 0); assert.ok(await p.locator('.info').isHidden()); await shot('03-hangs', false); } finally { cam.forEach((x) => process.kill(x, 'SIGCONT')); }
});
problems.splice(0, 1e3, ...problems.filter((x) => !/ERR_(FAILED|ABORTED)/.test(x)));
await finish();
