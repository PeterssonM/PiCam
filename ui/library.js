ICONS.person = 'M12 11.5a3.75 3.75 0 1 0 0-7.5 3.75 3.75 0 0 0 0 7.5zM4.5 20c.6-3.6 3.6-5.5 7.5-5.5s6.9 1.9 7.5 5.5';
ICONS.restore = 'M8.5 5L4.5 9l4 4M4.5 9H14a5 5 0 0 1 0 10H8';
ICONS.close = 'M6.5 6.5l11 11M17.5 6.5l-11 11';
const keyRow = () => h('p', { class: 'key muted' }, h('span', {}, 'Movement'), h('span', {}, 'By you'));
const KIND = { any: () => true, manual: (i) => i.trigger === 'manual', video: (i) => i.kind === 'video', photo: (i) => i.kind === 'photo', fav: (i) => i.fav };
let days = {};
function byDay(kind) {
  if (days.lib !== lib || days.n !== lib.n) days = { lib, n: lib.n };
  if (!days[kind]) {
    const m = days[kind] = new Map();
    for (const i of lib.items) if (i.day && !i.trashed && KIND[kind](i)) m.has(i.day) ? m.get(i.day).push(i) : m.set(i.day, [i]);
  }
  return days[kind];
}
const plus = (key, n) => { const d = new Date(dayStart(key)); d.setDate(d.getDate() + n); return dayKey(d.getTime()); };
const count = (n) => `${n} ${n === 1 ? 'recording' : 'recordings'}`;
function bars(cols, cls) {
  const most = Math.max(1, ...cols.map((c) => c.items.length));
  return h('div', { class: 'bars ' + cls }, cols.map((c) => {
    const n = c.items.length, mine = c.items.filter((i) => i.trigger === 'manual').length, part = (x, k) => { if (!x) return null; const e = h('i', { class: k }); e.style.height = `${Math.max(7, x / most * 100)}%`; return e; };
    return h('button', { type: 'button', class: c.now ? 'now' : '', disabled: c.off || !n, 'aria-pressed': c.on == null ? null : String(c.on), 'aria-label': `${c.name}: ${n ? count(n) : 'nothing'}`, onclick: c.tap },
      h('span', { class: 'measured many' }, n ? String(n) : ''), h('span', { class: 'pole' }, part(n - mine, 'm'), part(mine, 'p')), h('span', { class: 'under' }, c.under));
  }));
}
const HOURS = 3;
const barOf = (i) => Math.floor(new Date(i.at).getHours() / HOURS);
function answer(its, scale) {
  const mv = its.filter((i) => i.trigger === 'motion'), v = mv.filter((i) => i.kind === 'video'), n = v.length || mv.length, on = new Set(mv.map((i) => i.day)).size;
  if (view.kind !== 'any') return its.length ? count(its.length) : 'Nothing recorded';
  if (!n) return its.length ? `No movement, ${count(its.length)}` : 'No movement recorded';
  return `Movement ${n === 1 ? 'once' : n + ' times'}${scale === 'day' ? `, last at ${hm(mv[0].at)}` : ` on ${on} ${on === 1 ? 'day' : 'days'}`}`;
}
const monday = (key) => plus(key, -((new Date(dayStart(key)).getDay() + 6) % 7));
const fmt = (key, o) => new Date(dayStart(key)).toLocaleDateString('en-GB', o);
const SCALES = {
  day: {
    name: 'Day', title: dayName, move: plus, same: (a, b) => a === b,
    draw: (k, per, open, bar) => bars(Array.from({ length: 24 / HOURS }, (_, n) => ({ items: (per.get(k) || []).filter((i) => barOf(i) === n), under: n % 2 ? '' : two(n * HOURS), name: `${two(n * HOURS)}:00 to ${two((n + 1) * HOURS)}:00`, now: k === dayKey(nowMs()) && n === Math.floor(new Date(nowMs()).getHours() / HOURS), on: view.bar === n, tap: () => bar(view.bar === n ? null : n) })), 'hours'),
  },
  week: {
    name: 'Week', move: (k, n) => plus(k, 7 * n), same: (a, b) => monday(a) === monday(b),
    title: (k) => { const a = monday(k), b = plus(a, 6); return `${a.slice(0, 7) === b.slice(0, 7) ? new Date(dayStart(a)).getDate() : fmt(a, { day: 'numeric', month: 'short' })} to ${fmt(b, { day: 'numeric', month: a.slice(0, 7) === b.slice(0, 7) ? 'long' : 'short' })}`; },
    draw: (k, per, open) => bars([0, 1, 2, 3, 4, 5, 6].map((n) => { const d = plus(monday(k), n); return { items: per.get(d) || [], under: [fmt(d, { weekday: 'short' }), h('br'), h('span', { class: 'measured' }, String(+d.slice(8)))], name: fmt(d, { weekday: 'long', day: 'numeric', month: 'long' }), now: d === dayKey(nowMs()), off: d > dayKey(nowMs()), tap: () => open(d) }; }), 'days'),
  },
  month: {
    name: 'Month', title: (k) => fmt(k, { month: 'long', year: 'numeric' }), same: (a, b) => a.slice(0, 7) === b.slice(0, 7),
    move: (k, n) => { const d = new Date(dayStart(k)); d.setDate(1); d.setMonth(d.getMonth() + n); return dayKey(d.getTime()); },
    draw: (k, per, open) => {
      const first = k.slice(0, 8) + '01', cells = []; let most = 1;
      for (let d = monday(first); d.slice(0, 7) <= k.slice(0, 7) || cells.length % 7; d = plus(d, 1)) { cells.push(d); if (d.slice(0, 7) === k.slice(0, 7)) most = Math.max(most, per.get(d)?.length || 0); }
      return h('div', { class: 'month' }, cells.slice(0, 7).map((d) => h('span', { class: 'muted', 'aria-hidden': 'true' }, fmt(d, { weekday: 'short' }))), cells.map((d) => {
        if (d.slice(0, 7) !== k.slice(0, 7)) return h('span');
        const n = per.get(d)?.length || 0;
        const b = h('button', { type: 'button', class: (n ? 'some' : '') + (d === dayKey(nowMs()) ? ' now' : ''), disabled: !n, 'aria-label': `${fmt(d, { day: 'numeric', month: 'long' })}: ${n ? count(n) : 'nothing'}`, onclick: () => open(d) }, h('span', {}, String(+d.slice(8))), h('span', { class: 'measured' }, n ? String(n) : ''));
        if (n) { const i = h('i'); i.style.opacity = String(0.35 + 0.65 * n / most); b.prepend(i); }
        return b;
      }));
    },
  },
};

const PAGE = 42;
const SHOW = { any: 'Everything', video: 'Videos', photo: 'Photos', manual: 'Made by you', fav: 'Favourites' };
const view = { show: SCALES[localStorage.show] ? localStorage.show : 'all', bar: null, kind: SHOW[localStorage.kind] ? localStorage.kind : 'any', day: null, picked: null };
const place = { lib: { y: 0, n: PAGE }, trash: { y: 0, n: PAGE } };
const saveName = (i) => `picam_${i.at ? localInput(i.at).replace('T', '_').replaceAll(':', '-') : i.id}.${i.kind === 'photo' ? 'jpg' : 'mp4'}`;
const fileUrl = (i, save) => `/media/${i.id}.${i.kind === 'photo' ? 'jpg' : 'mp4'}${save ? '?save=' + saveName(i) : ''}`;
const brief = (x) => x < 60 ? `${Math.max(1, Math.round(x))} s` : x < 3600 ? `${Math.round(x / 60)} min` : `${(x / 3600).toFixed(1)} h`;
const rows = new Map();
function tileOf(i) {
  const key = `${i.at}|${i.secs}|${i.fav}|${i.thumb}`, old = rows.get(i.id);
  if (old?.li.move) { old.li.move.cancel(); old.li.move = null; old.li.removeAttribute('style'); }
  if (old?.key === key) return old.li;
  const li = old?.li || h('li', {}, h('a', { class: 'tile', href: `#item/${i.id}`, draggable: 'false', 'data-id': i.id })), a = li.firstChild;
  const time = i.at ? hm(i.at) : `+${brief(i.up)}`, mine = i.trigger === 'manual', photo = i.kind === 'photo';
  a.replaceChildren(...[i.thumb && (a.querySelector('img') || h('img', { src: `/thumb/${i.id}.jpg`, alt: '', loading: 'lazy', decoding: 'async', width: '480', height: '360' })),
    mine && h('span', { class: 'mine' }, icon('person')), i.fav && h('span', { class: 'fav' }, icon('star')),
    h('span', { class: 'cap measured' }, h('span', {}, time), photo ? icon('photo') : h('span', {}, brief(i.secs))), h('span', { class: 'tick' }, icon('check'))].filter(Boolean));
  a.setAttribute('aria-label', `${photo ? 'Photo' : 'Video'}, ${mine ? 'made by you' : WHY[i.trigger].toLowerCase()}, ${time}${photo ? '' : `, ${len(i.secs)}`}${i.fav ? ', favourite' : ''}`);
  rows.set(i.id, { key, li });
  return li;
}
function dress(li) {
  const a = li.firstChild, p = view.picked;
  if (p) { a.setAttribute('role', 'checkbox'); a.setAttribute('aria-checked', String(p.has(a.dataset.id))); } else if (a.hasAttribute('role')) { a.removeAttribute('role'); a.removeAttribute('aria-checked'); }
  return li;
}
const tiles = (its) => h('ul', { class: 'tiles' }, its.map((i) => dress(tileOf(i))));
function glide(box, draw) {
  const all = () => new Map([...box.querySelectorAll('.tiles > li, .dayname, .empty')].map((e) => [e.firstChild.dataset?.id || e.firstChild.textContent, [e, e.getBoundingClientRect()]])), seen = (r) => r.bottom > 0 && r.top < innerHeight;
  const was = all(); draw();
  const now = all(), fresh = new Set(), gone = [], timing = { duration: ms('--move-open'), easing: token('--ease-move') };
  for (const [k, [e, r]] of now) {
    const old = was.get(k)?.[1], x = old && old.left - r.left, y = old && old.top - r.top;
    if (!seen(r) && !(old && seen(old))) continue;
    if (!old || Math.abs(y) > innerHeight || x && y) fresh.add(e); else if ((x || y) && !calm.matches) e.move = e.animate({ transform: [`translate(${x}px, ${y}px)`, 'none'] }, timing);
  }
  for (const e of fresh) appear(e);
  for (const [k, [e, r]] of was) if (!now.has(k) && seen(r) && e.matches('li')) gone.push([e, r]);
  if (!gone.length) return;
  const layer = h('ul', { class: 'tiles leaving', 'aria-hidden': 'true', inert: true }, gone.map(([e, r]) => { Object.assign(e.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px' }); return e; }));
  $app.append(layer);
  Promise.allSettled(gone.map(([e]) => (e.move = e.animate({ opacity: [1, 0], ...(!calm.matches && { transform: ['none', 'scale(0.9)'] }) }, { duration: ms('--fade-out'), easing: token('--ease-out'), fill: 'both' })).finished)).then(() => { for (const e of layer.children) { e.move.cancel(); e.removeAttribute('style'); } layer.remove(); });
}
async function change(e, c, ids, text, back) {
  if (!await act(e, () => cmd(c, { ids }))) return;
  view.picked = null; await loadLib().catch(() => {}); route.refresh?.(true);
  if (text) toast(text, back ? [['Undo', () => change(null, back, ids)]] : []);
}
const dayHead = (name, n, more) => h('div', { class: 'dayname' }, h('h2', {}, name), n > 0 && h('span', { class: 'muted' }, count(n)), more);
const unsure = (seq, its) => dayHead('Time uncertain', 0, btn('Set the time', () => fixTime(seq, its, lib.sessions.find((x) => x.seq === seq))));
function longList(all, at, whole) {
  const box = h('div'), end = h('p', { class: 'muted more' }), group = (i) => i.day || 's' + i.session, per = Map.groupBy ? Map.groupBy(all, group) : all.reduce((m, i) => (m.has(group(i)) ? m.get(group(i)).push(i) : m.set(group(i), [i]), m), new Map());
  let n = 0, last = null, ul = null;
  const grow = (to) => {
    for (; n < Math.min(to, all.length); n++) {
      const i = all[n], k = group(i);
      if (k !== last) { last = k; ul = tiles([]); box.append(h('section', {}, i.day ? dayHead(dayName(i.day), per.get(k).length, whole(per.get(k))) : unsure(i.session, per.get(k)), ul)); }
      ul.append(dress(tileOf(i)));
    }
    at.n = Math.max(PAGE, n);
    end.textContent = n < all.length || lib.partial ? 'Loading more' : all.length > PAGE ? count(all.length) : '';
  };
  grow(at.n);
  const eye = new IntersectionObserver((x) => { if (x.some((e) => e.isIntersecting) && n < all.length) { grow(n + PAGE); eye.unobserve(end); eye.observe(end); } }, { rootMargin: '900px' });
  eye.observe(end);
  return { nodes: [box, end], stop: () => eye.disconnect() };
}
function library(arg) {
  const trash = arg === 'trash', at = place[trash ? 'trash' : 'lib'];
  view.picked = null; libraryAt = at.y;
  let long = null, seen = [], late = false, wholes = [];
  const bar = h('div', { class: 'picks', hidden: true, role: 'group', 'aria-label': 'Selected' }), lift = raise(bar);
  const box = h('div', { class: 'lib' });
  box.addEventListener('click', (e) => {
    const a = view.picked && e.target.closest('.tile'); if (!a) return;
    e.preventDefault(); if (held) { held = false; return; } if (saving()) return;
    const id = a.dataset.id; view.picked.has(id) ? view.picked.delete(id) : view.picked.add(id);
    dress(a.parentNode); if (view.picked.has(id)) mark(a); drawBar();
  });
  let hold = 0, held = false, hx = 0, hy = 0;
  const drop = () => { clearTimeout(hold); hold = 0; };
  box.addEventListener('pointerdown', (e) => {
    const a = e.target.closest('.tile'); drop(); held = false;
    if (!a || !e.isPrimary || e.button || view.picked || saving()) return;
    [hx, hy] = [e.clientX, e.clientY]; const y = scrollY, id = a.dataset.id;
    hold = setTimeout(() => { hold = 0; if (!box.isConnected || !lib.map.has(id) || Math.abs(scrollY - y) > 4) return; held = true; pick([id]); const t = box.querySelector(`.tile[data-id="${id}"]`); if (t) mark(t); }, 450);
  });
  box.addEventListener('pointermove', (e) => { if (hold && Math.hypot(e.clientX - hx, e.clientY - hy) > 10) drop(); });
  for (const k of ['pointerup', 'pointercancel']) box.addEventListener(k, drop);
  box.addEventListener('touchend', (e) => { if (held && e.cancelable) e.preventDefault(); if (held) setTimeout(() => { held = false; }, 400); });
  box.addEventListener('contextmenu', (e) => { if (e.target.closest('.tile') && (held || hold)) e.preventDefault(); });
  box.addEventListener('dragstart', (e) => { if (e.target.closest('.tile')) e.preventDefault(); });
  const whole = (its) => {
    const all = () => its.every((i) => view.picked?.has(i.id)), b = h('button', { type: 'button', class: 'whole', onclick: () => {
      if (saving()) return;
      const on = !all(); for (const i of its) on ? view.picked.add(i.id) : view.picked.delete(i.id);
      box.querySelectorAll('.tiles > li').forEach(dress); drawBar();
    } });
    const sync = () => { const t = all() ? 'Clear' : 'Select'; if (b.textContent !== t) { b.textContent = t; b.setAttribute('aria-label', `${t} ${dayName(its[0].day)}`); } };
    wholes.push(sync); sync();
    return b;
  };
  const mark = (a) => { a.classList.add('just'); setTimeout(() => a.classList.remove('just'), 300); };
  box.addEventListener('keydown', (e) => { if (view.picked && e.key === ' ' && e.target.matches('.tile')) { e.preventDefault(); e.target.click(); } });
  shell('library', box);
  const drawBar = () => {
    lift(!!view.picked); box.classList.toggle('picking', !!view.picked);
    wholes.forEach((f) => f());
    if (!view.picked) return;
    const ids = [...view.picked], n = ids.length, its = ids.map((id) => lib.map.get(id)).filter(Boolean), all = n === seen.length, fav = n > 0 && ids.every((id) => lib.map.get(id)?.fav);
    const go = (label, ic, f, cls) => h('button', { type: 'button', class: cls, disabled: !n, onclick: f }, icon(ic), label);
    bar.replaceChildren(...[btn(all ? 'None' : 'All', () => pick(all ? [] : seen.map((i) => i.id)), 'plain'), h('p', { role: 'status' }, n ? `${n} selected, ${bytes(its.reduce((a, i) => a + i.size, 0))}` : 'Tap what you want'), btn('Done', () => pick(null), 'plain person'),
      !trash && h('div', { class: 'saves' }, saving() ? saver.box : saveButtons(its, 'picked')),
      !saving() && h('div', { class: 'pair' }, trash
        ? [go('Restore', 'restore', (e) => change(e, 'restore', ids, `${n} restored`, 'trash')), go('Delete for good', 'trash', async () => { if (await ask('Delete for good?', `${count(n)}. This cannot be undone.`, 'Delete for good')) change(null, 'delete', ids); }, 'danger')]
        : [go(fav ? 'Not favourite' : 'Favourite', 'star', async (e) => { if (await act(e, () => cmd('fav', { ids, on: !fav }))) { view.picked = null; await loadLib().catch(() => {}); route.refresh?.(); } }), go('Move to trash', 'trash', (e) => change(e, 'trash', ids, `${n} moved to trash`, 'restore'), '')])].filter(Boolean));
    box.style.setProperty('--picks', bar.offsetHeight + 'px');
  };
  const pick = (ids) => { if (saving()) saver.stop(); hush(); view.picked = ids && new Set(ids); box.querySelectorAll('.tiles > li').forEach(dress); drawBar(); if (!ids) settle(); };
  const top = (way) => { at.n = PAGE; view.picked = null; draw(); scrollTo(0, 0); slip(nodes, way); };
  let bin = 'any';
  const kind = (k) => { if (trash) bin = k; else view.kind = localStorage.kind = k; top(); };
  const none = (title, text, ...more) => h('div', { class: 'panel empty' }, h('h2', {}, title), text && h('p', { class: 'muted' }, text), more);
  const only = () => trash ? bin : view.kind, order = ['all', ...Object.keys(SCALES)], look = (k) => { const way = Math.sign(order.indexOf(k) - order.indexOf(view.show)); view.show = localStorage.show = k; view.bar = null; return way; };
  const tools = h('button', { type: 'button', 'aria-label': 'Show and select', 'aria-haspopup': 'menu', 'aria-expanded': 'false', onclick: () => menu(tools, [
    ...Object.entries(SHOW).map(([k, label]) => ({ label, on: only() === k, run: () => kind(k) })), ...(seen.length || !trash ? [null] : []),
    ...(seen.length ? [{ label: 'Select', icon: 'check', run: () => pick([]) }] : []), ...(trash ? [] : [{ label: 'Trash', icon: 'trash', run: () => { location.hash = 'library/trash'; } }])]) }, icon('filter'));
  const chips = h('div', { class: 'chips' }), scale = trash ? null : seg('View', order.map((k) => [k, SCALES[k]?.name || 'All']), (k) => top(look(k)));
  const head = trash ? [tools, h('div', { class: 'libbar' }, h('a', { class: 'btn plain', href: '#library', 'aria-label': 'Back to the library' }, icon('back')), h('h1', {}, 'Trash'), chips)]
    : [h('h1', { class: 'visually-hidden' }, 'Library'), tools, h('div', { class: 'libbar' }, scale), chips];
  const drawHead = () => {
    const cur = only(), on = cur !== 'any', first = chips.dataset.for == null;
    tools.className = 'tools ' + (on ? 'on' : 'plain'); scale?.set(view.show);
    if (chips.dataset.for === cur) return;
    chips.dataset.for = cur; chips.replaceChildren(...(on ? [h('button', { type: 'button', class: 'chip', 'aria-label': `Only ${SHOW[cur].toLowerCase()}. Show everything`, onclick: () => kind('any') }, SHOW[cur], icon('close'))] : []));
    if (on && !first) appear(chips.firstChild, 0, 0.9);
  };
  const note = () => trash && lib.items.some((i) => i.trashed) ? [h('div', { class: 'row spread trashnote' }, h('p', { class: 'muted' }, 'Empties itself when space is needed.'), btn('Empty the trash', async (e) => { const b = e.currentTarget; if (await ask('Empty the trash?', `${count(lib.items.filter((i) => i.trashed).length)} deleted for good. This cannot be undone.`, 'Delete for good') && await act({ currentTarget: b }, () => cmd('empty_trash'))) { await loadLib().catch(() => {}); route.refresh?.(true); } }, 'danger', 'trash'))] : [];
  let nodes = [], panel = null, slides = [];
  const timeline = () => {
    const today = dayKey(nowMs()), sc = SCALES[view.show], per = byDay(view.kind), known = [...per.keys()].sort(), day = view.day || today;
    const open = (d, scale = view.show) => { const way = look(scale), side = way ? 0 : Math.sign(d.localeCompare(day)); view.day = d === today ? null : d; top(way); if (side) slip([...slides, ...nodes.slice(1)], side); };
    const shown = known.filter((k) => sc.same(k, day)).reverse().flatMap((k) => per.get(k)), list = view.show === 'day' && view.bar != null ? shown.filter((i) => barOf(i) === view.bar) : shown;
    const lone = lib.items.filter((i) => !i.day && !i.trashed && KIND[view.kind](i));
    const go = (n) => { const to = sc.move(day, n), d = known.filter((k) => sc.same(k, to)).at(-1) || to; open(d > today ? today : d); };
    const word = sc.name.toLowerCase(), end = day >= today || sc.same(day, today);
    const key = [view.show, view.kind, day, today, new Date(nowMs()).getHours(), lib.n].join(), field = () => h('div', { class: 'cell field-of-time' }, h('div', {}, sc.draw(day, per, (d) => open(d, 'day'), (n) => { view.bar = n; view.picked = null; draw(true); }), view.show !== 'month' && shown.some((i) => i.trigger === 'manual') && shown.some((i) => i.trigger !== 'manual') && keyRow()));
    const make = () => {
      const part = field(), bars2 = part.firstChild;
      follow(part, { start: () => {}, move: (dx) => { bars2.style.transform = `translateX(${dx}px)`; }, end: (dx) => { const n = dx < 0 ? 1 : -1; if (Math.abs(dx) > 60 && !(n > 0 && end)) return go(n); bars2.animate({ transform: [`translateX(${dx}px)`, 'none'] }, { duration: ms('--move-close'), easing: token('--ease-move') }); bars2.style.transform = ''; } });
      const box = h('section', { class: 'panel' }, h('div', { class: 'dayhead' }, h('button', { type: 'button', class: 'plain', 'aria-label': `The ${word} before`, onclick: () => go(-1) }, icon('back')), h('div', {}, h('h2', {}, sc.title(day)), h('p', { class: shown.some((i) => i.trigger === 'motion') ? 'cool' : 'muted', role: 'status' }, answer(shown, view.show))), h('button', { type: 'button', class: 'plain', 'aria-label': `The ${word} after`, disabled: end, onclick: () => go(1) }, icon('next'))), part);
      box.key = key; slides = [box.querySelector('.dayhead > div'), bars2];
      return box;
    };
    if (panel?.key !== key) panel = make(); else if (view.show === 'day') panel.querySelectorAll('.bars button').forEach((b, n) => b.setAttribute('aria-pressed', String(view.bar === n)));
    const parts = [panel];
    if (view.show === 'day') {
      if (view.bar != null) parts.push(dayHead(`${two(view.bar * HOURS)}:00 to ${two((view.bar + 1) * HOURS)}:00`, list.length, btn('Whole day', () => { view.bar = null; draw(true); })));
      if (list.length) parts.push(tiles(list));
    } else if (list.length) { long = longList(list, at, whole); parts.push(...long.nodes); }
    if (!shown.length) { const near = known.filter((d) => d < day).at(-1) || known.at(-1); if (near) parts.push(h('div', { class: 'near-day' }, btn(`Go to ${dayName(near)}`, () => open(near)))); }
    for (const seq of new Set(lone.map((i) => i.session))) { const its = lone.filter((i) => i.session === seq); parts.push(h('section', {}, unsure(seq, its), tiles(its))); }
    seen = [...list, ...lone];
    return parts;
  };
  const everything = () => {
    seen = lib.items.filter((i) => trash ? i.trashed && KIND[bin](i) : !i.trashed && KIND[view.kind](i));
    if (seen.length) { long = longList(seen, at, whole); return long.nodes; }
    if (lib.partial) return [h('p', { class: 'muted more' }, 'Loading more')];
    if (trash && bin !== 'any') return [none(`No ${bin === 'manual' ? 'recordings made by you' : SHOW[bin].toLowerCase()} in the trash`, null, btn('Show everything', () => kind('any')))];
    if (trash) return [none('The trash is empty', 'What you delete waits here first, so you can get it back.')];
    if (view.kind === 'any') return [none('Nothing here yet', 'Recordings show up here when something moves, or when you make one yourself.')];
    return [none({ video: 'No videos yet', photo: 'No photos yet', manual: 'Nothing made by you yet', fav: 'No favourites yet' }[view.kind], view.kind === 'fav' ? 'Open a recording and mark it. Favourites are never deleted by themselves.' : null, btn('Show everything', () => kind('any')))];
  };
  const draw = (moves) => {
    if (!lib) return;
    if (moves === true) return glide(box, draw);
    long?.stop(); long = null; late = false; wholes = [];
    const y = scrollY, body = !trash && view.show !== 'all' ? timeline() : everything();
    if (view.picked) { const ids = new Set(seen.map((i) => i.id)); for (const id of view.picked) if (!ids.has(id)) view.picked.delete(id); }
    drawHead(); nodes = [...note(), ...body].filter(Boolean);
    keepFocus(box, () => {
      if (!bar.isConnected) box.replaceChildren(...head, bar);
      for (const e of [...box.children]) if (e !== bar && !head.includes(e) && !nodes.includes(e)) e.remove();
      for (const e of nodes) if (!e.isConnected) bar.before(e);
    });
    drawBar();
    if (scrollY !== y) scrollTo(0, y);
    if (rows.size > 2 * lib.items.length + 200) rows.clear();
  };
  const settle = () => { if (late && !view.picked && scrollY <= 0) draw(); };
  route.refresh = draw; route.arrived = () => { late = true; settle(); };
  addEventListener('scroll', settle, { passive: true });
  leave = () => { at.y = scrollY; long?.stop(); removeEventListener('scroll', settle); if (saving()) saver.stop(); };
  const fresh = !lib;
  if (lib) draw(); else box.append(h('p', { class: 'visually-hidden', role: 'status' }, 'Loading'), h('div', { class: 'libbar' }), h('ul', { class: 'tiles', 'aria-hidden': 'true' }, Array.from({ length: 15 }, () => h('li', { class: 'wait' }))));
  loadLib().then(() => { if (fresh && route.refresh === draw) { draw(); scrollTo(0, at.y); } }).catch((x) => { if (!lib && route.refresh === draw && !(x instanceof Refused)) box.replaceChildren(none('The library did not load', x.message, btn('Try again', () => library(arg)))); });
}
function fixTime(seq, its, ses) {
  const first = its.at(-1), guess = ses?.after ?? Date.now() - first.up * 1000;
  const inp = h('input', { type: 'datetime-local', step: '1', id: 'fix', value: localInput(guess), required: true });
  const sel = h('select', { id: 'which' }, h('option', { value: '' }, 'The camera was plugged in'), its.map((i) => h('option', { value: i.id }, `The recording at +${len(i.up)}`)));
  const shut = sheet(h('form', { method: 'dialog', onsubmit: async (e) => {
    e.preventDefault();
    if (e.submitter?.value !== 'yes') return shut();
    if (await act(null, () => cmd('fix_session', { session: seq, unix_ms: new Date(inp.value).getTime(), ...(sel.value && { item: sel.value }) }))) { shut(); await loadLib(); view.day = null; route.refresh?.(); }
  } }, h('h2', {}, 'Set the time'), h('p', { class: 'muted' }, `The clock was not set when these were made${ses?.after ? `, some time after ${dayName(dayKey(ses.after))} ${hm(ses.after)}` : ''}. Give the time of one thing you remember, and the others follow.`),
    h('div', { class: 'field' }, h('label', { for: 'which' }, 'What happened'), sel), h('div', { class: 'field' }, h('label', { for: 'fix' }, 'When'), inp),
    h('div', { class: 'row' }, h('button', { value: 'yes', class: 'primary' }, 'Correct the times'), h('button', { value: 'no', formnovalidate: true }, 'Cancel'))));
}
function follow(el, { start, move, end }) {
  let x, y, t0, dx = 0, on = false;
  el.addEventListener('touchstart', (e) => {
    const t = e.touches[0];
    if (on) end(0, 0);
    on = e.touches.length > 1 || visualViewport?.scale > 1.05 || t.clientX < 24 ? false : null;
    x = t.clientX; y = t.clientY; t0 = e.timeStamp; dx = 0;
  }, { passive: true });
  el.addEventListener('touchmove', (e) => {
    if (on === false) return;
    if (e.touches.length > 1) { if (on) end(0, 0); on = false; return; }
    dx = e.touches[0].clientX - x; const dy = e.touches[0].clientY - y;
    if (on === null && Math.hypot(dx, dy) > 10) { on = Math.abs(dx) > 1.5 * Math.abs(dy); if (on) start(); }
    if (on) move(dx);
  }, { passive: true });
  const stop = (e) => { if (on) end(e.type === 'touchend' ? dx : 0, e.timeStamp - t0); on = false; };
  el.addEventListener('touchend', stop); el.addEventListener('touchcancel', stop);
}
function pictures(turned, rested) {
  const end = h('i'), strip = h('div', { class: 'window', tabindex: '-1' }, end), light = glow(), box = h('div', { class: 'screen shot' }, light, strip), made = new Map(), coming = new Map();
  let list = [], n = 0, wide = 0, held = false, moving = false, gliding = false, quiet = 0, last = -1, since = 0, rolled = 0, film = null, shown = null;
  const near = (far) => list.slice(Math.max(0, n - far), n + far + 1), slide = () => made.get(list[n].id), sharp = (i) => made.get(i.id).querySelector('.whole, .wait');
  const place = () => { wide = strip.clientWidth; strip.scrollLeft = n * wide; };
  const halt = () => { strip.style.display = 'none'; strip.clientWidth; strip.style.display = ''; };
  const stock = () => near(3).forEach((i, k) => {
    let e = made.get(i.id); if (!e) { made.set(i.id, e = h('div', { class: 'slide', inert: true })); strip.append(e); }
    e.style.left = `${(Math.max(0, n - 3) + k) * 100}%`;
    if (i.thumb && !e.querySelector('.small')) e.prepend(h('img', { class: 'small', src: `/thumb/${i.id}.jpg`, alt: '', draggable: 'false', decoding: 'async' }));
  });
  const drop = (id) => { coming.get(id).src = ''; coming.delete(id); };
  const unload = () => { if (!shown) return; shown = null; film.pause(); film.removeAttribute('src'); film.load(); film.remove(); };
  const broken = (i) => { if (list[n].id === i.id && !sharp(i)?.matches('.wait')) slide().append(h('div', { class: 'wait' }, h('p', {}, `This ${i.kind} does not open. The file may be damaged, or the camera is out of reach.`))); };
  const fetchPhoto = (i) => {
    if (sharp(i) || coming.has(i.id)) return;
    const pic = h('img', { class: 'whole', src: fileUrl(i), alt: `Photo, ${WHY[i.trigger].toLowerCase()}`, draggable: 'false', decoding: 'async' }); coming.set(i.id, pic);
    pic.decode().catch((x) => { if (!pic.naturalWidth) throw x; }).then(() => { pic.ready = true; fill(); }).catch(() => { if (coming.get(i.id) !== pic) return; coming.delete(i.id); if (!moving) broken(i); });
  };
  const play = (i) => {
    const mine = () => shown === i.id, on = () => { if (mine()) { film.classList.add('on'); light.from(film); fill(); } };
    film ??= h('video', { class: 'whole', controls: true, playsinline: true, autoplay: true, preload: 'metadata', 'aria-label': 'Recording' });
    film.onloadeddata = on; film.onerror = () => { if (mine()) { unload(); broken(i); } };
    shown = i.id; film.classList.remove('on'); film.muted = true; film.src = fileUrl(i); slide().append(film); film.play().catch((x) => { if (x.name === 'NotAllowedError') on(); });
  };
  const fill = () => {
    if (moving || held) return;
    for (const [id, pic] of coming) if (pic.ready) { coming.delete(id); made.get(id)?.append(pic); }
    const i = list[n];
    if (i.kind === 'photo') { fetchPhoto(i); if (!i.thumb) light.from(sharp(i)); } else if (shown !== i.id && !sharp(i)) play(i);
    if (i.kind === 'photo' ? sharp(i) : film?.classList.contains('on')) for (const x of near(1)) if (x.kind === 'photo') fetchPhoto(x);
  };
  const arrive = () => {
    const i = list[n], keep = new Set(near(3).map((x) => x.id)), close = new Set(near(1).map((x) => x.id));
    if (i.kind === 'photo') unload();
    for (const [id, e] of made) { if (!keep.has(id)) { e.remove(); made.delete(id); } else if (!close.has(id)) e.querySelectorAll('.whole, .wait').forEach((x) => x.remove()); e.inert = id !== i.id; }
    if (i.w) { box.style.aspectRatio = `${i.w} / ${i.h}`; box.style.setProperty('--shape', i.w / i.h); }
    stock(); light.rest(false); light.from(shown === i.id ? film : slide().querySelector('.small'));
    fill();
  };
  const turn = (to) => { n = to; const close = near(1).map((i) => i.id); for (const id of coming.keys()) if (!close.includes(id)) drop(id); if (near(2).some((i) => !made.has(i.id))) stock(); turned(list[n]); };
  const start = () => { if (!moving) { moving = true; light.rest(true); } };
  const settle = () => {
    clearTimeout(quiet); if (held || !strip.isConnected) return;
    if (moving) {
      if (gliding && Math.abs(strip.scrollLeft - n * wide) > 1 && performance.now() - since < 1200) return later();
      const at = strip.scrollLeft / wide, to = Math.max(0, Math.min(list.length - 1, Math.round(at)));
      if (!gliding && !strip.matches('.locked') && Math.abs(at - to) * wide > 1 && strip.scrollLeft !== last) { last = strip.scrollLeft; return later(); }
      if (!gliding && to !== n) turn(to);
      strip.classList.remove('free'); place(); moving = gliding = false; arrive();
    } else fill();
    rested(list[n]);
  };
  const later = () => { clearTimeout(quiet); quiet = setTimeout(settle, 120); };
  strip.addEventListener('scroll', () => {
    rolled = performance.now(); if (strip.clientWidth !== wide) return place();
    const at = strip.scrollLeft / wide, to = Math.max(0, Math.min(list.length - 1, Math.round(at)));
    if (!moving && Math.abs(at - n) * wide < 1) return;
    start(); later(); if (!gliding && to !== n) turn(to);
  }, { passive: true });
  strip.addEventListener('scrollend', () => { if (moving) settle(); });
  const lock = () => strip.classList.toggle('locked', visualViewport.scale > 1.05);
  strip.addEventListener('touchstart', (e) => { held = true; gliding = false; strip.classList.remove('free'); if (e.target === film && e.touches[0].clientY > strip.getBoundingClientRect().bottom - 64) strip.classList.add('locked'); }, { passive: true });
  for (const k of ['touchend', 'touchcancel']) strip.addEventListener(k, (e) => { held = e.touches.length > 0; if (!held) { lock(); later(); } }, { passive: true });
  visualViewport.addEventListener('resize', lock);
  const size = new ResizeObserver(place); size.observe(strip);
  return {
    box, busy: () => moving || held,
    show: (all, id) => { clearTimeout(quiet); strip.classList.remove('free'); if (moving || performance.now() - rolled < 300) halt(); moving = gliding = held = false; list = all; n = all.findIndex((i) => i.id === id); for (const k of coming.keys()) if (!near(1).some((i) => i.id === k)) drop(k); end.style.left = `calc(${all.length * 100}% - 1px)`; stock(); place(); arrive(); },
    step: (d) => {
      if (!list[n + d]) return false;
      clearTimeout(quiet); start(); gliding = true; since = performance.now(); turn(n + d);
      if (calm.matches) { place(); settle(); } else { strip.classList.add('free'); strip.scrollTo({ left: n * wide, behavior: 'smooth' }); later(); }
      return true;
    },
    beside: () => [list[n - 1], list[n + 1]],
    stop: () => { clearTimeout(quiet); size.disconnect(); visualViewport.removeEventListener('resize', lock); for (const id of coming.keys()) drop(id); unload(); },
  };
}
const coded = new Map();
function factsOf(i) {
  const c = coded.get(i.id), day = (ms) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }), to = i.at + i.secs * 1000, video = i.kind === 'video', at = (x) => hm(x, true);
  const rows = [
    ['Reason', WHY[i.trigger], i.trigger === 'manual' ? 'person' : 'cool'],
    ['Recorded', i.at ? `${day(i.at)}, ${at(i.at)}${video ? ` to ${dayKey(to) === i.day ? '' : `${day(to)}, `}${at(to)}` : ''}` : `${len(i.up)} after power-on`],
    video && ['Length', len(i.secs)],
    ['Resolution', `${i.w}×${i.h}${video ? c && i.secs ? `, ${+(c.pictures / i.secs).toFixed(1)} fps` : '' : `, ${(i.w * i.h / 1e6).toFixed(1)} megapixels`}`],
    video && i.secs > 0 && ['Bit rate', `${(i.size * 8 / i.secs / 1e6).toFixed(1)} Mbit/s`],
    video && ['Sound', 'None', ''],
    ['Size', bytes(i.size)],
    ['File name', saveName(i).split(/(?<=\d_)/).map((x) => h('span', {}, x))],
    ['Type', video ? `MP4 video, ${c ? [c.coding, c.profile, c.level.toFixed(1)].filter(Boolean).join(' ') : 'H.264'}` : 'JPEG photo'],
    speed() && ['Time to save', `about ${len(Math.max(1, i.size / speed()))}`],
    i.cut && ['Note', 'Ended by a power cut', ''],
  ];
  return h('dl', { class: 'facts' }, rows.filter(Boolean).map(([k, v, cls = 'measured']) => h('div', {}, h('dt', {}, k), h('dd', { class: cls }, v))));
}
async function item(id) {
  let alive = true;
  leave = () => { alive = false; };
  if (!lib) {
    shell('library', h('h1', { class: 'visually-hidden' }, 'Loading'), h('div', { class: 'screen shot' }));
    try { await loadLib(); } catch (x) { if (alive && !(x instanceof Refused)) lost(x.message); return; }
    if (!alive) return;
  }
  const head = h('div', { class: 'libbar' }), near = h('div', { class: 'near' }), doing = h('div', { class: 'doing' }), facts = h('section', { class: 'panel', 'aria-label': 'About this file' });
  let busy = false, late = false, reel = null, gates = [], shut = false;
  const listed = () => { const i = lib.map.get(id); return lib.items.filter((x) => x.id === id || (i.trashed ? x.trashed : !x.trashed && KIND[view.kind](x))); };
  const away = async (e, c, text, back) => {
    const mine = id, list = lib.map.get(id).trashed ? 'library/trash' : 'library';
    busy = true;
    const done = await act(e, () => cmd(c, { ids: [id] }));
    if (done) await loadLib().catch(() => {});
    busy = false; late = true;
    if (!done) return;
    if (alive && id === mine) { const [newer, older] = reel.beside(); if (older || newer) { shut = true; setTimeout(() => { shut = false; gates.forEach((b) => { b.disabled = false; }); }, 600); reel.step(older ? 1 : -1); } else location.hash = list; } else if (alive) draw();
    if (back) toast(text, [['Undo', async () => { if (await act(null, () => cmd(back, { ids: [mine] }))) { await loadLib().catch(() => {}); alive && location.hash === '#item/' + mine ? show(mine) : location.hash.startsWith('#item/') ? location.replace('#item/' + mine) : route.refresh?.(); } }]]);
  };
  const more = async (i) => {
    if (i.kind !== 'video' || coded.has(i.id)) return;
    const r = await fetch('/api/file/' + i.id).then((x) => x.ok ? x.json() : null).catch(() => null);
    if (r) coded.set(i.id, r);
    if (r && alive && id === i.id) facts.replaceChildren(factsOf(i));
  };
  const rested = (i) => { if (location.hash !== '#item/' + i.id) history.replaceState(null, '', '#item/' + i.id); late ? draw() : more(i); };
  const show = (to) => { if (to === id) return; id = to; draw(true); };
  const draw = (now) => {
    if (busy) return;
    if (!now && reel?.busy()) { late = true; return; }
    late = false;
    if (!lib.map.has(id)) { reel?.stop(); reel = null; return shell('library', h('div', { class: 'panel empty' }, h('h1', {}, lib.partial ? 'Loading' : 'This recording is gone'), !lib.partial && h('p', { class: 'muted' }, 'It was deleted, or removed to make space.'), h('a', { class: 'btn', href: '#library' }, 'Back to the library'))); }
    if (!reel) { reel = pictures((i) => { id = i.id; words(); }, rested); shell('library', head, reel.box, near, doing, facts); }
    reel.show(listed(), id); words(); more(lib.map.get(id));
  };
  const words = () => {
    const i = lib.map.get(id), [newer, older] = reel.beside(); if (!i) return;
    head.replaceChildren(h('a', { class: 'btn plain', href: i.trashed ? '#library/trash' : '#library', 'aria-label': i.trashed ? 'Back to the trash' : 'Back to the library' }, icon('back')),
      h('h1', {}, i.at ? [h('span', {}, dayName(dayKey(i.at))), ' ', h('span', { class: 'measured' }, hm(i.at, true))] : 'Time uncertain'));
    keepFocus(near, () => near.replaceChildren(h('button', { type: 'button', class: 'plain', disabled: !newer, onclick: () => reel.step(-1) }, icon('back'), 'Newer'), h('button', { type: 'button', class: 'plain', disabled: !older, onclick: () => reel.step(1) }, 'Older', icon('next'))));
    gates = i.trashed
      ? [btn('Restore', (e) => away(e, 'restore', 'Restored', 'trash'), 'primary wide', 'restore'), btn('Delete for good', async () => { if (await ask('Delete for good?', 'This cannot be undone.', 'Delete for good')) away(null, 'delete'); }, 'danger wide', 'trash')]
      : [btn('Move to trash', (e) => away(e, 'trash', 'Moved to trash', 'restore'), '', 'trash')];
    gates.forEach((b) => { b.disabled = shut; });
    keepFocus(doing, () => doing.replaceChildren(...(i.trashed ? [] : [h('div', { class: 'saves wide' }, saver?.key === id ? saver.box : saveButtons([i], id)),
        h('button', { type: 'button', class: i.fav ? 'on fav' : '', 'aria-pressed': String(i.fav), onclick: async (e) => { if (await act(e, () => cmd('fav', { ids: [i.id], on: !i.fav }))) { await loadLib().catch(() => {}); if (!alive) return; draw(); const star = doing.querySelector('.fav svg'); if (star && id === i.id) appear(star, 0, 0.6); } } }, icon('star'), 'Favourite')]), ...gates));
    facts.replaceChildren(factsOf(i));
  };
  draw(); route.refresh = draw;
  stay = (to) => { const all = listed().map((i) => i.id); if (!alive || !lib?.map.has(to) || Math.abs(all.indexOf(to) - all.indexOf(id)) > 1) return false; show(to); return true; };
  leave = () => { alive = false; reel?.stop(); };
}

const PHONE = /iPhone|iPad/.test(navigator.userAgent);
const PHOTOS = PHONE && (() => { try { return isSecureContext && navigator.canShare({ files: [new File([new Uint8Array(1)], 'a.mp4', { type: 'video/mp4' })] }); } catch { return false; } })();
const PHOTOS_MOST = 500e6;
const speed = () => Number(localStorage.speed) || 0;
let saver = null;
const saving = () => saver?.key === 'picked';
function saveButtons(its, key) {
  const off = !its.length, big = (name, ic, f) => h('button', { type: 'button', class: 'primary', disabled: off, onclick: f }, icon(ic), name), small = (name, f) => h('button', { type: 'button', class: 'plain other', disabled: off, onclick: f }, name);
  const files = (e) => act(e, () => toFiles(its)), photos = () => toPhotos(its, key);
  if (!PHONE) return [big('Download', 'down', files)];
  return PHOTOS ? [big('Save to Photos', 'share', photos), small('Save to Files', files)] : [big('Save to Files', 'down', files), small('Save to Photos', needSecure)];
}
async function needSecure() {
  if (await ask('Photos needs the secure page', 'The iPhone lets only secure pages save to Photos. It takes two minutes to set up, once.', 'Show me how', 'primary')) location.hash = 'settings/secure';
}
async function toFiles(its) {
  const name = `picam_${localInput(nowMs()).replace('T', '_').replaceAll(':', '-')}.zip`;
  const stamp = (i) => { if (!i.at) return 33 << 16; const d = new Date(i.at); return ((d.getFullYear() - 1980) << 25 | (d.getMonth() + 1) << 21 | d.getDate() << 16 | d.getHours() << 11 | d.getMinutes() << 5 | d.getSeconds() >> 1) >>> 0; };
  const href = its.length === 1 ? fileUrl(its[0], true) : '/api/zip/' + (await api('/api/zip', { name, files: its.map((i) => ({ id: i.id, name: saveName(i), stamp: stamp(i) })) })).id;
  const a = h('a', { href, download: its.length === 1 ? saveName(its[0]) : name }); document.body.append(a); a.click(); a.remove();
  makeRoom();
}
let roomFor = null;
function makeRoom() {
  if (!PHONE || !(navigator.brave || /Brave\/|FxiOS\//.test(navigator.userAgent))) return;
  const root = document.documentElement.classList; root.add('banner'); clearTimeout(roomFor);
  const began = Date.now(); let seen = false;
  const look = async () => {
    const r = await api('/api/saving').catch(() => null);
    if (r?.n) seen = true;
    if (!r?.n && (seen || Date.now() - began > 1500)) root.remove('banner'); else roomFor = setTimeout(look, 400);
  };
  roomFor = setTimeout(look, 400);
}
async function toPhotos(its, key) {
  const all = its.reduce((a, i) => a + i.size, 0), many = its.length > 1;
  if (many && all > PHOTOS_MOST) return toast(`Photos can take ${bytes(PHOTOS_MOST)} at a time. Choose fewer, or save to Files.`);
  if (saver?.loads) return toast('Another one is still loading.', [['Stop it', saver.close]]);
  saver?.stop();
  const ctl = new AbortController(), text = h('p', { class: 'measured', role: 'status' }, 'Starting'), bar = h('div', { class: 'run', role: 'progressbar', 'aria-label': 'Loading', 'aria-valuenow': '0' }, h('i')), foot = h('div', { class: 'row' });
  const box = h('section', { class: 'panel saver' }, text, foot, bar);
  const files = [], stop = () => { ctl.abort(); files.length = 0; if (saver === me) saver = null; }, close = () => { const here = box.isConnected && saver === me; stop(); box.remove(); if (here) route.refresh?.(); };
  const me = saver = { key, box, stop, close, loads: true }, awake = navigator.wakeLock?.request('screen').catch(() => null);
  foot.append(btn('Cancel', close));
  route.refresh?.(); appear(box);
  try {
    const t = performance.now(); let n = 0, shown = 0;
    for (const i of its) {
      const r = await fetch(fileUrl(i), { signal: ctl.signal }); if (!r.ok) throw Error(many ? 'One of the files did not load.' : 'The file did not load.');
      const parts = [];
      for (const rd = r.body.getReader(); ;) {
        const { done, value } = await rd.read(); if (done) break;
        parts.push(value); n += value.length;
        const s = (performance.now() - t) / 1000;
        if (s - shown > 0.3) { shown = s; bar.firstChild.style.transform = `scaleX(${n / all})`; bar.setAttribute('aria-valuenow', Math.round(n / all * 100)); text.textContent = `${bytes(n)} of ${bytes(all)}, ${(n * 8 / 1e6 / s).toFixed(0)} Mbit/s, ${len(Math.max(1, (all - n) / (n / s)))} left`; }
      }
      files.push(new File(parts, saveName(i), { type: i.kind === 'photo' ? 'image/jpeg' : 'video/mp4' }));
    }
    const took = (performance.now() - t) / 1000;
    if (n > 3e5) localStorage.speed = Math.round(n / Math.max(0.05, took));
    const kind = its.every((i) => i.kind === 'photo') ? 'Image' : its.every((i) => i.kind !== 'photo') ? 'Video' : 'Item';
    bar.remove(); text.textContent = `Ready. Choose "Save ${many ? `${its.length} ${kind}s` : kind}" in the next menu.`;
    const share = async () => { try { await navigator.share({ files }); close(); } catch (x) { if (x.name !== 'AbortError' && x.name !== 'NotAllowedError') toast('The share menu did not open: ' + x.message); } };
    foot.prepend(btn('Open the menu', share, 'primary', 'share'));
    if (!box.isConnected) toast('Ready for Photos', [['Open the menu', () => saver === me && share()]]); else if (navigator.userActivation?.isActive) share();
  } catch (x) {
    if (x.name === 'AbortError') return;
    text.textContent = 'It did not work: ' + x.message; bar.remove();
    if (!box.isConnected) { toast('Saving to Photos did not work.'); close(); }
  } finally { me.loads = false; awake?.then((w) => w?.release()); }
}
