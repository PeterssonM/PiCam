function power() {
  const x = st.health;
  if (x.throttled == null) return ['', 'not known'];
  if (x.throttled & 1) return ['bad', 'Too low right now'];
  if (!x.dips) return ['', 'OK'];
  const at = st.now_ms && x.dip_up ? st.now_ms - (st.up - x.dip_up) * 1000 : 0;
  return ['bad', `Was too low${x.dips > 1 ? ` ${x.dips} times` : ''}${at ? `, last ${sayWhen(at)}` : ''}`];
}
const shortDay = (t) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const sayWhen = (t) => { const d = dayName(dayKey(t)); return `${/^(Today|Yesterday)$/.test(d) ? d.toLowerCase() : shortDay(t)} ${hm(t)}`; };
const shortWhen = (t) => { const k = dayKey(t), now = dayKey(nowMs()); return `${k === now ? '' : t > dayStart(now) - 6 * 86400e3 ? new Date(t).toLocaleDateString('en-GB', { weekday: 'short' }) + ' ' : shortDay(t) + ' '}${hm(t)}`; };
const inGB = (b, digits = 1) => `${(b / 1e9).toFixed(digits)} GB`;
const HOT = 70;

let busySince = 0;
function troubles() {
  const x = st.health, t = x.throttled || 0, out = [];
  if (st.lost) return [[true, `No contact with the camera. ${st.lost} The numbers below are old.`]];
  busySince = x.load > 80 ? busySince || performance.now() : 0;
  if (!st.camera.ok) out.push(cameraFault() ? [true, 'The camera is not working, so nothing is recorded. It tries again by itself.'] : [false, 'The camera is starting. This takes a few seconds.']);
  if (st.disk.full) out.push([true, 'The card is full, so nothing is recorded. Delete something in the Library.']);
  if (st.disk.fault) out.push([true, 'Writing to the card fails, so nothing is recorded. It tries again by itself. If this stays, restart the Pi or try another card.']);
  if (t & 1) out.push([true, 'The power supply gives too little. Try a better charger or cable.']);
  else if (x.dips && st.up - (x.dip_up ?? 0) < 86400) out.push([false, `The power supply ${power()[1].replace('Was', 'was')}. If it happens again, try a better charger or cable.`]);
  if (x.temp >= HOT || t & 8) out.push([true, 'The Pi is too warm and slows itself down. Give it shade and more air.']);
  else if (t & 6 && !(t & 1)) out.push([false, 'The Pi runs slower right now to protect itself.']);
  if (x.mem != null && x.mem < 150) out.push([true, 'Little memory is left. If it stays like this, restart the Pi in Settings.']);
  if (busySince && performance.now() - busySince > 60e3) out.push([false, 'The processor has been very busy for more than a minute. Recordings may miss pictures.']);
  return out;
}

const SPANS = [[24, '24 hours'], [168, '7 days'], [720, '30 days']];
const past = {};
const toGB = (mb) => mb * 1048576 / 1e9;
function trends() {
  let hours = SPANS.some(([v]) => v === +localStorage.span) ? +localStorage.span : 24, data = null, spot = null, w = 0;
  const L = 32, R = 6;
  let finger = false;
  const range = seg('Time shown', SPANS, (v) => { if (v === hours) return; hours = localStorage.span = v; spot = null; range.set(v); if (past[v]) for (const c of charts) appear(c.g, 0.4); load(); }), failed = h('div', { class: 'stack', hidden: true });
  range.set(hours);
  const load = async () => {
    const want = hours, kept = past[want];
    if (kept) { data = kept; draw(); }
    if (kept && Date.now() - kept.got < 240e3) return failed.hidden = true;
    for (const c of charts) c.g.classList.toggle('waiting', !kept);
    try { past[want] = { ...(await cmd('history', { hours: want })), got: Date.now(), span: want }; }
    catch (x) {
      if (want !== hours || x instanceof Refused) return;
      if (!kept) { data = null; draw(); }
      failed.replaceChildren(h('p', { class: 'muted' }, `The graphs could not be loaded. ${x.message}`), btn('Try again', load)); failed.hidden = false; return;
    }
    if (want === hours) { data = past[want]; failed.hidden = true; draw(); }
  };
  const block = (name, H, paint, sum, say) => {
    const c = { value: h('p', { class: 'measured now' }), read: h('p', { class: 'reading' }), H, paint, sum, say };
    c.g = s('svg', { class: 'graph', role: 'slider', tabindex: '0', 'aria-label': `${name} over time`, 'aria-valuemin': 0 });
    const at = (e) => { if (data) { const b = c.g.getBoundingClientRect(); point(data.from + (e.clientX - b.left - L) / (w - L - R) * (data.to - data.from)); } };
    c.g.addEventListener('pointerdown', (e) => { finger = e.pointerType !== 'mouse'; at(e); });
    c.g.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') { if (!e.movementX && !e.movementY) return; finger = false; } at(e); });
    c.g.addEventListener('pointerleave', () => { if (!finger) point(null); });
    c.g.addEventListener('keydown', (e) => {
      const n = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageUp: 12, PageDown: -12, Home: -1e9, End: 1e9 }[e.key], r = data?.rows;
      if (e.key === 'Escape') return point(null);
      if (!n || !r?.length) return;
      e.preventDefault(); point(r[Math.min(r.length - 1, Math.max(0, (spot == null ? r.length - 1 : near(spot)) + n))][0]);
    });
    c.box = h('section', { class: 'trend' }, h('div', { class: 'about' }, h('h2', {}, name), c.value), h('div', { class: 'plot' }, c.read, c.g));
    return c;
  };
  const near = (t) => data.rows.reduce((k, x, i) => Math.abs(x[0] - t) < Math.abs(data.rows[k][0] - t) ? i : k, 0);
  const hole = () => Math.max(data.step * 1.5, 900e3);
  const X = (t) => L + (t - data.from) / (data.to - data.from) * (w - L - R);
  const point = (t) => {
    const r = data?.rows || [];
    if (t != null) {
      t = Math.min(data.to, Math.max(data.from, t));
      if (r.length) { const k = near(t), side = r[t < r[k][0] ? k - 1 : k + 1]; if (Math.abs(r[k][0] - t) < data.step || side && Math.abs(side[0] - r[k][0]) <= hole()) t = r[k][0]; }
    }
    spot = t;
    const x = t == null ? null : r.find((v) => v[0] === t);
    for (const c of charts) {
      const text = t == null ? '' : c.say(x, t);
      c.read.replaceChildren(...t == null ? [r.length ? c.sum(r) : data ? NONE : ''] : [h('span', {}, text), `, ${shortWhen(t)}`]);
      c.g.setAttribute('aria-valuemax', Math.max(0, r.length - 1)); c.g.setAttribute('aria-valuenow', r.length ? t == null ? r.length - 1 : near(t) : 0);
      c.g.setAttribute('aria-valuetext', t == null ? c.read.textContent || 'Loading' : `${text}, ${sayWhen(t)}`);
      if (!c.hair) continue;
      c.hair.setAttribute('visibility', t == null ? 'hidden' : 'visible'); c.dot?.setAttribute('visibility', x ? 'visible' : 'hidden');
      if (t != null) { c.hair.setAttribute('x1', X(t)); c.hair.setAttribute('x2', X(t)); }
      if (x && c.dot) { c.dot.setAttribute('cx', X(t)); c.dot.setAttribute('cy', c.y(x)); }
    }
  };
  const times = (g, H) => {
    const d = new Date(data.from), put = (x, t, half) => { if (x - half >= L - 14 && x + half <= w) g.append(s('text', { class: hours === 24 ? 'num' : 'word', x, y: H + 18, 'text-anchor': 'middle' }, t)); };
    if (hours === 24) d.setHours(Math.floor(d.getHours() / 6) * 6 + 6, 0, 0, 0); else d.setHours(24, 0, 0, 0);
    const day = (a, b) => { if (X(b) - X(a) > 26) put((X(a) + X(b)) / 2, new Date(a).toLocaleDateString('en-GB', { weekday: 'short' }), 10); };
    if (hours === 168) day(data.from, +d);
    while (+d < data.to) {
      const t = +d;
      if (hours === 24) d.setHours(d.getHours() + 6); else d.setDate(d.getDate() + (hours === 168 ? 1 : 7));
      g.append(s('line', { class: 'grid', x1: X(t), x2: X(t), y1: 0, y2: H }));
      if (hours === 168) day(t, Math.min(+d, data.to));
      else put(X(t), hours === 24 ? hm(t).slice(0, 2) : shortDay(t), hours === 24 ? 8 : 23);
    }
  };
  const draw = () => {
    if (!w) return;
    for (const c of charts) {
      const all = c.H + 24;
      c.g.classList.remove('waiting'); c.g.setAttribute('viewBox', `0 0 ${w} ${all}`); c.g.setAttribute('height', all); c.g.replaceChildren(); c.hair = c.dot = null;
      if (!data) continue;
      times(c.g, c.H); c.paint(c);
      c.g.append(c.hair = s('line', { class: 'hair', y1: 0, y2: c.H, visibility: 'hidden' }));
      if (c.y) c.g.append(c.dot = s('circle', { class: 'spot', r: 5, visibility: 'hidden' }));
    }
    point(spot != null && data && spot < data.from ? null : spot); fill();
  };
  const label = (g, y, t, cls) => g.append(s('text', { class: cls, x: L - 8, y: y + 4, 'text-anchor': 'end' }, t));
  const curve = (value, scale) => (c) => {
    const { g, H } = c, r = data.rows, { lo, hi, by, limit, name } = scale(r);
    const top = 6, Y = (v) => H - (v - lo) / (hi - lo) * (H - top); c.y = (x) => Y(value(x));
    for (let v = lo; v <= hi + 1e-6; v += by) { g.append(s('line', { class: 'grid', x1: L, x2: w - R, y1: Y(v), y2: Y(v) })); label(g, Y(v), String(v), 'num'); }
    g.append(s('line', { class: 'limit', x1: L, x2: w - R, y1: Y(limit), y2: Y(limit) }));
    let d = '', lone = [];
    r.forEach((x, i) => {
      const first = !i || x[0] - r[i - 1][0] > hole(), last = i === r.length - 1 || r[i + 1][0] - x[0] > hole();
      if (first && last) lone.push(x); else d += `${first ? 'M' : 'L'}${X(x[0]).toFixed(1)} ${c.y(x).toFixed(1)}`;
    });
    g.append(s('path', { class: 'trace', d }), ...lone.map((x) => s('circle', { class: 'lone', cx: X(x[0]), cy: c.y(x), r: 2 })));
    const y = Y(limit) - 6, word = s('text', { class: 'word named', x: L + 4, y }, name), dots = [];
    g.append(word);
    r.forEach((x, i) => { const b = r[i + 1] || x; if (b[0] - x[0] <= hole()) for (let k = 0; k < 1; k += 0.125) dots.push([X(x[0] + (b[0] - x[0]) * k), Math.abs(c.y(x) + (c.y(b) - c.y(x)) * k - y + 4)]); });
    const wide = word.getComputedTextLength(); let best = -1;
    for (let from = L + 4; from + wide <= w - R; from += 8) {
      const room = Math.min(24, ...dots.filter(([at]) => at > from - 4 && at < from + wide + 4).map((v) => v[1]));
      if (room > best) { best = room; word.setAttribute('x', from); }
    }
  };
  const warmth = (r) => ({ lo: Math.min(40, ...r.map((x) => Math.floor(x[1] / 10) * 10)), hi: Math.max(80, ...r.map((x) => Math.ceil(x[1] / 10) * 10)), by: 10, limit: HOT, name: 'Hot' });
  const space = (r) => {
    const all = Math.max(st.disk.total / 1e9, ...r.map((x) => toGB(x[2]))), step = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000].find((x) => all / x <= 4) || 5000;
    return { lo: 0, hi: all, by: step, limit: st.disk.reserve / 1e9, name: 'Full' };
  };
  const offs = (r) => r.flatMap((x, i) => { const next = r[i + 1]?.[0] ?? Math.max(x[0], data.to - st.up * 1000); return next - x[0] > hole() ? [[x[0], next]] : []; });
  const STATES = ['On', 'Slow', 'Low'];
  const LANES = [['On', 12], ['Low', 38], ['Off', 64]];
  const lanes = ({ g }) => {
    const r = data.rows, off = offs(r), bar = (cls, a, b, y, min) => { const x = X(a), wide = Math.max(min, X(b) - x); g.append(s('rect', { class: cls, x: Math.min(x, w - R - wide), y: y - 5, width: wide, height: 10, rx: 2 })); };
    for (const [t, y] of LANES) { g.append(s('line', { class: 'grid', x1: L, x2: w - R, y1: y, y2: y })); label(g, y, t, 'word'); }
    if (!r.length) return;
    let a = r[0][0];
    for (const [from, to] of off) { bar('on', a, from, LANES[0][1], 2); bar('off', from, to, LANES[2][1], 2); a = to; }
    bar('on', a, data.to, LANES[0][1], 2);
    for (const x of r) if (x[3] === 2) bar('low', x[0], x[0], LANES[1][1], 4);
  };
  const most = (r, k, sign) => r.reduce((m, x) => (x[k] - m[k]) * sign > 0 ? x : m);
  const NONE = 'No data';
  const charts = [
    block('Temperature', 126, curve((x) => x[1], warmth), (r) => { const x = most(r, 1, 1); return `Max ${x[1].toFixed(1)}, ${shortWhen(x[0])}`; }, (x) => x ? `${x[1].toFixed(1)} °C` : NONE),
    block('Free space', 126, curve((x) => toGB(x[2]), space), (r) => { const x = most(r, 2, -1); return `Min ${toGB(x[2]).toFixed(1)}, ${shortWhen(x[0])}`; }, (x) => x ? `${toGB(x[2]).toFixed(1)} GB` : NONE),
    block('Power', 76, lanes, (r) => { const low = r.filter((x, i) => x[3] === 2 && r[i - 1]?.[3] !== 2); return `Low ${low.length}×${low.length ? `, ${shortWhen(low.at(-1)[0])}` : ''}`; },
      (x, t) => x ? STATES[x[3]] : offs(data.rows).some(([a, b]) => t > a && t < b) ? 'Off' : t > data.rows.at(-1)?.[0] ? 'On' : NONE),
  ];
  const ro = new ResizeObserver(([e]) => { const n = Math.round(e.contentRect.width); if (n && n !== w) { w = n; draw(); } });
  ro.observe(charts[0].g.parentNode);
  const PAGE = 20, body = h('tbody', {}), end = h('p', { class: 'muted' });
  let drawn = 0, rows = [];
  const next = () => {
    const part = rows.slice(drawn, drawn + PAGE); drawn += part.length;
    body.append(...part.map((x) => h('tr', {}, h('td', {}, shortWhen(x[0])), h('td', { class: 'measured' }, x[1].toFixed(1)), h('td', { class: 'measured' }, toGB(x[2]).toFixed(1)), h('td', { class: x[3] === 2 ? 'bad' : null }, STATES[x[3]]))));
    end.textContent = rows.length ? drawn < rows.length ? '…' : '' : NONE;
  };
  const table = h('div', { class: 'readings', tabindex: '0', role: 'region', 'aria-label': 'Table' }, h('table', {}, h('thead', {}, h('tr', {}, ['Time', '°C', 'GB', 'Power'].map((x) => h('th', { scope: 'col' }, x)))), body), end);
  const more20 = new IntersectionObserver((es) => { if (es.at(-1).isIntersecting && drawn < rows.length) { next(); more20.unobserve(end); more20.observe(end); } }, { root: table, rootMargin: '0px 0px 200px' });
  let shownFor = null;
  const fill = () => {
    if (!part.firstChild.open() || shownFor === data) return;
    const keep = shownFor && data && shownFor.span === data.span ? drawn : 0, at = table.scrollTop;
    shownFor = data; rows = (data?.rows || []).slice().reverse(); drawn = 0; body.replaceChildren();
    do next(); while (drawn < keep && drawn < rows.length);
    table.scrollTop = keep ? at : 0; more20.unobserve(end); more20.observe(end);
  };
  const part = tucked('Table', table, fill);
  const set = (c, text, bad) => { c.value.textContent = text; c.value.classList.toggle('bad', !!bad); };
  return {
    range, failed, part, load, stop: () => { ro.disconnect(); more20.disconnect(); }, charts, redraw: draw,
    numbers() {
      const x = st.health, d = st.disk, p = x.throttled == null ? '?' : x.throttled & 1 ? 'Low' : 'OK';
      set(charts[0], x.temp == null ? '?' : `${x.temp.toFixed(1)} °C`, x.temp >= HOT);
      set(charts[1], inGB(d.free), d.full);
      set(charts[2], p, p === 'Low');
    },
  };
}

function monitor() {
  const well = h('div', { class: 'well', role: 'status' }), rest = h('div', { class: 'curious' }), log = h('div', { class: 'happened' });
  const t = trends(), numbers = h('div', { class: 'panel' }, t.charts.map((c) => c.box));
  shell('monitor', h('h1', { class: 'visually-hidden' }, 'Monitor'), well,
    h('div', { class: 'stack' }, t.range, t.failed, numbers),
    h('div', { class: 'panel' }, tucked('More', rest), t.part),
    h('section', { class: 'stack' }, h('h2', {}, 'What happened'), log));
  const curious = () => {
    const x = st.health, row = (name, v, unit, digits, normal, bad) => h('tr', {}, h('th', { scope: 'row' }, name), h('td', { class: bad ? 'measured bad' : 'measured' }, v == null ? '?' : typeof v === 'string' ? v : `${v.toFixed(digits)} ${unit}`), h('td', { class: 'measured muted' }, normal));
    rest.replaceChildren(h('table', {}, h('thead', {}, h('tr', {}, ['', 'Now', 'Normal'].map((t) => h('th', t ? { scope: 'col' } : {}, t)))), h('tbody', {},
      row('Temperature', x.temp, '°C', 0, '40–68', x.temp >= HOT),
      row('Processor', x.load, '%', 0, '4–30'),
      row('Speed', x.mhz, 'MHz', 0, '600–900'),
      row('Memory', x.mem, 'MB', 0, '> 400', x.mem != null && x.mem < 150),
      row('Core', x.core, 'V', 2, '1.20–1.35'),
      row('Charger', x.throttled == null ? null : x.throttled & 1 ? '< 4.6 V' : '> 4.6 V', '', 0, '5.1 V', x.throttled & 1))));
  };
  let drawn = null, said = null, fetched = Date.now(), size = null;
  tick = () => {
    if (drawn !== st.health) { drawn = st.health; t.numbers(); curious(); }
    numbers.classList.toggle('old', !!st.lost); rest.classList.toggle('old', !!st.lost);
    const bad = troubles(), say = JSON.stringify(bad);
    if (say !== said) {
      said = say;
      well.replaceChildren(...bad.length ? bad.map(([serious, text]) => h('p', { class: serious ? 'note' : 'note mild' }, icon('alert'), h('span', {}, text))) : [h('p', { class: 'fine' }, 'Everything is normal')]);
    }
    if (size !== st.disk.total + st.disk.reserve) { size = st.disk.total + st.disk.reserve; t.redraw(); }
    if (Date.now() - fetched > 300e3) { fetched = Date.now(); t.load(); }
  };

  const PART = 20, end = h('p', { class: 'muted' }), rest20 = h('button', { type: 'button', class: 'plain all', onclick: () => { grow(list.length); end.focus({ preventScroll: true }); } });
  let list = [], n = PART, put = 0, day = null, late = false;
  const box = h('div', { class: 'panel' }); end.tabIndex = -1;
  const grow = (to) => {
    for (; put < Math.min(to, list.length); put++) {
      const x = list[put], d = x.at ? dayName(dayKey(x.at)) : 'Before the clock was set';
      if (d !== day) { day = d; box.append(h('div', { class: 'cell' }, h('h3', {}, d), h('ul', {}))); }
      box.lastChild.lastChild.append(h('li', {}, h('span', { class: 'measured muted' }, x.at ? hm(x.at) : `+${len(x.up)}`), h('span', {}, x.text)));
    }
    n = Math.max(PART, put); rest20.hidden = put >= list.length; rest20.textContent = `Show all ${list.length}`;
    end.textContent = rest20.hidden && list.length > PART ? `${list.length} events` : '';
  };
  const drawLog = () => { late = false; put = 0; day = null; box.replaceChildren(); log.replaceChildren(...(list.length ? [box, rest20, end] : [h('p', { class: 'muted' }, 'Nothing has happened yet.')])); grow(n); };
  const eye = new IntersectionObserver((x) => { if (x.at(-1).isIntersecting && put < list.length) { grow(put + PART); eye.unobserve(end); eye.observe(end); } }, { rootMargin: '900px' });
  const reading = () => put > 0 && box.getBoundingClientRect().top < 0, settle = () => { if (late && !reading()) drawLog(); };
  eye.observe(end); addEventListener('scroll', settle, { passive: true });
  leave = () => { t.stop(); eye.disconnect(); removeEventListener('scroll', settle); };
  const events = async () => {
    try { list = await cmd('events'); late = true; settle(); }
    catch (x) { if (!(x instanceof Refused)) log.replaceChildren(h('div', { class: 'stack' }, h('p', { class: 'muted' }, x.message), btn('Try again', events))); }
  };
  route.events = events; events(); tick(); t.load();
}
