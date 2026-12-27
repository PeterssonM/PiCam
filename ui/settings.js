const PREF_GROUPS = [
  ['What gets recorded', ['movement', 'recording', 'camera']],
  ['Phone and network', ['wifi', 'secure', 'password']],
  ['This device', ['clock', 'storage', 'light', 'file', 'restart']],
];
const PREF_PAGES = {
  movement: ['Movement', () => { const m = prefOf('motion'); return { low: 'Low', medium: 'Medium', high: 'High', custom: 'Custom' }[m.level] + (prefWhole(m) ? '' : ', part of the picture'); }, prefMovement, true],
  recording: ['Recording', () => { const r = prefOf('recording'); return r.continuous ? 'All the time' : { video: 'Videos', photo: 'Photos', both: 'Videos and photos' }[r.mode]; }, prefRecording, true],
  camera: ['Camera', () => { const p = prefs.presets.find((x) => x.id === prefOf('camera').preset); return `${p.w}×${p.h}, ${p.fps} fps`; }, prefCamera, true],
  wifi: ['Wi-Fi', () => prefs.wifi && (prefs.wifi.on ? prefs.wifi.name : 'Off'), prefWifi],
  secure: ['Save to Photos', () => location.protocol === 'https:' ? 'On' : 'Not set up here', prefSecure],
  password: ['Name and password', null, prefPassword],
  clock: ['Clock', () => st?.now_ms ? hm(st.now_ms) : 'Not set', prefClock],
  storage: ['Storage', () => `${bytes(prefOf('system').min_free_mb * 1048576)} kept free`, prefStorage, true],
  light: ['Green light', () => prefOf('system').led ? 'On' : 'Off', prefLight, true],
  file: ['Settings file', null, prefFile],
  restart: ['Restart or switch off', null, prefRestart],
};
const PREF_WIDE = { full_hd: 39, hd: 39, fast: 27 };
const prefs = { kept: null, presets: null, drafts: {}, saves: 0, page: null, listAt: 0, via: null, wifi: null, edits: {} };
const prefOf = (part) => prefs.drafts[part] || prefs.kept[part];
const prefWhole = (m) => m.x < 0.001 && m.y < 0.001 && m.w > 0.999 && m.h > 0.999;
const prefEqual = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const prefTake = (got) => { prefs.kept = got.settings; prefs.presets = got.presets; };

function settings(arg) {
  const wide = matchMedia('(min-width: 60rem)'), id = Object.hasOwn(PREF_PAGES, arg || '') ? arg : wide.matches ? 'movement' : null;
  const viaList = prefs.via === location.hash; prefs.via = null;
  const me = prefs.page = { id, syncs: [], tick: null, leave: null };
  me.sync = () => { me.syncs.forEach((f) => f()); fold(!me.ready); };
  const body = h('div', { class: 'pref-body' });
  const back = h('a', { class: 'pref-back', href: '#settings', onclick: (e) => { if (viaList) { e.preventDefault(); history.back(); } } }, icon('back'), 'Settings');
  shell('settings', h('div', { class: 'prefs' },
    (!id || wide.matches) && prefList(me),
    id && h('section', { class: 'pref-page' }, !wide.matches && back, h(wide.matches ? 'h2' : 'h1', { class: 'pref-title' }, PREF_PAGES[id][0]), body)));
  const turned = () => route();
  wide.addEventListener('change', turned);
  leave = () => {
    wide.removeEventListener('change', turned);
    if (!id) { prefs.listAt = scrollY; prefs.via = location.hash; }
    prefs.page = null; me.leave?.();
  };
  tick = () => { me.listTick?.(); me.tick?.(); };
  let built = false;
  const build = () => {
    if (built || !id) return;
    built = true; body.replaceChildren(...PREF_PAGES[id][2](me).flat(9).filter(Boolean));
  };
  const load = async () => {
    const n = prefs.saves;
    try {
      const got = await cmd('get_settings');
      if (n === prefs.saves) prefTake(got);
    } catch (x) {
      if (!(x instanceof Refused) && prefs.page === me && !built) body.replaceChildren(prefText(x.message), btn('Try again', () => { body.replaceChildren(h('div', { class: 'skel' })); load(); }));
      return;
    }
    if (prefs.page !== me) return;
    build(); me.sync(); tick?.(); me.ready = true;
  };
  if (prefs.kept || (id && !PREF_PAGES[id][3])) build(); else body.replaceChildren(h('div', { class: 'skel' }));
  load();
  me.sync(); tick(); me.ready = built;
  if (!id) queueMicrotask(() => scrollTo(0, prefs.listAt));
}

function prefList(me) {
  const draws = [];
  const row = (id) => {
    const [name, value, , needs] = PREF_PAGES[id], [part, key] = { movement: ['motion'], recording: ['recording'], camera: ['camera'], storage: ['system', 'min_free_mb'], light: ['system', 'led'] }[id] || [], out = h('span', { class: 'pref-value' });
    draws.push(() => {
      const wait = prefs.edits[id] || part && prefs.drafts[part] && (!key || prefs.drafts[part][key] !== prefs.kept[part][key]);
      out.textContent = wait ? 'Not saved' : value && (prefs.kept || !needs) ? value() || '' : '';
      out.classList.toggle('person', !!wait);
    });
    return h('a', { class: 'pref-row', href: '#settings/' + id, 'aria-current': me.id === id ? 'page' : null }, h('span', {}, name), out, icon('next'));
  };
  const box = h('div', { class: 'pref-list' }, h('h1', {}, 'Settings'),
    PREF_GROUPS.map(([title, ids]) => prefBlock(title, h('div', { class: 'panel' }, ids.map(row)))),
    btn('Log out', prefLogOut, 'pref-out'),
    !me.id && prefSaver(me, PREF_PARTS));
  me.listTick = () => draws.forEach((f) => f()); me.syncs.push(me.listTick);
  if (!prefs.wifi) api('/api/network', { action: 'get' }).then((w) => { prefs.wifi = w; if (prefs.page === me) me.sync(); }).catch(() => {});
  return box;
}
async function prefLogOut(e) {
  const b = e.currentTarget;
  if (Object.values({ ...prefs.drafts, ...prefs.edits }).some(Boolean) && !await ask('Log out without saving?', 'Some changes in the settings are not saved.', 'Log out')) return;
  act({ currentTarget: b }, async () => { await api('/api/logout'); history.replaceState(null, '', '#live'); location.reload(); });
}

const PREF_PARTS = ['recording', 'camera', 'motion', 'system'];
function prefPut(part, change) {
  const next = { ...prefOf(part), ...change };
  if (prefEqual(next, prefs.kept[part])) delete prefs.drafts[part]; else prefs.drafts[part] = next;
  prefs.page?.sync();
}
async function prefSaveDrafts(parts) {
  const now = Object.fromEntries(parts.filter((k) => prefs.drafts[k]).map((k) => [k, prefs.drafts[k]]));
  const all = { ...prefs.kept, ...now }, r = await cmd('set_settings', { settings: all });
  prefs.saves++; prefs.kept = { ...prefs.kept, ...now };
  for (const k in now) if (prefEqual(prefs.drafts[k], now[k])) delete prefs.drafts[k];
  prefs.page?.sync();
  toast(r.camera_restarts ? 'Saved. The camera restarts now.' : 'Saved');
}
function prefBar(me, waiting, undo, save) {
  const text = h('p', { role: 'status' }), bar = h('div', { class: 'strip pref-bar', role: 'group', 'aria-label': 'Changes not saved', hidden: true, inert: true }, text, btn('Undo', () => { undo(); me.sync(); }), btn('Save', (e) => act(e, save).then(me.sync), 'primary')), lift = raise(bar, () => { bar.hidden = true; text.textContent = ''; });
  me.syncs.push(() => { const w = waiting(); if (w && (bar.hidden || bar.inert)) hush(!me.ready);
    lift(w, !me.ready); if (w && text.textContent !== w) text.textContent = w; });
  return bar;
}
function prefSaver(me, parts) {
  return prefBar(me, () => parts.some((k) => prefs.drafts[k]) && (prefs.drafts.motion && parts.includes('motion') || prefs.drafts.camera && parts.includes('camera') ? 'Saving restarts the camera.' : 'Not saved yet.'),
    () => { for (const k of parts) delete prefs.drafts[k]; }, () => prefSaveDrafts(parts));
}

function prefKit(me, part) {
  const now = () => prefOf(part), put = (k, v) => prefPut(part, { [k]: v });
  const when = (e, test) => { if (test) me.syncs.push(() => tuck(e, test(now()))); return e; };
  const pick = (label, k, opts, test) => {
    const id = 'set-' + k, sel = h('select', { id, onchange: () => put(k, typeof now()[k] === 'number' ? +sel.value : sel.value) });
    me.syncs.push(() => {
      const v = now()[k], list = typeof opts === 'function' ? opts(v) : opts;
      if (sel.options.length !== list.length) sel.replaceChildren(...list.map(([x, t]) => h('option', { value: String(x) }, t)));
      sel.value = String(v);
    });
    return when(h('div', { class: 'pref-line' }, h('label', { for: id }, label), sel, icon('next')), test);
  };
  const secs = (label, k, list, test) => pick(label, k, (v) => [...new Set([...list, v])].sort((a, b) => a - b).map((x) => [x, x === 0 ? 'None' : len(x)]), test);
  const flip = (label, k, note) => prefSwitch(label, 'set-' + k, note, () => now()[k], (x) => put(k, x.checked), me);
  const slide = (label, k, min, max, step, say = (x) => Number(x).toFixed(1), note, test) => {
    const id = 'set-' + k, out = h('output', { class: 'measured', for: id }), r = h('input', { type: 'range', id, min: String(min), max: String(max), step: String(step), oninput: () => put(k, +r.value) });
    me.syncs.push(() => { const v = now()[k]; out.textContent = say(v); if (+r.value !== v) r.value = String(v); });
    return when(h('div', { class: 'cell field' }, h('div', { class: 'top' }, h('label', { for: id }, label), out), r, note && prefText(note)), test);
  };
  const choice = (label, k, opts) => {
    const box = seg(label, opts, (v) => put(k, v)); me.syncs.push(() => box.set(now()[k]));
    return box;
  };
  return { now, put, when, pick, secs, flip, slide, choice };
}
function prefSwitch(label, id, note, on, change, me) {
  const x = h('input', { type: 'checkbox', role: 'switch', id, onchange: (e) => change(x, e) }), sync = () => { x.checked = !!on(); };
  if (me) me.syncs.push(sync); else sync();
  return h('div', { class: 'cell' }, h('div', { class: 'switch' }, h('label', { for: id }, label), x), note && prefText(note));
}
function prefBlock(title, ...kids) { return h('section', { class: 'stack' }, h('h2', { class: 'pref-group' }, title), kids); }
function prefText(t) { return h('p', { class: 'muted' }, t); }

function prefMovement(me) {
  const k = prefKit(me, 'motion'), pc = (x) => `${(x * 100).toFixed(x < 0.01 ? 2 : 1)} %`;
  const own = k.when(h('div', { class: 'panel' },
    k.slide('Change needed, share', 'difference_m', 0, 0.5, 0.01, pc, 'Compared to its brightness.'),
    k.slide('Change needed, fixed', 'difference_c', 1, 60, 1, undefined, 'Higher ignores more noise.'),
    k.slide('Part of the area that must change', 'region_threshold', 0.0005, 0.1, 0.0005, pc),
    k.slide('Check every', 'frame_period', 1, 30, 1, (x) => `${x} pictures`)), (m) => m.level === 'custom');

  let until = 0, asked = 0, scr = null, from = null, trying = false, gone = false;
  const video = h('video', { autoplay: true, playsinline: true, 'aria-label': 'Live picture' }); video.muted = true;
  const frame = h('div', { class: 'box' }), wait = h('p', { class: 'wait' }), sign = h('strong', { class: 'sign', role: 'status', hidden: true });
  const hold = (b) => { b.addEventListener('pointerdown', (e) => e.stopPropagation()); return b; };
  const see = hold(btn('Show the picture', () => { until = Date.now() + WATCH_MAX; draw(); })), hide = hold(btn('Hide', () => { until = 0; draw(); }, 'hide'));
  const area = h('div', { class: 'area', role: 'group', 'aria-label': 'Area to watch' }, video, wait, frame, sign, see, hide);
  const all = btn('Whole picture', () => prefPut('motion', { x: 0, y: 0, w: 1, h: 1 }), 'plain');
  me.syncs.push(() => {
    const p = prefs.presets.find((x) => x.id === prefs.kept.camera.preset), m = k.now();
    area.style.aspectRatio = `${p.w} / ${p.h}`; all.disabled = prefWhole(m);
    for (const [a, b] of [['left', 'x'], ['top', 'y'], ['width', 'w'], ['height', 'h']]) frame.style[a] = m[b] * 100 + '%';
  });
  const at = (e) => { const b = area.getBoundingClientRect(); return [(e.clientX - b.left) / b.width, (e.clientY - b.top) / b.height].map((x) => Math.min(1, Math.max(0, x))); };
  const r3 = (x) => Math.round(x * 1000) / 1000;
  area.addEventListener('pointerdown', (e) => { if (!until) return; from = at(e); area.setPointerCapture(e.pointerId); });
  area.addEventListener('pointermove', (e) => {
    if (!from) return;
    const p = at(e), side = (i) => { const a = r3(Math.min(from[i], p[i], 0.95)); return [a, r3(Math.min(1 - a, Math.max(0.05, Math.abs(p[i] - from[i]))))]; };
    const [x, w] = side(0), [y, tall] = side(1);
    prefPut('motion', { x, y, w, h: tall });
  });
  for (const x of ['pointerup', 'pointercancel']) area.addEventListener(x, () => { from = null; });
  video.addEventListener('loadeddata', () => { wait.hidden = true; appear(video); });
  video.addEventListener('timeupdate', () => scr?.moved(true));
  video.addEventListener('error', () => { scr?.stop(); scr = null; });
  const draw = () => {
    if (Date.now() > until) until = 0;
    const c = st.camera;
    if (scr && (!until || scr.gen !== c.live)) { scr.stop(); scr = null; }
    if (!scr) { wait.hidden = !until; wait.textContent = st.lost || (c.ok ? 'Starting the picture' : guard()[2]); }
    else if (video.readyState > 1) { wait.hidden = scr.quiet() < STILL; if (!wait.hidden) wait.textContent = st.lost || 'Waiting for the picture'; if (scr.quiet() > 10e3 && !st.lost) { scr.stop(); scr = null; } }
    if (until && !scr && c.live_ready) scr = { ...player(video, c.live), gen: c.live };
    if (until && !c.live_ready && Date.now() - asked > 3000) { asked = Date.now(); cmd('live').then(poll).catch(() => {}); }
    see.hidden = !!until; hide.hidden = !until; area.classList.toggle('drawing', !!until);
  };

  const test = async (on) => { trying = on; await cmd('test_mode', { on }); if (on && !trying) await cmd('test_mode', { on: false }); await poll(); };
  const tryB = h('button', { type: 'button', onclick: (e) => act(e, async () => {
    if (st.detect.test_left > 0) return test(false);
    if (prefs.drafts.motion) await prefSaveDrafts(['motion']);
    if (gone || document.hidden) return;
    until = Date.now() + WATCH_MAX; draw(); await test(true);
  }) }), tryT = prefText('');
  me.tick = () => {
    const d = st.detect, t = d.test_left > 0, moving = t && factsAt(wait.hidden && scr).moving && !st.lost && st.camera.ok;
    tryB.textContent = t ? 'Stop trying' : prefs.drafts.motion ? 'Save and try the sensitivity' : 'Try the sensitivity'; tryB.className = t ? 'on' : '';
    tryT.textContent = t ? `Recording is back in ${len(d.test_left)}.` : 'Movement is not recorded meanwhile.';
    const word = st.lost ? 'No contact' : !st.camera.ok ? 'The camera is starting' : moving ? 'Movement' : 'Still';
    sign.hidden = !t; area.classList.toggle('moving', moving); if (sign.textContent !== word) sign.textContent = word;
    draw();
  };
  for (const x of ['picture', 'timeupdate']) video.addEventListener(x, () => { if (!gone) me.tick(); });
  me.syncs.push(me.tick);
  const stop = () => { until = 0; scr?.stop(); scr = null; if (trying || st?.detect.test_left > 0) { trying = false; cmd('test_mode', { on: false }).catch(() => {}); } };
  const away = () => { if (document.hidden) stop(); };
  document.addEventListener('visibilitychange', away);
  me.leave = () => { gone = true; document.removeEventListener('visibilitychange', away); stop(); };
  return [
    prefBlock('Sensitivity', k.choice('Sensitivity', 'level', [['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['custom', 'Custom']]), own),
    h('section', { class: 'stack' }, h('div', { class: 'pref-head' }, h('h2', { class: 'pref-group' }, 'Area to watch'), all), area, prefText('Draw a box. Movement outside it is ignored.')),
    h('section', { class: 'stack' }, tryB, tryT),
    prefSaver(me, ['motion'])];
}
function prefRecording(me) {
  const k = prefKit(me, 'recording'), film = (r) => r.mode !== 'photo', fixed = (r) => film(r) && r.stop_mode === 'fixed';
  return [
    prefBlock('When something moves, save', k.choice('When something moves, save', 'mode', [['video', 'A video'], ['photo', 'Photos'], ['both', 'Both']]),
      h('div', { class: 'panel' },
        k.pick('Stop the video', 'stop_mode', [['still', 'When still'], ['fixed', 'After a time']], film),
        k.secs('Still for', 'still_secs', [3, 5, 10, 15, 20, 30, 60, 120], (r) => film(r) && !fixed(r)),
        k.secs('Time', 'fixed_secs', [10, 20, 30, 60, 120, 300, 600, 1800], fixed),
        k.secs('Longest video', 'max_clip_secs', [30, 60, 120, 300, 600, 1800], film),
        k.secs('Include the time before', 'pre_secs', [0, 2, 3, 5, 8, 10], film),
        k.pick('Photos', 'photo_every_secs', (v) => [...new Set([0, 1, 2, 5, 10, 30, 60, v])].sort((a, b) => a - b).map((x) => [x, x === 0 ? 'One each time' : x === 1 ? 'Every second' : x === 60 ? 'Every minute' : `Every ${len(x)}`]), (r) => r.mode !== 'video')),
      k.when(prefText('Longer movement continues in a new video.'), film)),
    h('div', { class: 'panel' }, k.flip('Always record', 'continuous')),
    h('div', { class: 'panel' }, k.secs('Wait after plugging in', 'arm_delay_secs', [0, 10, 30, 60, 120, 300])),
    prefSaver(me, ['recording'])];
}
function prefCamera(me) {
  const k = prefKit(me, 'camera'), pc = (x) => `${Math.round(x * 100)} %`, two2 = (x) => Number(x).toFixed(2), zoomed = (c) => c.zoom > 1;
  const views = prefs.presets.map((p) => {
    const x = h('input', { type: 'radio', name: 'preset', value: p.id, onchange: () => k.put('preset', p.id) });
    me.syncs.push(() => { x.checked = k.now().preset === p.id; });
    return h('label', { class: 'pref-choice' }, x, h('span', {}, `${p.w}×${p.h}`, h('span', { class: 'muted' }, `${p.fps} fps, ${PREF_WIDE[p.id] || 62}° view`)), icon('check'));
  });
  const cost = prefText('');
  me.syncs.push(() => {
    const rate = prefs.presets.find((p) => p.id === k.now().preset).bitrate * { low: 0.6, medium: 1, high: 1.8 }[k.now().quality];
    cost.textContent = `${(rate / 1e6).toFixed(1)} Mbit/s, room for about ${Math.max(0, Math.round((st.disk.total - st.disk.reserve) * 8 / rate / 3600))} h`;
  });
  return [
    prefBlock('View', h('div', { class: 'panel', role: 'radiogroup', 'aria-label': 'View' }, views)),
    prefBlock('Quality', k.choice('Quality', 'quality', [['low', 'Low'], ['medium', 'Medium'], ['high', 'High']]), cost),
    h('div', { class: 'panel' }, k.flip('Date and time in the picture', 'text', 'With size, fps, movement and night mode. Only new recordings.')),
    h('div', { class: 'panel' }, k.flip('Upside down', 'vflip'), k.flip('Mirror', 'hflip')),
    k.when(h('div', { class: 'panel' }, k.flip('Night mode', 'dark', 'By itself, in steps. The darker, the fewer fps: 30 down to 10.')), (c) => c.exposure === 'normal' && prefs.presets.find((p) => p.id === c.preset).fps === 30),
    h('div', { class: 'panel' }, tucked('Fine tuning', h('div', { class: 'tuning' },
      k.slide('Zoom', 'zoom', 1, 4, 0.1, (x) => `${Number(x).toFixed(1)}×`), k.slide('Zoom, left to right', 'zoom_x', 0, 1, 0.01, pc, null, zoomed), k.slide('Zoom, top to bottom', 'zoom_y', 0, 1, 0.01, pc, null, zoomed),
      k.slide('Brightness', 'brightness', -1, 1, 0.05, two2), k.slide('Exposure', 'ev', -3, 3, 0.25, (x) => (x > 0 ? '+' : '') + two2(x)),
      k.slide('Contrast', 'contrast', 0, 3, 0.1), k.slide('Colour', 'saturation', 0, 3, 0.1), k.slide('Sharpness', 'sharpness', 0, 4, 0.1),
      k.pick('Shutter', 'exposure', [['normal', 'Normal'], ['sport', 'Fast, less blur, darker']]),
      k.pick('Measure light in', 'metering', [['centre', 'Mostly the middle'], ['spot', 'Only the middle'], ['average', 'The whole picture']]),
      k.pick('Colour of the light', 'awb', [['auto', 'Automatic'], ['daylight', 'Daylight'], ['cloudy', 'Cloudy'], ['indoor', 'Indoor'], ['tungsten', 'Warm bulb'], ['incandescent', 'Very warm bulb'], ['fluorescent', 'Fluorescent']]),
      k.pick('Remove noise', 'denoise', [['auto', 'Automatic'], ['cdn_fast', 'Fast'], ['cdn_off', 'Only in brightness'], ['off', 'Off']]),
      k.pick('Lamp flicker', 'flicker', [['50hz', '50 Hz, Europe'], ['60hz', '60 Hz, America'], ['off', 'Off']])))),
    prefSaver(me, ['camera'])];
}

function prefWifi(me) {
  let edit = null;
  const kept = () => { prefs.edits.wifi = edit.changed() ? edit.now() : null; me.sync(); };
  const bar = prefBar(me, () => edit?.changed() && 'Your phone must join the Wi-Fi again.', () => { edit.undo(); prefs.edits.wifi = null; }, () => edit.save());
  const box = h('div', { class: 'pref-body' }, h('div', { class: 'skel' })), net = (action, more) => api('/api/network', { action, ...more });
  const load = async () => {
    let w; try { w = await net('get'); } catch (x) { if (!(x instanceof Refused)) box.replaceChildren(prefText(x.message), btn('Try again', load)); return; }
    prefs.wifi = w; if (prefs.page !== me) return;
    me.sync();
    const n = w.qr.length;
    const door = (label, id, time, note) => {
      const b = h('button', { type: 'button', id, 'aria-label': label, onclick: (e) => act(e, () => net(id, { on: !w[id] }), w[id] ? 'Closed' : `Open for ${time}`).then((r) => { if (r) { w[id] = !w[id]; draw(); } }) });
      const draw = () => { b.textContent = w[id] ? 'Close' : 'Open'; b.setAttribute('aria-pressed', String(!!w[id])); };
      draw();
      return h('div', { class: 'cell stack' }, h('div', { class: 'pref-door' }, h('span', {}, label), b), prefText(note));
    };
    const own = prefs.edits.wifi || w, name = h('input', { id: 'wn', value: own.name, maxlength: '32', required: true, autocapitalize: 'none', autocomplete: 'off', spellcheck: 'false' });
    const pass = h('input', { type: 'password', id: 'wp', value: own.password, minlength: '16', maxlength: '63', required: true, autocapitalize: 'none', autocomplete: 'off', spellcheck: 'false' });
    const eye = btn('Show', () => { const on = pass.type === 'password'; pass.type = on ? 'text' : 'password'; eye.textContent = on ? 'Hide' : 'Show'; });
    const channel = h('select', { id: 'wc' }, [1, 6, 11].map((c) => h('option', { value: String(c), selected: c === own.channel }, String(c))));
    edit = {
      now: () => ({ name: name.value, password: pass.value, channel: +channel.value }),
      changed: () => name.value !== w.name || pass.value !== w.password || +channel.value !== w.channel,
      undo: () => { name.value = w.name; pass.value = w.password; channel.value = String(w.channel); },
      save: async () => {
        const next = edit.now();
        if (!form.reportValidity() || !await ask('Change the Wi-Fi?', 'Your phone loses the connection. Join again with the new name and password. Write them down first.', 'Change')) return;
        await net('set', next); Object.assign(w, next); prefs.wifi = prefs.edits.wifi = null; toast('Saved. Join the Wi-Fi again.');
      },
    };
    const form = h('form', { oninput: kept, onsubmit: (e) => e.preventDefault() },
    h('div', { class: 'field' }, h('label', { for: 'wn' }, 'Name'), name),
    h('div', { class: 'field' }, h('label', { for: 'wp' }, 'Password, 16 characters or more'), h('div', { class: 'pref-secret' }, pass, eye)),
    h('div', { class: 'field' }, h('label', { for: 'wc' }, 'Radio channel'), channel, prefText('Try another if saving is slow.')));
    const code = h('div', { class: 'stack', hidden: true }, prefText(`Scan it, then open http://${w.address}`),
      s('svg', { class: 'qr', viewBox: `-3 -3 ${n + 6} ${n + 6}`, role: 'img', 'aria-label': 'Code for joining the Wi-Fi' }, s('rect', { class: 'paper', x: -3, y: -3, width: n + 6, height: n + 6 }), s('path', { d: w.qr.flatMap((r, y) => [...r].map((c, x) => c === '1' ? `M${x} ${y}h1v1h-1z` : '')).join('') })));
    const codeB = btn('Show the code for another phone', () => { const on = codeB.getAttribute('aria-expanded') !== 'true'; codeB.textContent = on ? 'Hide the code' : 'Show the code for another phone'; codeB.setAttribute('aria-expanded', String(on)); tuck(code, on); fold(); });
    codeB.setAttribute('aria-expanded', 'false');
    const fact = (a, b) => h('div', {}, h('dt', {}, a), h('dd', {}, b));
    box.replaceChildren(...[
      h('section', { class: 'stack' }, h('dl', { class: 'panel facts' }, fact('Network', w.on ? w.name : 'Off'), fact('Protection', 'WPA2, AES'), fact('Connected', `${w.phones} ${w.phones === 1 ? 'device' : 'devices'}`)), codeB, code),
      prefBlock('Let in for a while', h('div', { class: 'panel' },
        door('Allow repairs over Wi-Fi', 'ssh', '3 hours', 'SSH, for 3 hours.'),
        door('Show this page on the home network', 'home', 'one hour', w.cable ? 'For one hour, over the cable. Not encrypted.' : 'For one hour. Needs the network cable.'))),
      prefBlock('Name and password of the Wi-Fi', form),
    ].filter(Boolean));
    kept();
  };
  load();
  return [box, bar];
}
function prefSecure(me) {
  let now = false, want = false;
  const bar = prefBar(me, () => want !== now && 'Not saved yet.', () => { want = now; prefs.edits.secure = null; }, async () => { await api('/api/secure', { only: want }); now = want; prefs.edits.secure = null; toast('Saved'); });
  const box = h('div', { class: 'pref-body' }, h('div', { class: 'skel' }));
  const load = async () => {
    let v; try { v = await api('/api/secure'); } catch (x) { if (!(x instanceof Refused)) box.replaceChildren(prefText(x.message), btn('Try again', load)); return; }
    if (v.secure) {
      now = v.only; want = prefs.edits.secure?.only ?? now;
      box.replaceChildren(h('p', {}, 'Saving to Photos works here.'),
        h('div', { class: 'panel' }, prefSwitch('Always use the secure page', 'only', 'Phones without the certificate see a warning.', () => want, (x) => { want = x.checked; prefs.edits.secure = want === now ? null : { only: want }; me.sync(); }, me)),
        prefText('Home screen icon: Share, then Add to Home Screen, from this page.'));
      return me.sync();
    }
    if (!v.ready) return box.replaceChildren(prefText('The Pi has not made its certificate yet. Restart the Pi and look again.'));
    box.replaceChildren(h('p', {}, 'Do this once on each iPhone.'),
      h('ol', { class: 'steps' },
        h('li', {}, 'In Safari, on the camera\'s own Wi-Fi, get the certificate. Tap Allow.', h('a', { class: 'btn', href: '/picam.crt' }, 'Get the certificate')),
        h('li', {}, 'Open the iPhone\'s Settings. Tap Profile Downloaded at the top, then Install.'),
        h('li', {}, 'In Settings, go to General, About, Certificate Trust Settings. Turn on the one that begins with Picam.'),
        h('li', {}, 'Open the secure page and log in there. No warning means it worked.', h('a', { class: 'btn primary', href: `https://${v.address}/` }, 'Open the secure page'))),
      prefText('The certificate works for this camera only.'));
  };
  load();
  return [box, bar];
}
function prefPassword() {
  const old = h('input', { type: 'password', id: 'old', autocomplete: 'current-password', required: true }), user = h('input', { id: 'nu', autocomplete: 'username', autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false', required: true }), pw = h('input', { type: 'password', id: 'np', autocomplete: 'new-password', minlength: '8', required: true });
  return [h('form', { onsubmit: async (e) => { e.preventDefault(); const f = e.target; if (await act({ currentTarget: e.submitter }, () => api('/api/password', { old: old.value, user: user.value, password: pw.value }), 'Changed')) f.reset(); } },
    [['Current password', old], ['New name', user], ['New password, 8 characters or more', pw]].map(([t, i]) => h('div', { class: 'field' }, h('label', { for: i.id }, t), i)),
    h('button', { class: 'primary' }, 'Change'), prefText('Other devices are logged out.'))];
}

function prefClock(me) {
  const time = h('p', { class: 'measured pref-time' }), src = prefText(''), when = h('input', { type: 'datetime-local', step: '1', id: 'when', value: localInput(nowMs()) });
  const put = (e, unix_ms, source) => act(e, () => api('/api/time', { unix_ms, source }).then(poll));
  me.tick = () => {
    time.textContent = st.now_ms ? `${dayName(dayKey(st.now_ms))} ${hm(st.now_ms, true)}` : 'Not set';
    src.textContent = { ntp: 'Set by the internet', phone: 'Set by your phone', manual: 'Set by hand' }[st.time_source] || 'Your phone sets it by itself.';
  };
  return [h('section', { class: 'stack' }, h('div', {}, time, src), btn('Use the time of this phone', (e) => put(e, Date.now(), 'phone'))),
    h('section', { class: 'stack' }, h('div', { class: 'field' }, h('label', { for: 'when' }, 'Or set it by hand'), when), btn('Set this time', (e) => { const ms = new Date(when.value).getTime(); ms ? put(e, ms, 'manual') : toast('Choose a date and a time first.'); }))];
}
function prefStorage(me) {
  const k = prefKit(me, 'system'), free = h('dd', { class: 'measured' });
  me.tick = () => { free.textContent = `${bytes(st.disk.free)} of ${bytes(st.disk.total)}`; };
  return [h('section', { class: 'stack' }, h('div', { class: 'panel' }, h('dl', { class: 'facts' }, h('div', {}, h('dt', {}, 'Free now'), free)),
    k.pick('Always keep free', 'min_free_mb', (v) => [...new Set([500, 1000, 1500, 3000, 5000, v])].sort((a, b) => a - b).map((x) => [x, bytes(x * 1048576)]))), prefText('Then the oldest are deleted. Favourites stay.')), prefSaver(me, ['system'])];
}
function prefLight(me) {
  return [h('div', { class: 'panel' }, prefKit(me, 'system').flip('Green light on the Pi', 'led')),
    prefBlock('What it says', h('dl', { class: 'panel facts' }, [['Short blink', 'Watching'], ['Double blink', 'Paused'], ['Fast', 'A problem']].map(([a, b]) => h('div', {}, h('dt', {}, a), h('dd', {}, b))))), prefSaver(me, ['system'])];
}
function prefFile(me) {
  const fill = (e, get) => act(e, async () => {
    const got = await cmd('get_settings'), next = await get(got), fits = (a, b) => a && Object.keys(b).every((k) => a[k] === undefined || typeof a[k] === typeof b[k]);
    if (!next || !PREF_PARTS.every((k) => fits(next[k], got.settings[k])) || !got.presets.some((p) => p.id === (next.camera.preset ?? got.settings.camera.preset))) return toast('This is not a settings file.');
    prefTake(got); prefs.drafts = {};
    for (const k of PREF_PARTS) prefPut(k, Object.fromEntries(Object.keys(got.settings[k]).filter((x) => next[k][x] !== undefined).map((x) => [x, next[k][x]])));
    if (!Object.keys(prefs.drafts).length) toast('The settings are already like that.');
  });
  const file = h('input', { type: 'file', accept: 'application/json,.json', id: 'imp', class: 'visually-hidden', onchange: () => {
    const f = file.files[0]; if (!f) return;
    fill(null, async () => { let x = null; try { x = JSON.parse(await f.text()); } catch {} file.value = ''; return x?.recording && x.camera && x.motion && x.system ? x : null; });
  } });
  const save = async () => {
    const got = await cmd('get_settings'), a = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify(got.settings, null, 2)], { type: 'application/json' })), download: 'picam-settings.json' });
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60e3);
  };
  return [
    h('section', { class: 'stack' }, btn('Save a copy', (e) => act(e, save)), file, h('label', { class: 'btn', for: 'imp' }, 'Load a copy')),
    h('section', { class: 'stack pref-far' }, btn('Reset all settings', (e) => fill(e, (got) => got.defaults), 'danger'), prefText('Recordings, Wi-Fi and passwords stay.')),
    prefSaver(me, PREF_PARTS)];
}
function prefRestart() {
  const wait = async () => { if (st) return; try { const r = await fetch('/icon.png', { cache: 'no-store', signal: AbortSignal.timeout(4000) }); if (r.ok) return route(); } catch {} setTimeout(wait, 3000); };
  const end = async (e, action, title, text, yes, head, then) => {
    const b = e.currentTarget;
    if (!await ask(title, text, yes) || !await act({ currentTarget: b }, () => api('/api/system', { action }))) return;
    hangUp(); st = null; leave?.(); leave = tick = bar4 = null; route.refresh = route.events = route.arrived = null;
    history.replaceState(null, '', '#live');
    $app.replaceChildren(h('main', { class: 'login' }, h('h1', {}, head), prefText(then), ...(action === 'reboot' ? [btn('Connect again', () => route(), 'primary')] : [])));
    if (action === 'reboot') setTimeout(wait, 15000);
  };
  return [
    h('section', { class: 'stack' }, btn('Restart the camera program', (e) => act(e, () => cmd('restart_camera'), 'The camera restarts')), prefText('If the picture hangs.')),
    h('section', { class: 'stack' }, btn('Restart the Pi', (e) => end(e, 'reboot', 'Restart the Pi?', 'It takes about a minute. Nothing is recorded in that time.', 'Restart', 'The Pi is restarting', 'This page comes back by itself in about a minute. If not, check that your phone is on the right Wi-Fi.')), prefText('About a minute.')),
    h('section', { class: 'stack pref-far' }, btn('Switch off safely', (e) => end(e, 'poweroff', 'Switch off the Pi?', 'It shuts down properly and records nothing while it is off. To start it again, unplug it and plug it back in.', 'Switch off', 'The Pi is switching off', 'Wait 15 seconds before you pull the plug.'), 'danger'))];
}
