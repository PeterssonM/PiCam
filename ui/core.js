const $app = document.getElementById('app');
let st = null;
let lib = null;
let tick = null;
let leave = null;

function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v;
    else if (k in e && typeof v !== 'string') e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat(9).filter((x) => x != null && x !== false));
  return e;
}
const NS = 'http://www.w3.org/2000/svg';
function s(tag, props, ...kids) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(props || {})) e.setAttribute(k, v);
  e.append(...kids.flat());
  return e;
}
const ICONS = {
  live: 'M4 7h11a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1zM16 11l5-3v8l-5-3',
  library: 'M4 5h16v14H4zM4 9h16M8 5v4M16 5v4M10.5 12v4l3.5-2z',
  settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4M4 12h16',
  photo: 'M4 8h3l2-3h6l2 3h3v11H4zM12 16.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z',
  guard: 'M12 3.5l7 2.5v5.5c0 4.3-2.9 7.6-7 9-4.1-1.4-7-4.7-7-9V6zM8.8 12l2.3 2.3 4.2-4.4',
  unguard: 'M12 3.5l7 2.5v5.5c0 4.3-2.9 7.6-7 9-4.1-1.4-7-4.7-7-9V6zM4 4l16 16',
  stop: 'M7 7h10v10H7z',
  wait: 'M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM12 8v4.5l3 1.8',
  alert: 'M12 4.5l8.5 15h-17zM12 10v4.5M12 17v.2',
  share: 'M12 3.5v11M8 7l4-3.5L16 7M7 10.5H5V20h14v-9.5h-2',
  star: 'M12 4l2.4 5.1 5.6.7-4.1 3.9 1 5.6-4.9-2.8-4.9 2.8 1-5.6L4 9.8l5.6-.7z',
  trash: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13M10.5 11v5M13.5 11v5',
  down: 'M12 4v11M7.5 11l4.5 4.5 4.5-4.5M5 20h14',
  back: 'M14.5 5.5L8 12l6.5 6.5',
  next: 'M9.5 5.5L16 12l-6.5 6.5',
  up: 'M5.5 14.5L12 8l6.5 6.5',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  filter: 'M4 7h16M7 12h10M10 17h4',
  full: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
  monitor: 'M3 13h4l2.5-7 4.5 12 2.5-5H21',
};
const icon = (n) => s('svg', { class: 'i', viewBox: '0 0 24 24', 'aria-hidden': 'true' }, s('path', { d: ICONS[n] }));
const btn = (label, onclick, cls, ic) => h('button', { type: 'button', class: cls, onclick }, ic && icon(ic), label);

class Refused extends Error {}
class NoContact extends Error {}
async function api(path, body, most = 15000) {
  let r;
  try {
    r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-picam': '1' }, body: JSON.stringify(body || {}), signal: AbortSignal.timeout(most) });
  } catch { throw new NoContact('No contact with the camera. Is your phone on its Wi-Fi?'); }
  const v = await r.json().catch(() => ({}));
  if (r.status === 401 && path !== '/api/login') { st = null; login(); throw new Refused('Please log in.'); }
  if (!r.ok) throw Error(v.error || 'Something went wrong.');
  return v;
}
const cmd = (c, more) => api('/api/cmd', { cmd: c, ...more }, c === 'status' || c === 'arm' ? 5000 : undefined);
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const token = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), ms = (n) => parseFloat(token(n)), same = (a) => a, soon = (a) => Math.min(1, a * 2);
function travel(parts, open, close, done) {
  let to = 0, from = 0, runs = [];
  const now = () => { const p = runs[0]?.effect.getComputedTiming().progress; return p == null ? to : from + (to - from) * p; };
  const rest = () => { runs.forEach((a) => a.cancel()); runs = []; };
  return {
    get on() { return to; }, get busy() { return runs.length > 0; },
    set(v) { to = v; done?.(v); rest(); },
    go(v, start = now()) {
      const old = runs, still = calm.matches, timing = { duration: still ? ms('--fade-out') : ms(v ? open : close) * Math.max(0.5, Math.abs(v - start)), easing: token(still ? '--ease-out' : '--ease-move'), fill: 'both' };
      from = start; to = v;
      const mine = runs = still ? parts().filter((x) => x.fade).map((x) => x.el.animate({ opacity: [x.fade(start), x.fade(v)] }, timing)) : parts().map((x) => x.el.animate([0, 0.25, 0.5, 0.75, 1].map((k) => x.look(start + (v - start) * k)), timing));
      old.forEach((a) => a.cancel());
      Promise.all(mine.map((a) => a.finished)).then(() => { if (mine === runs) { done?.(v); rest(); } }, () => {});
    },
  };
}
function raise(el, gone = () => { el.hidden = true; }) {
  const run = travel(() => [{ el, fade: same, look: (a) => ({ opacity: soon(a), transform: `translateY(${(1 - a) * 16}px)` }) }], '--move-in', '--move-out', (a) => { if (!a) gone(); });
  return (on, quick) => {
    if (on) el.hidden = false;
    if (!!on === !!run.on && !quick) return;
    el.inert = !on; quick ? run.set(+!!on) : run.go(+!!on);
  };
}
const appear = (el, from = 0, size) => el.animate({ opacity: [from, 1], ...(size && !calm.matches && { transform: [`scale(${size})`, 'none'] }) }, { duration: ms('--fade-in'), easing: token('--ease-out') });
function slip(els, way) {
  const list = way ? [...els].filter((e) => { const r = e.getBoundingClientRect(); return r.height && r.bottom > 0 && r.top < innerHeight; }) : [];
  for (const e of list) e.animate(calm.matches ? { opacity: [0, 1] } : { opacity: [0.4, 1], transform: [`translateX(${way * 24}px)`, 'none'] }, { duration: ms(calm.matches ? '--fade-out' : '--move-in'), easing: token('--ease-out') });
}
const mark = () => h('span', { class: 'mark', 'aria-hidden': 'true' });
function aim(m, n) {
  const way = Math.sign(n - (m.at ?? n));
  m.at = n; m.style.setProperty('--at', n);
  if (way && calm.matches) appear(m);
  return way;
}
function seg(label, opts, pick) {
  const m = mark(), all = opts.map(([v, name]) => h('button', { type: 'button', onclick: () => pick(v) }, name)), box = h('div', { class: 'seg', role: 'group', 'aria-label': label }, m, all);
  box.style.setProperty('--n', opts.length);
  box.set = (v) => { const n = opts.findIndex((o) => o[0] === v); if (n === m.at) return 0; all.forEach((b, i) => b.setAttribute('aria-pressed', String(i === n))); return aim(m, n); };
  return box;
}
function swap(...texts) {
  const box = h('span', { class: 'swap' }, texts.map((t) => h('strong', {}, t)));
  box.to = (n) => [...box.children].forEach((e, i) => e.classList.toggle('now', i === n));
  return box;
}
function morph(states, now, paint, ...kids) {
  const e = s('svg', { class: 'i', viewBox: '0 0 24 24', 'aria-hidden': 'true' }, kids); let at = states[now], frame = 0;
  paint(at);
  e.to = (name, quick) => {
    if (name === now) return;
    now = name; cancelAnimationFrame(frame);
    const from = at, to = states[name], long = ms('--move-small'), set = (k) => paint(at = from.map((x, i) => x + (to[i] - x) * k));
    if (quick || calm.matches) { set(1); if (!quick) appear(e); return; }
    let began = 0;
    const step = (t) => { began ||= t - 16; const k = Math.min(1, (t - began) / long); set(1 - (1 - k) ** 3); if (k < 1) frame = requestAnimationFrame(step); };
    frame = requestAnimationFrame(step);
  };
  return e;
}

const turned = new Set(); let folding = null;
const tuck = (el, show) => { if ((el.shown ?? !el.hidden) !== !!show) { el.shown = !!show; turned.has(el) ? turned.delete(el) : turned.add(el); } };
function fold(quick) {
  const els = [...turned]; turned.clear(); if (!els.length) return;
  const goal = els.map((e) => e.shown), settle = (k = 1) => els.forEach((e, i) => { e.hidden = goal[i] !== !!k; }), old = folding;
  els.forEach((e) => { e.inert = !e.shown; });
  if (old && els.length === old.els.length && els.every((e) => old.els.includes(e))) return quick ? old.run.set(+!old.run.on) : old.run.go(+!old.run.on);
  old?.run.set(old.run.on);
  if (quick) return settle();
  const track = [], y = scrollY, holds = (e) => els.some((x) => e !== x && e.contains(x));
  const walk = (box, up, frame) => {
    let prev = null;
    for (const el of box.children) {
      const turns = els.includes(el), sits = getComputedStyle(el).position; if (el.hidden && !turns || /fixed|absolute/.test(sits)) continue;
      const way = holds(el), t = { el, up, frame, prev, turns, way, slides: sits === 'sticky' ? 'translate' : 'transform', round: way && el.matches('.panel') ? getComputedStyle(el).borderRadius : null };
      track.push(prev = t); if (way) walk(el, t, t.round != null ? t : frame);
    }
  };
  walk($app.querySelector(':scope > main'), null, null);
  const look = () => track.map(({ el }) => { const r = el.getBoundingClientRect(); return [r.top, r.height]; }), was = look();
  els.forEach((e) => { e.hidden = false; }); const all = look();
  settle(); const will = look();
  els.forEach((e) => { e.hidden = false; }); if (scrollY !== y) scrollTo(0, y);
  track.forEach((t, i) => {
    [t.top, t.tall] = all[i];
    t.at = [was[i], will[i]].map(([top, tall], k) => { const there = !t.turns || goal[els.indexOf(t.el)] === !!k; return { there, by: there ? top - t.top : t.prev ? t.prev.at[k].by - t.prev.at[k].cut : t.up?.at[k].by ?? 0, cut: there ? t.tall - tall : t.tall }; });
  });
  for (const k of [0, 1]) {
    const far = Math.max(0, ...track.filter((t) => t.turns && t.at[k].there).map((t) => t.top + t.at[k].by + t.tall - innerHeight));
    if (far) for (const t of track) { const a = t.at[k], low = t.top + a.by + t.tall - a.cut; if (t.turns && a.there || t.round != null) a.cut += Math.max(0, Math.min(far, low - innerHeight)); else if (!t.way && t.top + a.by >= innerHeight) a.by -= far; }
  }
  const mix = ([a, b], k) => a + (b - a) * k, both = (t, n) => [t.at[0][n], t.at[1][n]], seen = (t) => [0, 1].some((k) => t.top + t.at[k].by < innerHeight && t.top + t.at[k].by + t.tall > 0);
  const parts = track.filter((t) => seen(t) && (t.turns || t.round != null || !t.way && t.at.some((a) => a.by))).map((t) => {
    const by = both(t, 'by').map((x, k) => x - (t.frame?.at[k].by ?? 0)), cut = both(t, 'cut'), dim = t.turns && both(t, 'there').map(Number);
    return { el: t.el, fade: dim && ((k) => mix(dim, k)), look: (k) => ({ [t.slides]: t.slides === 'translate' ? `0 ${mix(by, k)}px` : `translateY(${mix(by, k)}px)`, ...((t.turns || t.round != null) && { clipPath: `inset(0 0 ${mix(cut, k)}px 0 round ${t.round ?? 0})` }), ...(dim && { opacity: mix(dim, k) }) }) };
  });
  const rims = track.filter((t) => t.round != null).map((t) => { const el = h('span', { class: 'rim', 'aria-hidden': 'true' }); el.style.borderRadius = t.round; t.el.append(el); parts.push({ el, look: (k) => ({ transform: `translateY(${-mix(both(t, 'cut'), k)}px)` }) }); return el; });
  const more = goal.includes(true), run = travel(() => parts, more ? '--move-open' : '--move-close', more ? '--move-close' : '--move-open', (k) => { folding = null; rims.forEach((e) => e.remove()); settle(k); });
  folding = { els, run }; run.go(1, 0);
}
function tucked(name, body, open) {
  const b = h('button', { type: 'button', class: 'opener', 'aria-expanded': 'false', onclick: () => { const on = !b.matches('[aria-expanded="true"]'); b.setAttribute('aria-expanded', String(on)); if (on) open?.(); tuck(body, on); fold(); } }, name, icon('next'));
  body.hidden = true; b.open = () => b.matches('[aria-expanded="true"]');
  return h('div', { class: 'tucked' }, b, body);
}

let toastTimer;
const $toast = document.getElementById('toast'), toastUp = raise($toast, () => { $toast.replaceChildren(); $toast.inert = false; });
function hush(quick) { clearTimeout(toastTimer); $toast.classList.remove('show', 'offers'); toastUp(false, quick); }
function toast(t, offers = []) {
  const again = $toast.classList.contains('show');
  $toast.replaceChildren(h('span', {}, t), ...offers.map(([name, f]) => btn(name, () => { hush(); f(); })));
  $toast.classList.toggle('offers', !!offers.length); $toast.classList.add('show'); toastUp(true);
  if (again) for (const e of $toast.children) appear(e);
  clearTimeout(toastTimer); toastTimer = setTimeout(hush, offers.length ? 7000 : 3500);
}
let menuOff = null;
function menu(button, opts) {
  if (button.menu) return button.menu(opts);
  const m = h('div', { class: 'menu', role: 'menu' }), over = h('div', { class: 'over', onclick: (e) => { if (e.target === over) turn(0); } }, m);
  const run = travel(() => [{ el: m, fade: same, look: (a) => ({ opacity: soon(a), transform: `scale(${0.85 + 0.15 * a})` }) }], '--move-in', '--move-out', (a) => { if (!a) { over.remove(); removeEventListener('keydown', keys, true); removeEventListener('resize', turned); button.menu = null; if (menuOff === off) menuOff = null; } });
  const fill = (opts) => m.replaceChildren(...opts.map((o) => o ? h('button', { type: 'button', role: o.on == null ? 'menuitem' : 'menuitemradio', 'aria-checked': o.on == null ? null : String(!!o.on), class: o.cls, onclick: () => { turn(0); o.run(); } }, o.icon && icon(o.icon), h('span', {}, o.label, o.note && h('span', { class: 'muted' }, o.note)), o.on ? icon('check') : null) : h('hr')));
  const turn = (a) => {
    button.setAttribute('aria-expanded', String(!!a)); if (!a && m.contains(document.activeElement)) button.focus({ preventScroll: true });
    over.inert = !a; run.go(a); if (a) m.querySelector('button').focus({ preventScroll: true });
  };
  const off = menuOff = () => { button.setAttribute('aria-expanded', 'false'); run.set(0); };
  const broad = innerWidth, turned = () => { if (innerWidth !== broad) off(); };
  const keys = (e) => {
    if (over.inert) return;
    if (e.key === 'Escape') { e.preventDefault(); turn(0); }
    if (e.key === 'Tab') turn(0);
    const all = [...m.querySelectorAll('button')], at = all.indexOf(document.activeElement), n = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: -1 }[e.key];
    if (n != null) { e.preventDefault(); all.at(n % all.length).focus(); }
  };
  button.menu = (opts) => { if (!run.on) fill(opts); turn(+!run.on); };
  fill(opts); document.body.append(over); addEventListener('keydown', keys, true); addEventListener('resize', turned);
  const b = button.getBoundingClientRect(), w = m.offsetWidth, tall = m.offsetHeight, below = innerHeight - b.bottom - 90 > tall + 8 || b.top < tall + 16, mid = b.left + b.width / 2, left = Math.max(8, Math.min(innerWidth - w - 8, mid - w / 2));
  m.style.left = left + 'px'; m.style.top = Math.max(8, Math.min(innerHeight - tall - 8, below ? b.bottom + 6 : b.top - tall - 6)) + 'px';
  m.style.transformOrigin = `${Math.max(16, Math.min(w - 16, mid - left))}px ${below ? '0' : '100%'}`;
  turn(1);
}
function keepFocus(box, draw) {
  const name = (e) => e.dataset.id || e.getAttribute('aria-label') || e.textContent, had = box.contains(document.activeElement) && name(document.activeElement);
  draw();
  if (had && !box.contains(document.activeElement)) [...box.querySelectorAll('button, a')].find((e) => name(e) === had)?.focus({ preventScroll: true });
}
async function act(e, f, done) {
  const b = e?.currentTarget, held = b && b === document.activeElement; if (b) b.disabled = true;
  try { const r = await f(); if (done) toast(done); return r ?? true; }
  catch (x) { if (!(x instanceof Refused)) toast(x.message); return null; }
  finally { if (b) b.disabled = false; if (held && b.isConnected && document.activeElement === document.body) b.focus({ preventScroll: true }); }
}
function sheet(form, left) {
  const d = h('dialog', {}, form); let over = false;
  const run = travel(() => [{ el: d, fade: same, look: (a) => ({ opacity: soon(a) }) }, { el: form, look: (a) => ({ transform: `scale(${0.94 + 0.06 * a})` }) }], '--move-in', '--move-out', (a) => { if (!a) d.remove(); });
  d.shut = (quick) => {
    if (over) return;
    over = true; d.close(); left?.();
    if (quick) return run.set(0);
    d.inert = true; d.setAttribute('open', ''); run.go(0);
  };
  d.addEventListener('cancel', (e) => { e.preventDefault(); d.shut(); }); d.addEventListener('close', () => d.shut());
  document.body.append(d); d.showModal(); run.go(1, 0);
  return d.shut;
}
function ask(title, text, yes, cls = 'danger') {
  return new Promise((res) => {
    const shut = sheet(h('form', { method: 'dialog', onsubmit: (e) => { e.preventDefault(); res(e.submitter?.value === 'yes'); shut(); } }, h('h2', {}, title), h('p', { class: 'muted' }, text),
      h('div', { class: 'row' }, h('button', { value: 'no' }, 'Cancel'), h('button', { value: 'yes', class: cls }, yes))), () => res(false));
  });
}
const two = (n) => String(n).padStart(2, '0');
const hm = (ms, sec) => { const d = new Date(ms); return `${two(d.getHours())}:${two(d.getMinutes())}${sec ? ':' + two(d.getSeconds()) : ''}`; };
const dayKey = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };
const dayStart = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d).getTime(); };
const dayName = (k) => {
  const t = nowMs();
  if (k === dayKey(t)) return 'Today';
  if (k === dayKey(dayStart(dayKey(t)) - 43200000)) return 'Yesterday';
  return new Date(dayStart(k)).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'long' });
};
const nowMs = () => st?.now_ms ?? Date.now();
const len = (x) => { x = Math.round(x); return x < 60 ? `${x} s` : x < 3600 ? `${Math.floor(x / 60)} min${x % 60 ? ` ${x % 60} s` : ''}` : `${Math.floor(x / 3600)} h ${Math.floor(x % 3600 / 60)} min`; };
const bytes = (b) => b < 1e6 ? `${Math.max(1, Math.round(b / 1e3))} kB` : b < 1e9 ? `${(b / 1e6).toFixed(b < 1e7 ? 1 : 0)} MB` : `${(b / 1e9).toFixed(1)} GB`;
const localInput = (ms) => `${dayKey(ms)}T${hm(ms, true)}`;
const WHY = { motion: 'Movement', manual: 'By you', continuous: 'Always on' };

let line = null, heard = 0, asking = false, opened = -1;
const asks = () => !st.lost && heard === opened && performance.now() - opened > 300;
function pulse() { drawMark(); tick?.(); }
function take(n) {
  const old = st;
  st = n; st.got = heard = performance.now();
  if (lib && (n.rev !== lib.rev || n.run !== lib.run)) loadLib().then(() => (route.arrived || route.refresh)?.()).catch(() => {});
  if (old && n.ev !== old.ev) route.events?.();
  pulse();
}
async function poll() {
  if (asking || document.hidden || !st) return;
  asking = true; const t = performance.now();
  try { take(await cmd('status')); }
  catch (x) { if (!(x instanceof Refused) && st && heard <= t) { st.lost = x.message; pulse(); } }
  asking = false;
}
function hangUp() { line?.close(); line = null; }
function listen() {
  if (line || document.hidden || !st) return;
  const l = line = new EventSource('/api/stream');
  l.onmessage = (e) => take(JSON.parse(e.data));
  l.addEventListener('down', (e) => { heard = performance.now(); if (st) { st.lost = e.data; pulse(); } });
  l.addEventListener('out', () => { hangUp(); st = null; login(); });
  l.onerror = () => { if (l.readyState === 2 && line === l) line = null; };
}
function countOn() {
  const t = performance.now(), d = (t - st.got) / 1000, x = st.detect;
  st.got = t;
  if (st.lost) return;
  st.up += d; if (st.now_ms != null) st.now_ms += d * 1000;
  if (st.recording) st.recording.secs += d;
  if (x.paused) x.off_for += d;
  for (const k of ['armed_in', 'test_left', 'back_in']) x[k] = Math.max(0, x[k] - d);
}
setInterval(() => {
  if (!st || document.hidden) return;
  countOn();
  const quiet = performance.now() - heard;
  if (quiet > 9000) hangUp();
  if (quiet > (st.lost ? 1500 : 9000)) poll();
  listen(); pulse();
}, 1000);
document.addEventListener('visibilitychange', () => { if (document.hidden) hangUp(); else if (st) { heard = opened = performance.now(); setTimeout(() => { if (st) pulse(); }, 320); sendTime(); poll(); listen(); } });

const unpack = ([id, trigger, secs, size, w, h, f]) => ({ id, kind: id.endsWith('p') ? 'photo' : 'video', trigger, up: id.slice(7, -1) / 1000, session: +id.slice(0, 6), secs, size, w, h, fav: !!(f & 1), trashed: !!(f & 2), cut: !!(f & 4), thumb: !!(f & 8) });
let loading = null;
const loadLib = () => loading ??= pull().finally(() => { loading = null; });
async function pull() {
  const r = await cmd('sync', lib ? { run: lib.run, since: lib.rev } : { limit: 300 });
  if (r.reset || !lib) lib = { map: new Map(), gone: new Set(), n: 0 };
  const l = lib;
  for (const x of r.items) l.map.set(x[0], unpack(x));
  for (const id of r.gone || []) { l.map.delete(id); l.gone.add(id); }
  Object.assign(l, { rev: r.rev, run: r.run, sessions: r.sessions });
  arrange(l);
  if (r.more) rest(l, r.items.at(-1)[0]).catch(() => { if (lib === l) lib = null; });
}
async function rest(l, before) {
  l.partial = true;
  for (let more = true; more;) {
    const r = await cmd('sync', { before, limit: 1500 }).catch((x) => { if (x instanceof Refused) throw x; });
    if (lib !== l) return;
    if (!r) { await new Promise((ok) => setTimeout(ok, 2000)); continue; }
    for (const x of r.items) if (!l.map.has(x[0]) && !l.gone.has(x[0])) l.map.set(x[0], unpack(x));
    more = r.more; before = r.items.at(-1)?.[0];
  }
  l.partial = false; arrange(l); route.refresh?.();
}
function arrange(l) {
  const start = new Map(l.sessions.map((x) => [x.seq, x.offset]));
  l.items = [...l.map.values()].sort((a, b) => a.id < b.id ? 1 : -1);
  for (const i of l.items) { const o = start.get(i.session); i.at = o == null ? null : o + i.up * 1000; i.day = i.at == null ? null : dayKey(i.at); }
  l.n = (l.n || 0) + 1;
}
async function sendTime() {
  if (!st || ['manual', 'ntp'].includes(st.time_source)) return;
  if (st.now_ms == null || Math.abs(st.now_ms - Date.now()) > 3000) {
    try { await api('/api/time', { unix_ms: Date.now(), source: 'phone' }); } catch {}
  }
}

const cameraFault = () => st.camera.fault !== st.disk.fault && st.camera.fault;
function guard() {
  const d = st.detect;
  if (st.lost) return ['bad', 'alert', 'No contact', st.lost];
  if (!st.camera.ok) return cameraFault() ? ['bad', 'alert', 'The camera is not working', 'Nothing is recorded. It tries again by itself.'] : ['wait', 'wait', 'The camera is starting', 'This takes a few seconds.'];
  if (st.disk.full) return ['bad', 'alert', 'Storage is full', 'Nothing is recorded. Delete something first.'];
  if (st.disk.fault) return ['bad', 'alert', 'The card is not working', 'Nothing is recorded. It tries again by itself.'];
  if (d.paused) return ['bad', 'unguard', 'Guard off', `Movement is NOT recorded. Off ${st.now_ms ? 'since ' + hm(st.now_ms - d.off_for * 1000) : 'for ' + len(d.off_for)}${d.back_in > 0 ? `, on again ${st.now_ms ? 'at ' + hm(st.now_ms + d.back_in * 1000) : 'in ' + len(d.back_in)}` : ''}.`];
  if (d.test_left > 0) return ['wait', 'wait', 'Trying the sensitivity', `Movement is not recorded. This ends in ${len(d.test_left)}.`];
  if (d.armed_in > 0) return ['wait', 'wait', `Guard starts in ${Math.ceil(d.armed_in)} s`, 'Movement is not recorded yet.'];
  return ['ok', 'guard', 'Guard on', d.moving ? 'Movement right now. It is recorded.' : 'Movement is recorded.'];
}
let bar4 = null, own = false;
function drawLine(on, moves) {
  const { line, sweep } = bar4, over = line.firstChild;
  if (!moves) { sweep.set(1); line.dataset.is = over.dataset.is = on; }
  else if (sweep.busy && line.dataset.is === on) sweep.go(0);
  else if (sweep.busy && over.dataset.is === on) sweep.go(1);
  else { sweep.set(1); over.dataset.is = on; sweep.go(1, 0); }
}
function drawMark() {
  if (!bar4 || !st) return;
  const wait = asks(), [how, ic, what] = guard(), on = wait ? '' : how === 'ok' ? 'on' : 'off', label = `Main. ${wait ? 'Asking the camera' : what}`;
  if (bar4.dataset.guard !== on) { bar4.dataset.guard = on; drawLine(on, own && /guard/.test(ic)); }
  if (bar4.getAttribute('aria-label') !== label) bar4.setAttribute('aria-label', label);
}

const TABS = [['live', 'Live'], ['library', 'Library'], ['monitor', 'Monitor'], ['settings', 'Settings']];
function tabs() {
  const over = h('i'), line = h('span', { class: 'line', 'aria-hidden': 'true' }, over), m = mark();
  const nav = h('nav', { class: 'tabs', 'aria-label': 'Main' }, line, m, TABS.map(([id, name]) => h('a', { href: '#' + id }, icon(id), name)));
  return Object.assign(nav, { mark: m, line, sweep: travel(() => [{ el: over, fade: same, look: (a) => ({ transform: `scaleX(${a})` }) }], '--move-open', '--move-open', (a) => { a ? line.dataset.is = over.dataset.is : over.dataset.is = line.dataset.is; }) });
}
function shell(tab, ...kids) {
  const main = h('main', { class: 'page ' + tab }, kids), old = $app.querySelector(':scope > main');
  if (old && bar4?.isConnected) old.replaceWith(main);
  else $app.replaceChildren(main, bar4 = tabs());
  aim(bar4.mark, TABS.findIndex(([id]) => id === tab)); for (const a of bar4.querySelectorAll('a')) a.hash === '#' + tab ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current');
  drawMark();
}
history.scrollRestoration = 'manual';
let here = null, under = null, libraryAt = 0;
let stay = null;
async function route() {
  if (st && stay && location.hash.startsWith('#item/') && stay(location.hash.slice(6))) return;
  if (here === 'library') libraryAt = scrollY;
  leave?.(); leave = tick = stay = null; route.refresh = route.events = route.arrived = null;
  if (!st) {
    try { st = await cmd('status'); st.got = heard = performance.now(); } catch (x) { if (!(x instanceof Refused)) lost(x.message); return; }
    await sendTime();
    try { st = await cmd('status'); st.got = heard = performance.now(); } catch {}
    if (!st) return;
    listen();
  }
  const [name, arg] = location.hash.slice(1).split('/');
  const way = here === name && (name === 'library' || !matchMedia('(min-width: 60rem)').matches) ? Math.sign(!!arg - !!under) : 0;
  here = name; under = arg;
  ({ live, library, item, settings, monitor, system: monitor }[name] || live)(arg);
  scrollTo(0, name === 'library' ? libraryAt : 0);
  if (way) queueMicrotask(() => slip(document.querySelectorAll('.lib > *, .pref-list > :not(.strip), .pref-page > :not(.pref-body), .pref-page > .pref-body > :not(.strip)'), way));
}
addEventListener('hashchange', () => { document.querySelectorAll('dialog').forEach((d) => d.shut(true)); menuOff?.(); if (!$toast.matches('.offers')) hush(true); route(); });
function lost(msg) {
  $app.replaceChildren(h('main', { class: 'login' }, h('h1', {}, 'No contact'), h('p', { class: 'muted' }, msg), btn('Try again', route, 'primary')));
}
function login() {
  hangUp(); leave?.(); leave = tick = bar4 = stay = null; forget(); saver?.stop(); prefs.wifi = null; prefs.edits = {};
  const err = h('p', { class: 'bad', role: 'alert' });
  const user = h('input', { id: 'u', name: 'username', autocomplete: 'username', autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false', required: true });
  const pass = h('input', { id: 'p', name: 'password', type: 'password', autocomplete: 'current-password', required: true });
  const go = h('button', { class: 'primary' }, 'Log in');
  $app.replaceChildren(h('main', { class: 'login' }, h('h1', {}, 'Picam'),
    h('form', { onsubmit: async (e) => {
      e.preventDefault(); go.disabled = true; err.textContent = '';
      try { await api('/api/login', { user: user.value, password: pass.value }); await route(); }
      catch (x) { err.textContent = x.message; pass.select(); }
      go.disabled = false;
    } }, h('div', { class: 'field' }, h('label', { for: 'u' }, 'Name'), user), h('div', { class: 'field' }, h('label', { for: 'p' }, 'Password'), pass), go, err)));
}

function glow() {
  const W = 16, H = 12, c = h('canvas', { class: 'glow', width: W * 3, height: H * 3, 'aria-hidden': 'true' }), g = c.getContext('2d');
  const one = h('canvas', { width: W, height: H }), small = one.getContext('2d'), known = new WeakSet();
  let of = null, last = 0, off = false, turn = 0, easing = 0;
  const ready = () => of.tagName === 'VIDEO' ? of.readyState > 1 : of.tagName === 'IMG' ? of.complete && of.naturalWidth > 0 : of.width > 0;
  const say = (n, v) => c.style.setProperty(n, v.toFixed(2));
  const measure = () => {
    const px = g.getImageData(W, 0, W, H * 3).data; let top = 0, low = 1;
    for (let y = 0; y < H * 3; y++) {
      const far = y < H ? H - 1 - y : y - H * 2, near = far < 0 || (y < H && far > 4) ? 0 : 1 - far / H * 0.8;
      if (near) for (let x = 0; x < W; x++) { const k = (y * W + x) * 4, v = (px[k] * 0.3 + px[k + 1] * 0.59 + px[k + 2] * 0.11) / 255; top = Math.max(top, v * near); low = Math.min(low, 1 - (1 - v) * near); }
    }
    const gain = Math.min(1.8, Math.max(1, 0.32 / Math.max(0.01, top)));
    say('--gain', gain); say('--dark', Math.min(0.95, 0.25 / Math.max(0.01, top * gain - 0.07))); say('--light', Math.min(0.6, 0.34 / Math.max(0.01, 0.975 - low)));
  };
  const paint = (mix = 0.3, least = 200) => {
    if (off || c.resting || !of?.isConnected || document.hidden || !ready()) return;
    const now = performance.now(); if (now - last < least) return;
    try { small.drawImage(of, 0, 0, W, H); if (!turn) small.getImageData(0, 0, 1, 1); } catch { off = true; return; }
    g.globalAlpha = last ? mix : 1; last = now;
    for (let x = 0; x < 3; x++) for (let y = 0; y < 3; y++) { g.setTransform(x === 1 ? 1 : -1, 0, 0, y === 1 ? 1 : -1, W * (x === 1 ? x : x + 1), H * (y === 1 ? y : y + 1)); g.drawImage(one, 0, 0); }
    if (turn++ % 5 === 0) measure();
    c.classList.add('lit');
  };
  const ease = () => { clearInterval(easing); let n = 0; easing = setInterval(() => { if (n === 6) turn = 0; paint(0.45, 0); if (++n > 6) clearInterval(easing); }, 60); };
  c.from = (el) => {
    if (el === of) return;
    of = el; if (!el) { c.classList.remove('lit'); last = turn = 0; return; }
    if (!known.has(el)) {
      known.add(el); const mine = () => { if (of === el) paint(); };
      if (el.requestVideoFrameCallback) { const go = () => { mine(); el.requestVideoFrameCallback(go); }; el.requestVideoFrameCallback(go); }
      for (const e of ['load', 'loadeddata', 'timeupdate', 'seeked']) el.addEventListener(e, mine);
      el.addEventListener('load', () => { if (of === el) ease(); });
    }
    turn = 0; ease();
  };
  c.rest = (on) => { c.resting = on; if (!on) ease(); };
  return c;
}
document.addEventListener('touchstart', () => {}, { passive: true });
