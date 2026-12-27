import { p, step, go, finish, assert, film, travels, calm, motion, props, T } from './motionkit.mjs';
const opener = (n) => `[...document.querySelectorAll('.opener')].find((b) => b.textContent === '${n}')`;
const layout = () => p.evaluate(() => [...document.querySelectorAll('main *')].filter((e) => !e.closest('svg') && e.offsetParent).map((e) => { const r = e.getBoundingClientRect(); return [e.tagName, Math.round(r.x), Math.round(r.y + scrollY), Math.round(r.width), Math.round(r.height)].join(); }).join('|'));
const clean = () => p.evaluate(() => ({ rims: document.querySelectorAll('.rim').length, inert: document.querySelectorAll('main [inert]:not([hidden], .slide)').length, runs: document.getAnimations().filter((a) => a.effect.getTiming().iterations !== Infinity && a.effect.getTiming().duration < 400).length }));
const after = async (what) => { await calm(); assert.deepEqual(await clean(), { rims: 0, inert: 0, runs: 0 }, what); };
const low = `() => at('.happened').top`;

await step('more and table fold, what is below goes along', async () => {
  await go('monitor'); await p.waitForSelector('.trace[d^="M"]', { state: 'attached' }); await p.waitForSelector('.happened li'); await p.evaluate(() => scrollTo(0, document.querySelector('.opener').offsetTop - 200)); await p.waitForTimeout(200);
  for (const name of ['More', 'Table']) {
    const shut = await layout(), into = await film(`() => ${opener(name)}.click()`, `() => [${opener(name)}.nextSibling.hidden ? null : +getComputedStyle(${opener(name)}.nextSibling).opacity, at('.happened').top, document.documentElement.scrollHeight]`);
    travels(into.map((x) => x[1]), name + ' opens'); assert.equal(into.at(-1)[0], 1); await after(name); assert.ok(new Set(into.map((x) => x[2])).size <= 2, 'the page changes its length once');
    const out = await film(`() => ${opener(name)}.click()`, low); travels(out, name + ' shuts', { most: 0.75 }); await after(name); assert.equal(await layout(), shut, 'as before'); assert.ok(await p.evaluate(`${opener(name)}.nextSibling.hidden`));
    travels(await film(`async () => { ${opener(name)}.click(); await wait(160); ${opener(name)}.click(); }`, low), name + ' turned', { back: true }); await after(name); assert.equal(await layout(), shut);
    await p.evaluate(`(async () => { for (let i = 0; i < 9; i++) { ${opener(name)}.click(); await new Promise((r) => setTimeout(r, 35)); } })()`); assert.equal(await p.evaluate(`${opener(name)}.getAttribute('aria-expanded')`), 'true'); await after(name); assert.equal(await p.evaluate(`${opener(name)}.nextSibling.hidden`), false); await p.evaluate(`${opener(name)}.click()`); await after(name); assert.equal(await layout(), shut);
  }
});
await step('folding at the end of the page does not jump', async () => {
  await p.route('**/api/cmd', (r) => r.request().postDataJSON().cmd === 'events' ? r.fulfill({ json: [] }) : r.continue()); await go('live'); await go('monitor'); await p.waitForSelector('.happened >> text=Nothing has happened'); await p.waitForTimeout(200);
  await p.evaluate(`${opener('More')}.click()`); await after('open'); await p.evaluate(() => scrollTo(0, 1e6)); await p.waitForTimeout(100); travels(await film(`() => ${opener('More')}.click()`, `() => ${opener('More')}.getBoundingClientRect().top`), 'the heading', { most: 0.75 }); await after('shut'); await p.unroute('**/api/cmd');
});
await step('two at once, and a third state in the middle', async () => {
  await go('monitor'); await p.evaluate(`${opener('More')}.click()`); await p.waitForTimeout(60); await p.evaluate(`${opener('Table')}.click()`); await p.waitForTimeout(60); await p.evaluate(`${opener('More')}.click()`); await after('both'); assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('.opener')].map((b) => b.nextSibling.hidden)), [true, false]); await p.evaluate(`${opener('Table')}.click()`); await after('shut');
});
await step('settings: rows that come and go, the same place as without motion', async () => {
  await go('settings/recording'); const press = (n) => p.locator('.seg button', { hasText: n }).click(), below = `() => [...document.querySelectorAll('.panel')].at(-1).getBoundingClientRect().top`; await after('page');
  travels(await film(`() => $('.seg button:nth-of-type(2)').click()`, below), 'photos', { most: 0.75 }); await after('photos'); const moved = await layout(); await motion(false); await press('Both'); await after('both'); await press('Photos'); await after('photos'); assert.equal(await layout(), moved); await motion(true);
  await p.evaluate(async () => { const b = document.querySelectorAll('.seg button'); for (let i = 0; i < 10; i++) { b[[0, 1, 2][i % 3]].click(); await new Promise((r) => setTimeout(r, 45)); } }); await after('fast'); assert.equal(await p.locator('.seg [aria-pressed="true"]').textContent(), 'A video'); assert.ok(await p.locator('#set-stop_mode').isVisible()); assert.ok(await p.locator('#set-photo_every_secs').isHidden());
  await go('settings/movement'); await after('movement'); await film(`() => $('.seg button:nth-of-type(4)').click()`, below); await p.waitForSelector('#set-difference_m'); await after('custom'); await p.click('.pref-bar >> text=Undo'); await after('undo'); assert.ok(await p.locator('#set-difference_m').isHidden());
});
await step('a panel taller than the screen, and the bar for saving', async () => {
  await go('settings/camera'); await after('page'); await p.locator('.opener').scrollIntoViewIfNeeded(); await p.waitForTimeout(100); const edge = `() => { const c = getComputedStyle($('.tuning')).clipPath.match(/inset\\(\\S+ \\S+ ([\\d.]+)px/), r = at('.tuning'); return $('.tuning').hidden ? null : Math.min(innerHeight + 1, r.bottom - (c ? +c[1] : 0)); }`;
  const all = await film(`() => $('.opener').click()`, edge); travels(all, 'the edge'); await after('open'); await p.locator('.opener').click(); await after('shut');
  const bar = `() => $('.pref-bar').hidden ? null : new DOMMatrix(getComputedStyle($('.pref-bar')).transform).f`, long = () => p.evaluate(() => document.documentElement.scrollHeight), before = await long(); travels(await film(`() => $('#set-vflip').click()`, bar), 'bar in', { most: 0.8 }); assert.equal(await long(), before, 'the page keeps its length');
  travels(await film(`() => $('.pref-bar button').click()`, bar), 'bar out', { least: 2, most: 0.8 }); assert.ok(await p.locator('.pref-bar').isHidden());
  await go('settings'); assert.equal(await p.evaluate(() => getComputedStyle(document.querySelector('main')).opacity), '1');
});
await step('wide: the bar for saving goes along with what folds above it', async () => {
  await p.setViewportSize({ width: 1280, height: 800 }); await go('settings/recording'); await after('page'); const low = `() => $('.pref-bar').hidden ? null : at('.pref-bar').top - new DOMMatrix(getComputedStyle($('.pref-bar')).transform).f`, at = await p.evaluate(() => document.querySelector('.prefs').getBoundingClientRect().bottom);
  const all = await film(`() => $('.seg button:nth-of-type(2)').click()`, low); travels(all, 'the bar', { most: 0.75 }); assert.ok(at); assert.match(await p.locator('.pref-bar p').textContent(), /./); await p.click('.pref-bar >> text=Undo'); await after('undo'); assert.equal(await p.locator('.pref-bar p').textContent(), ''); await p.setViewportSize({ width: 393, height: 660 });
});
await step('one level down and back slides a little', async () => {
  await go('settings'); const x = (q) => `() => { const e = $('${q}'); return e && at('${q}').x; }`; travels(await film(`() => { location.hash = 'settings/clock'; }`, x('.pref-title')), 'down', { least: 2, most: 0.8 }); travels(await film(`() => { location.hash = 'settings'; }`, `() => $('.pref-list h1') && at('.pref-list h1').x`), 'back', { least: 2, most: 0.8 });
});
await step('library: the mark, and the new content from its side', async () => {
  await go('library'); await p.waitForSelector('.tile'); await calm(); const press = (n) => `document.querySelectorAll('.lib .seg button')[${n}].click()`;
  const all = await film(`() => ${press(3)}`, `() => [at('.seg .mark').x, $('.month') && at('.month').x, $('.seg [aria-pressed="true"]').textContent]`); travels(all.map((x) => x[0]), 'mark'); travels(all.map((x) => x[1]), 'month', { least: 2, most: 0.8 }); assert.ok(all.findIndex((x) => x[2] === 'Month') <= 2);
  travels(await film(`async () => { ${press(0)}; await wait(160); ${press(3)}; }`, `() => at('.seg .mark').x`), 'turned', { back: true });
  await p.evaluate(`(async () => { for (let i = 0; i < 10; i++) { ${press('[0, 1, 2, 3][i % 4]')}; await new Promise((r) => setTimeout(r, 30)); } })()`); await calm(); assert.equal(await p.locator('.lib .seg [aria-pressed="true"]').textContent(), 'Day'); assert.equal(await p.locator('.bars.hours').count(), 1);
  const off = await p.evaluate(() => { const m = document.querySelector('.lib .mark').getBoundingClientRect(), b = document.querySelector('.lib .seg [aria-pressed="true"]').getBoundingClientRect(); return Math.abs(m.x - b.x) + Math.abs(m.width - b.width); }); assert.ok(off < 1, String(off));
  travels((await film(`() => $('[aria-label="The day before"]').click()`, `() => at('.bars').x`)).slice(1), 'day before', { least: 2, most: 0.8 }); if (await p.locator('.near-day').count()) await p.click('.near-day button');
});
await step('library: three hours, the bars stay', async () => {
  for (let i = 0; i < 3 && !(await p.locator('.dayhead h2', { hasText: 'Yesterday' }).count()); i++) await p.click('[aria-label="The day before"]'); await calm(); await p.evaluate(() => { window.kept = document.querySelector('.bars'); });
  await p.click('[aria-label^="12:00 to 15:00"]'); await calm(); assert.ok(await p.evaluate(() => kept.isConnected && document.querySelector('.bars [aria-pressed="true"]') === document.activeElement)); await p.click('[aria-label^="12:00 to 15:00"]'); await calm(); assert.equal(await p.locator('.lib > .tiles .tile').count(), 9);
});
await step('library: selecting, trash and undo', async () => {
  await p.click('.lib .seg >> text="All"'); await calm(); const order = () => p.locator('.lib .tile').evaluateAll((l) => l.slice(0, 12).map((e) => [e.dataset.id, ...['x', 'y', 'width'].map((k) => Math.round(e.getBoundingClientRect()[k] + (k === 'y' && scrollY)))].join())), was = await order(), star = () => p.evaluate(() => { const r = document.querySelector('.tile .fav').getBoundingClientRect(); return [r.x, r.y].join(); }), at = await star();
  await p.click('[aria-label="Show and select"]'); await calm(); const bar = `() => $('.picks').hidden ? null : new DOMMatrix(getComputedStyle($('.picks')).transform).f`; travels(await film(`() => [...document.querySelectorAll('.menu button')].find((b) => b.textContent === 'Select').click()`, bar), 'bar in', { most: 0.8 }); assert.equal(await star(), at, 'the star stays'); await p.locator('.tile').nth(2).click(); await p.locator('.tile').nth(3).click();
  const id = was[4].split(',')[0], move = await film(`() => [...document.querySelectorAll('.picks button')].find((b) => b.textContent === 'Move to trash').click()`, `() => at('.lib .tile[data-id="${id}"]').x`, 1000); travels(move, 'the next one', { most: 0.75 }); await calm(); await p.waitForFunction(() => !document.querySelector('.leaving')); assert.ok(await p.locator('.picks').isHidden()); assert.equal(await p.locator('.lib .tile').count(), await p.locator('.tile').count());
  await p.click('#toast >> text=Undo'); await p.waitForSelector(`.tile[data-id="${was[2].split(',')[0]}"]`); await calm(); assert.deepEqual(await order(), was, 'all in their old places'); assert.equal(await p.locator('.tiles > li[style*="left"]').count(), 0);
});
await step('less motion: only fades', async () => {
  await motion(false); const seen = new Set(), look = async (f) => { await f(); for (let i = 0; i < 2; i++) { for (const k of await props()) seen.add(k); await p.waitForTimeout(20); } };
  await look(() => p.evaluate(() => document.querySelectorAll('.lib .seg button')[1].click())); await look(() => p.evaluate(() => document.querySelectorAll('.lib .seg button')[0].click())); await p.click('[aria-label="Show and select"]'); await look(() => p.click('.menu >> text=Select')); await p.locator('.tile').nth(2).click(); await look(() => p.click('.picks >> text=Move to trash')); await p.waitForSelector('#toast.offers'); await look(() => p.click('#toast >> text=Undo'));
  await go('monitor'); await look(() => p.evaluate(`${opener('More')}.click()`)); await after('open'); await look(() => p.evaluate(`${opener('More')}.click()`)); await after('shut'); assert.ok(await p.evaluate(`${opener('More')}.nextSibling.hidden`)); await go('settings/recording'); await look(() => p.evaluate(() => document.querySelectorAll('.seg button')[1].click())); await look(() => p.click('.pref-bar >> text=Undo'));
  const moving = [...seen].filter((k) => !['opacity', 'color', 'backgroundColor', 'visibility'].includes(k) && !/^border.*Color$/.test(k)); assert.ok(seen.has('opacity')); assert.deepEqual(moving, [], moving.join());
});
await finish();
