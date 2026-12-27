import { problems, p, step, shot, go, signIn, finish, run, wifi, asked, assert, appendFileSync } from './uikit.mjs';
const kept = () => p.evaluate(async () => (await (await fetch('/api/cmd', { method: 'POST', headers: { 'x-picam': '1', 'content-type': 'application/json' }, body: '{"cmd":"get_settings"}' })).json()).settings);
const status = () => p.evaluate(async () => (await fetch('/api/cmd', { method: 'POST', headers: { 'x-picam': '1', 'content-type': 'application/json' }, body: '{"cmd":"status"}' })).json());
const until = async (f, what) => { for (let i = 0; i < 40; i++) { if (await f()) return; await p.waitForTimeout(100); } throw Error('never happened: ' + what); };
const row = (name) => p.locator('.pref-row', { has: p.locator(`span:text-is("${name}")`) });
const title = (t) => p.waitForFunction((x) => document.querySelector('.pref-title')?.textContent === x, t);
const open = async (id) => { await p.evaluate((x) => { location.hash = 'settings/' + x; }, id); await title(PAGES[id]); await p.waitForFunction(() => !document.querySelector('.skel')); await p.waitForTimeout(80); };
const hash = () => p.evaluate(() => location.hash);
const PAGES = { movement: 'Movement', recording: 'Recording', camera: 'Camera', wifi: 'Wi-Fi', secure: 'Save to Photos', password: 'Name and password', clock: 'Clock', storage: 'Storage', light: 'Green light', file: 'Settings file', restart: 'Restart or switch off' };
const noBar = () => p.waitForSelector('.pref-bar', { state: 'hidden', timeout: 1000 });
await signIn();
await step('the list says how things are', async () => {
  await go('settings'); await p.waitForSelector('.pref-row >> text=LN-TEST'); assert.equal(await p.locator('.pref-row').count(), 11);
  assert.match(await row('Movement').textContent(), /Medium$/); assert.match(await row('Recording').textContent(), /Videos$/); assert.match(await row('Camera').textContent(), /1640×1232, 30 fps$/); assert.match(await row('Clock').textContent(), /\d\d:\d\d$/); await shot('01-list');
});
await step('back and forward, and the list keeps its place', async () => {
  await p.evaluate(() => scrollTo(0, 80)); await row('Storage').click(); await title('Storage'); assert.equal(await p.evaluate(() => scrollY), 0);
  await p.goBack(); await p.waitForSelector('.pref-row'); await p.waitForTimeout(100); assert.equal(await p.evaluate(() => scrollY), 80);
  await p.goForward(); await title('Storage'); const n = await p.evaluate(() => history.length);
  await p.click('.pref-back'); await p.waitForSelector('.pref-row'); assert.equal(await hash(), '#settings'); assert.equal(await p.evaluate(() => history.length), n);
  await go('library'); await go('settings/secure'); await title('Save to Photos'); await p.click('.pref-back'); await p.waitForSelector('.pref-row'); assert.equal(await hash(), '#settings');
});
await step('every page', async () => { for (const id of Object.keys(PAGES)) { await open(id); assert.ok(await p.locator('main .primary:visible').count() <= 1); await shot('02-' + id); } });
const save = async () => { await p.click('.pref-bar >> text="Save"'); await p.waitForSelector('#toast.show >> text=Saved'); await until(async () => p.locator('.pref-bar').isHidden(), 'the bar goes'); };
const boxOf = (x) => p.evaluate((q) => { const e = document.querySelector(q), r = e.getBoundingClientRect(), c = getComputedStyle(e); return JSON.stringify([r.left, r.width, c.backgroundColor, c.borderColor, c.borderRadius, c.color]); }, x);
await step('recording waits for save, like the rest', async () => {
  await open('recording'); assert.ok(await p.locator('#set-photo_every_secs').isHidden());
  await p.click('.seg >> text=Both'); await p.waitForSelector('#set-photo_every_secs'); await p.waitForSelector('.pref-bar >> text=Not saved yet'); assert.equal(await p.locator('#toast.show').count(), 0); assert.equal((await kept()).recording.mode, 'video'); await shot('03-both', false);
  await p.click('.pref-bar >> text=Undo'); await noBar(); await p.waitForSelector('#set-photo_every_secs', { state: 'hidden' });
  await p.selectOption('#set-stop_mode', 'fixed'); await p.selectOption('#set-fixed_secs', '120'); await p.check('#set-continuous'); const looks = await boxOf('.pref-bar'); await save(); await p.waitForTimeout(250); assert.equal(await boxOf('#toast'), looks, 'the message looks like the bar'); await shot('03-saved', false);
  await until(async () => { const r = (await kept()).recording; return r.stop_mode === 'fixed' && r.fixed_secs === 120 && r.continuous; }, 'three quick changes');
  await p.click('.pref-back'); assert.match(await row('Recording').textContent(), /All the time/);
});
await step('changes that restart the camera wait, also on another page', async () => {
  await open('camera'); await p.click('.pref-choice >> text=1920×1080'); await p.click('.seg >> text=High'); await p.click('.opener'); await p.waitForSelector('.pref-bar >> text="Save"'); await shot('04-camera');
  assert.ok(await p.locator('#set-zoom_x').isHidden()); await p.locator('#set-zoom').fill('2'); await p.waitForSelector('#set-zoom_x');
  await p.goBack(); await go('live'); await go('settings'); await p.waitForSelector('.pref-row >> text=Not saved'); await shot('05-not-saved', false); assert.equal((await kept()).camera.preset, 'whole');
  await open('movement'); await noBar();
  await open('camera'); assert.ok(await p.locator('input[value=full_hd]').isChecked()); await p.click('.pref-bar >> text=Undo'); assert.ok(await p.locator('input[value=whole]').isChecked()); assert.ok(await p.locator('#set-dark').isVisible()); await p.click('.pref-choice >> text=1280×720'); await p.waitForSelector('#set-dark', { state: 'hidden' }); await p.click('.pref-bar >> text=Undo'); await noBar();
  await p.click('.seg >> text=Low'); await p.click('.pref-bar >> text="Save"'); await p.waitForSelector('text=The camera restarts now'); assert.equal((await kept()).camera.quality, 'low'); assert.ok(await p.locator('#set-text').isChecked()); await p.locator('#set-text').click(); await p.click('.pref-bar >> text="Save"'); await p.waitForFunction(() => document.querySelector('.pref-bar').hidden || !/Save/.test(document.querySelector('.pref-bar').textContent)); assert.equal((await kept()).camera.text, false); assert.ok((await kept()).recording.continuous, 'the rest stays');
});
await step('draw the area', async () => {
  await open('movement'); assert.equal(await p.evaluate(() => document.querySelector('.area video').src), ''); await p.click('text=Show the picture');
  await p.waitForFunction(() => { const v = document.querySelector('.area video'); return v.videoWidth === 1296 && v.currentTime > 0.3; }, null, { timeout: 20000 });
  const r = await p.locator('.area').boundingBox();
  await p.mouse.move(r.x + r.width * 0.2, r.y + r.height * 0.3); await p.mouse.down(); await p.mouse.move(r.x + r.width * 0.8, r.y + r.height * 0.9, { steps: 4 }); await p.mouse.up();
  await p.waitForSelector('.pref-bar >> text="Save"'); await shot('06-area');
  await p.route('**/live/**', (r) => r.abort()); await p.waitForFunction(() => !document.querySelector('.area .wait').hidden); await p.unroute('**/live/**'); await p.waitForFunction(() => document.querySelector('.area .wait').hidden && document.querySelector('.area video').currentTime > 0.3, null, { timeout: 20000 });
});
await step('save and try the sensitivity', async () => {
  await p.click('text=Save and try the sensitivity'); await p.waitForSelector('text=/Recording is back in/'); const m = (await kept()).motion; assert.ok(Math.abs(m.x - 0.2) < 0.02 && Math.abs(m.w - 0.6) < 0.02, JSON.stringify(m));
  await p.waitForSelector('.sign >> text=Still', { timeout: 20000 }); await until(async () => { appendFileSync(run + '/motion.txt', 'Motion detected\n'); await p.waitForTimeout(400); return p.locator('.sign >> text=Movement').count(); }, 'movement');
  await p.waitForTimeout(1500); await shot('07-try', false);
  appendFileSync(run + '/motion.txt', 'Motion stopped\n'); await p.waitForSelector('.sign >> text=Still');
  await p.click('text=Stop trying'); await p.waitForSelector('text="Try the sensitivity"'); assert.equal((await status()).detect.test_left, 0);
});
await step('leaving ends the try and the picture', async () => {
  await p.click('text="Try the sensitivity"'); await p.waitForSelector('text=Stop trying'); assert.ok((await status()).detect.test_left > 0);
  await p.click('.pref-back'); await until(async () => (await status()).detect.test_left === 0, 'the try ends'); assert.equal(await p.locator('video').count(), 0); assert.match(await row('Movement').textContent(), /part of the picture/);
  await open('movement'); await p.click('.seg >> text=Custom'); await p.waitForSelector('#set-difference_m'); await shot('08-custom'); await p.click('text=Whole picture'); await p.click('.pref-bar >> text=Undo');
});
await step('storage and light', async () => {
  await go('settings/storage'); await p.selectOption('#set-min_free_mb', '3000'); await shot('08-storage', false); await save(); assert.equal((await kept()).system.min_free_mb, 3000);
  await go('settings/light'); await p.uncheck('#set-led'); assert.ok((await kept()).system.led); await p.click('.pref-back'); await p.waitForSelector('.pref-row >> text=Not saved'); assert.doesNotMatch(await row('Storage').textContent(), /Not saved/); await save(); assert.ok(!(await kept()).system.led);
});
await step('settings file', async () => {
  await go('settings/file'); const [d] = await Promise.all([p.waitForEvent('download'), p.click('text=Save a copy')]); assert.equal(d.suggestedFilename(), 'picam-settings.json'); const f = await d.path();
  await p.click('text=Reset all settings'); await p.waitForSelector('.pref-bar >> text=Saving restarts the camera'); assert.ok(!(await kept()).system.led); assert.equal(await p.locator('#toast.show').count(), 0, 'one bar at a time'); await p.waitForTimeout(250); await shot('08-reset', false); await p.click('.pref-bar >> text=Undo'); await noBar();
  await p.setInputFiles('#imp', { name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{}') }); await p.waitForSelector('text=This is not a settings file'); assert.ok(!(await kept()).system.led);
  await p.click('text=Reset all settings'); await save(); assert.ok((await kept()).system.led); await p.setInputFiles('#imp', f); await p.waitForSelector('.pref-bar:not([hidden])'); await save(); assert.ok(!(await kept()).system.led);
});
await step('wi-fi', async () => {
  await go('settings/wifi'); await p.waitForSelector('#wp'); assert.equal(await p.getAttribute('#wp', 'type'), 'password'); assert.ok(await p.locator('.qr').isHidden());
  await p.click('button:text-is("Show")'); assert.equal(await p.getAttribute('#wp', 'type'), 'text'); await p.click('button:text-is("Hide")');
  await p.click('text=Show the code for another phone'); await p.waitForSelector('.qr'); await shot('09-code');
  await p.click('#ssh'); await p.waitForSelector('#toast >> text=Open for 3 hours'); assert.ok(asked.some((q) => q.action === 'ssh' && q.on === true));
  await p.click('#home'); await p.waitForSelector('#toast >> text=Open for one hour');
  await noBar(); await p.selectOption('#wc', '11'); await shot('09-wifi-bar', false); await p.click('.pref-bar >> text=Undo'); assert.equal(await p.inputValue('#wc'), String(wifi.channel)); await p.selectOption('#wc', '11'); await p.click('.pref-bar >> text="Save"'); await p.waitForSelector('dialog[open]'); await p.click('dialog >> text=Cancel'); assert.ok(!asked.some((q) => q.action === 'set'));
  await p.click('.pref-bar >> text="Save"'); await p.click('dialog >> button:text-is("Change")'); await until(() => asked.some((q) => q.action === 'set' && q.channel === 11 && q.name === wifi.name), 'the change is asked for');
  assert.equal(await p.locator('text=WPA3').count(), 0);
});
await step('what was typed on the wi-fi page is still there after a look elsewhere', async () => {
  await go('settings/wifi'); await p.waitForSelector('#wn'); await p.fill('#wn', 'NEW-NAME'); await p.waitForSelector('.pref-bar:visible'); assert.equal(await p.locator('.pref-bar [role="status"]').textContent(), 'Your phone must join the Wi-Fi again.'); await p.click('.pref-back'); await row('Wi-Fi').locator('text=Not saved').waitFor(); await noBar();
  await row('Wi-Fi').click(); await p.waitForSelector('#wn'); assert.equal(await p.inputValue('#wn'), 'NEW-NAME'); await p.click('.pref-bar >> text=Undo'); assert.equal(await p.inputValue('#wn'), wifi.name); await noBar(); assert.equal(await p.locator('.pref-bar [role="status"]').textContent(), ''); await p.click('.pref-back'); await p.waitForSelector('.pref-row >> text=' + wifi.name);
});
await step('the focus is never behind the bars', async () => {
  await p.setViewportSize({ width: 393, height: 660 }); const hidden = []; for (const x of ['settings', 'settings/recording', 'settings/camera']) { await go(x); await p.evaluate(() => scrollTo(0, 0)); for (let i = 0; i < 24; i++) { await p.keyboard.press('Tab'); const t = await p.evaluate(() => { const e = document.activeElement, r = (e.type === 'radio' ? e.parentNode : e).getBoundingClientRect(); return !e.closest('body > *') || e.closest('.tabs, .strip') ? null : r.top + 4 > document.querySelector('nav.tabs').getBoundingClientRect().top ? e.outerHTML.slice(0, 60) : null; }); if (t) hidden.push(t); } }
  await p.setViewportSize({ width: 393, height: 852 }); assert.deepEqual(hidden, []);
});
await step('certificate steps', async () => { await go('settings/secure'); await p.waitForSelector('text=Get the certificate'); assert.equal(await p.getAttribute('a.primary', 'href'), 'https://10.42.0.1/'); });
await step('clock by hand', async () => { await go('settings/clock'); await p.fill('#when', '2026-05-04T03:02:01'); await p.click('text=Set this time'); await p.waitForSelector('text=/Today 03:02/'); await p.waitForSelector('text=Set by hand'); await shot('11-clock', false); });
await step('restart asks first', async () => {
  await go('settings/restart'); await p.click('text=Restart the camera program'); await p.waitForSelector('#toast >> text=The camera restarts');
  for (const x of ['Restart the Pi', 'Switch off safely']) { await p.click(`text=${x}`); await p.waitForSelector('dialog[open]'); await shot('12-ask-' + x.split(' ')[0], false); await p.click('text=Cancel'); }
  assert.ok(!asked.some((q) => /reboot|poweroff/.test(JSON.stringify(q))));
});
await step('light, small and wide', async () => {
  await p.emulateMedia({ colorScheme: 'light' }); await go('settings'); await shot('20-light'); for (const x of ['movement', 'camera', 'wifi', 'secure']) { await open(x); await shot('20-light-' + x); }
  await p.setViewportSize({ width: 320, height: 640 }); await go('settings'); await shot('21-small'); for (const x of Object.keys(PAGES)) { await open(x); await shot('21-small-' + x); }
  await p.setViewportSize({ width: 1280, height: 800 }); await go('settings'); assert.equal(await p.locator('.pref-row[aria-current]').count(), 1); await shot('22-wide', false); await row('Camera').click(); await title('Camera'); await shot('22-wide-camera', false);
  await p.emulateMedia({ colorScheme: 'dark' }); await row('Wi-Fi').click(); await title('Wi-Fi'); await p.waitForSelector('#wp'); await shot('23-wide-wifi', false); await p.setViewportSize({ width: 393, height: 852 });
});
problems.splice(0, 1e3, ...problems.filter((x) => !/ERR_FAILED/.test(x)));
await step('log out', async () => { await go('settings'); await p.click('text=Log out'); await p.waitForSelector('#u'); });
await finish();
