const STREAM_ZERO = Date.UTC(2020, 0, 1), Source = window.ManagedMediaSource || window.MediaSource;
const STILL = 3000;
let byItself = !Source, worked = false;
function player(video, gen) {
  const base = `/live/${gen}/`, zero = st.camera.live_base;
  let stop = false, shown = null, fresh = performance.now(), was = 0;
  const last = [];
  const every = video.requestVideoFrameCallback && ((now, m) => {
    if (stop) return;
    shown = m.mediaTime; fresh = performance.now(); worked = true; last.push([now, shown, m.presentedFrames]); while (now - last[0][0] > 3000) last.shift();
    video.dispatchEvent(new Event('picture')); video.requestVideoFrameCallback(every);
  });
  if (every) video.requestVideoFrameCallback(every);
  const quiet = () => performance.now() - fresh;
  const moved = (loose) => { const at = video.currentTime, went = at !== was; was = at; if (went) { worked = true; if (loose || !every) fresh = performance.now(); } return went; };
  const place = () => shown ?? video.currentTime;
  const rate = () => { const [a, b] = [last[0], last.at(-1)]; if (!a || b[0] - a[0] < 900 || performance.now() - b[0] > 3000) return null; return (b[2] - a[2]) / Math.max(b[0] - a[0], (b[1] - a[1]) * 1000) * 1000; };
  if (byItself) {
    video.src = base + 'live.m3u8';
    video.play().catch(() => {});
    const up = () => {
      const d = video.getStartDate?.(); if (!d || isNaN(d)) return null;
      const t = new Date(d.getTime() + place() * 1000), day = (t.getUTCFullYear() - 2020) * 336 + t.getUTCMonth() * 28 + t.getUTCDate() - 1;
      return day * 86400 + (t - Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate())) / 1000;
    };
    return { stop: () => { stop = true; video.removeAttribute('src'); video.load(); }, up, rate, quiet, moved };
  }
  const fail = () => { if (stop) return; if (!worked && video.canPlayType('application/vnd.apple.mpegurl')) byItself = true; video.dispatchEvent(new Event('error')); };
  const ms = new Source(), url = URL.createObjectURL(ms); video.disableRemotePlayback = true; video.src = url;
  const late = setTimeout(() => { if (video.readyState < 2) fail(); }, 8000);
  ms.addEventListener('sourceopen', async () => {
    try {
      const get = async (n) => { const r = await fetch(base + n); if (!r.ok) throw Error(n); return r.arrayBuffer(); };
      const init = await get('init.mp4'), b = new Uint8Array(init);
      let k = 0; while (k < b.length && !(b[k] === 97 && b[k + 1] === 118 && b[k + 2] === 99 && b[k + 3] === 67)) k++;
      const hex = (n) => b[k + n].toString(16).padStart(2, '0');
      const sb = ms.addSourceBuffer(`video/mp4; codecs="avc1.${hex(5)}${hex(6)}${hex(7)}"`);
      const done = (f) => new Promise((ok, no) => { sb.onupdateend = ok; sb.onerror = no; f(); });
      await done(() => sb.appendBuffer(init));
      let last = -1, piece = 1;
      while (!stop) {
        const list = (await (await fetch(base + 'live.m3u8')).text()).match(/\d+(?=\.m4s)/g)?.map(Number) || [];
        for (const n of last < 0 ? list.slice(-2) : list.filter((x) => x > last)) { const d = await get(n + '.m4s'); if (stop) return; const was = video.buffered.length ? video.buffered.end(video.buffered.length - 1) : null; await done(() => sb.appendBuffer(d)); last = n; if (was != null) piece = Math.min(3, Math.max(1, video.buffered.end(video.buffered.length - 1) - was)); }
        const r = video.buffered;
        if (r.length) {
          const end = r.end(r.length - 1), first = r.start(r.length - 1), behind = end - video.currentTime;
          if (video.currentTime < first || behind > piece + 3) video.currentTime = Math.max(end - piece - 0.2, first);
          video.playbackRate = behind > piece + 1 ? 1.1 : 1;
          if (video.paused) video.play().catch(() => {});
          if (video.currentTime - r.start(0) > 40) await done(() => sb.remove(0, video.currentTime - 15));
        }
        await new Promise((ok) => setTimeout(ok, 300));
      }
    } catch { fail(); }
  }, { once: true });
  return { stop: () => { stop = true; clearTimeout(late); URL.revokeObjectURL(url); video.playbackRate = 1; video.removeAttribute('src'); video.load(); }, up: () => zero + place(), rate, quiet, moved };
}
function factsAt(play) {
  const all = st.camera.facts, at = (play && play.up()) || st.up, f = (play ? all.findLast((x) => x[0] <= at + 0.005) || all[0] : all.at(-1)) || [];
  return { at, moving: !!f[1], night: f[2] || 0, rec: st.disk.fault ? null : f[3] ?? null, why: f[4] };
}
function trouble() {
  const c = st.camera;
  if (st.lost) { const [what, ...next] = st.lost.split('. '); return [what, next.join('. ') || 'This page keeps trying.', true]; }
  if (cameraFault() && !c.ok) return ['The camera is not working', `${c.fault.replace(/[.\s]+$/, '')}. Nothing is recorded. It tries again by itself.`, true];
  if (!c.ok) return ['The camera is starting', 'This takes a few seconds.', true];
  if (st.disk.full) return ['Storage is full', 'Nothing is recorded until you delete something.', false];
  if (st.disk.fault) return ['The card is not working', 'Nothing is recorded. It tries again by itself.', false];
  return null;
}
const WATCH_MAX = 600e3;
let still = null, newest = null;
const playIcon = () => {
  const edge = s('path', { class: 'edge' }), face = s('path', { class: 'face' }), part = (k, from, to) => Math.min(1, Math.max(0, (k - from) / (to - from)));
  return morph({ play: [0], pause: [1] }, 'play', ([k]) => {
    const wide = part(k, 0, 0.5), apart = part(k, 0.35, 1), left = 8 - 0.6 * wide, right = 18.5 - 1.9 * wide, top = 5.5 + 0.5 * wide, tip = 12 - 6 * wide, mid = (left + right) / 2, gap = 2.1 * apart, at = (x) => (top + (tip - top) * (x - left) / (right - left));
    const d = [[left, mid - gap], [mid + gap, right]].map(([x, y]) => { const [p, q] = [at(x), at(y)]; return `M${x} ${p}L${y} ${q}V${24 - q}L${x} ${24 - p}z`; }).join('');
    edge.setAttribute('d', d); face.setAttribute('d', d);
  }, edge, face);
};
const recIcon = () => {
  const ring = s('rect'), dot = s('circle', { cx: 12, cy: 12 });
  return morph({ rec: [5, 14, 7, 2.5], stop: [7, 10, 1, 0] }, 'rec', ([at, size, round, r]) => { for (const [k, v] of Object.entries({ x: at, y: at, width: size, height: size, rx: round })) ring.setAttribute(k, v); dot.setAttribute('r', r); dot.setAttribute('stroke-width', r * 0.7); }, ring, dot);
};
const forget = () => { still = newest = null; };
function stage() {
  let gen = null, play = null, failed = 0, until = 0, asked = 0, seen = false, had = false, was = '', wasTags = null, finger = false, peeking = 0, eye = 0;
  const stuck = () => had && !seen && !!until, show = () => { seen = had = true; light.from(video); draw(); };
  const video = h('video', { autoplay: true, playsinline: true, 'aria-label': 'Live picture',
    ontimeupdate: () => { if (play?.moved(!seen || video.webkitDisplayingFullscreen) && !seen) show(); drawTags(); },
    onerror: () => { if (play) { halt(); failed = Date.now(); update(); if (had) poll(); } },
    onwebkitendfullscreen: () => { if (until) video.play().catch(() => {}); } });
  video.muted = true; video.addEventListener('picture', () => { if (play && !seen) show(); drawTags(); });
  const info = h('dl', { class: 'info measured', hidden: true });
  const written = () => seen && !!play && st.camera.text;
  const drawInfo = () => {
    const c = st.camera, r = play?.rate(), say = (w, tall, fps) => `${w}×${tall}, ${fps} fps`;
    info.hidden = !seen || !!trouble()?.[2]; if (info.hidden) return;
    const x = factsAt(play), rec = x.rec != null && ['Recording', `${{ manual: 'manual', motion: 'movement' }[x.why] || 'always'}, ${len(Math.max(0, x.at - x.rec))}`];
    const rows = [...(written() ? [rec].filter(Boolean) : [['Now', say(video.videoWidth, video.videoHeight, r == null ? '–' : Math.round(r))], ['Target', say(c.w, c.h, c.rate)]]), ['Night', c.night ? 'auto' : 'off']], key = rows.join();
    if (info.dataset.key !== key) { info.dataset.key = key; info.replaceChildren(...rows.map(([a, b]) => h('div', {}, h('dt', {}, a), h('dd', {}, b)))); }
  };
  const light = glow(), back = h('div', { class: 'back' });
  const drawBack = () => {
    const pic = still || newest, kind = still ? 'still' : newest ? 'blurred' : 'made';
    if (back.dataset.kind !== kind || back.firstChild !== pic) { back.dataset.kind = kind; back.replaceChildren(...(pic ? [pic] : [])); }
    if (!seen) light.from(pic);
  };
  const keep = () => {
    if (video.readyState < 2 || !video.videoWidth) return;
    try {
      const w = Math.min(1280, video.videoWidth), c = h('canvas', { width: w, height: Math.round(w * video.videoHeight / video.videoWidth) }), g = c.getContext('2d');
      g.drawImage(video, 0, 0, c.width, c.height);
      if (g.getImageData(c.width >> 1, c.height >> 1, 1, 1).data[3]) still = c;
    } catch {}
  };
  const tease = async () => {
    if (still || newest) return;
    const some = lib ? lib.items : (await cmd('sync', { limit: 24 })).items.map(unpack), i = some.find((x) => x.thumb && !x.trashed);
    if (!i || still || newest) return;
    const pic = h('img', { src: `/thumb/${i.id}.jpg`, alt: '', draggable: 'false' }); await pic.decode();
    if (st && !still) { newest = pic; if (box.isConnected) drawBack(); }
  };
  const unpeek = () => { clearTimeout(peeking); frame.classList.remove('peek'); };
  const peek = () => { unpeek(); frame.classList.add('peek'); peeking = setTimeout(unpeek, 2500); };
  const start = () => { if (!box.isConnected || trouble()?.[2]) return; until = Date.now() + WATCH_MAX; asked = failed = 0; had = false; eye = setInterval(check, 250); unpeek(); update(); };
  const halt = () => { if (seen) keep(); play?.stop(); play = gen = null; seen = false; drawBack(); };
  const check = () => { if (seen && play.quiet() > STILL) { keep(); seen = false; drawBack(); update(); poll(); } };
  const end = () => {
    clearInterval(eye);
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    if (video.webkitDisplayingFullscreen) video.webkitExitFullscreen();
    halt(); until = 0; unpeek(); draw();
  };
  const full = () => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else if (box.requestFullscreen) box.requestFullscreen().catch(() => {});
    else try { video.webkitEnterFullscreen(); } catch {}
  };
  const text = h('div', { role: 'status' }), cover = h('div', { class: 'cover' }, text), says = h('p', { class: 'visually-hidden', role: 'status' });
  const sign = playIcon(), playB = h('button', { type: 'button', class: 'play', onclick: () => until ? end() : start() }, sign), fullB = h('button', { type: 'button', class: 'full', 'aria-label': 'Full screen', onclick: () => { full(); peek(); } }, s('svg', { class: 'i', viewBox: '0 0 24 24', 'aria-hidden': 'true' }, s('path', { class: 'edge', d: ICONS.full }), s('path', { d: ICONS.full })));
  const knobs = h('div', { class: 'knobs' }, playB, fullB), tags = h('div', { class: 'tags' });
  knobs.addEventListener('pointerdown', () => clearTimeout(peeking));
  for (const k of ['pointerup', 'pointercancel']) knobs.addEventListener(k, () => { if (frame.classList.contains('peek')) peek(); });
  const frame = h('div', { class: 'frame',
    onpointerdown: (e) => { finger = e.pointerType !== 'mouse' || !matchMedia('(hover: hover)').matches; },
    onclick: (e) => { if (until && finger && !e.composedPath().includes(knobs)) frame.classList.contains('peek') ? unpeek() : peek(); } }, light, back, cover, knobs, says);
  const box = h('section', { class: 'stage', 'aria-label': 'Picture', onfullscreenchange: () => fullB.setAttribute('aria-label', document.fullscreenElement ? 'Leave full screen' : 'Full screen') }, frame, tags, info);
  const draw = () => {
    const bad = trouble(), on = !!until, none = !!bad?.[2], late = stuck() && !none, words = late ? ['Waiting for the picture', bad ? `${bad[0]}. ${bad[1]}` : ''] : bad, key = JSON.stringify([words, on, seen]);
    if (key === was) return;
    was = key;
    if (on !== frame.contains(video)) on ? back.after(video) : video.remove();
    frame.classList.toggle('seen', on && seen); frame.classList.toggle('waiting', on && !seen);
    knobs.hidden = none; fullB.hidden = !on || !seen; cover.hidden = !(words && (none || late || !on)); cover.classList.toggle('soft', !none);
    if (playB.dataset.on !== String(on)) { playB.dataset.on = on; sign.to(on ? 'pause' : 'play'); playB.setAttribute('aria-label', on ? 'Pause' : 'Watch live'); }
    text.replaceChildren(...(cover.hidden ? [] : [h('strong', {}, words[0]), words[1] && h('p', {}, words[1])].filter(Boolean))); says.textContent = on && !seen && !none && !late ? 'Starting the picture' : '';
  };
  const update = () => {
    const c = st.camera, none = trouble()?.[2];
    if (c.w && c.h) box.style.setProperty('--shape', c.w / c.h);
    if (until && Date.now() > until) { end(); toast('The picture stopped after 10 minutes.', [['Watch again', start]]); }
    if (none && video.webkitDisplayingFullscreen) video.webkitExitFullscreen();
    if (until && !none) {
      if (stuck() && play?.quiet() > 10e3) halt();
      if (!c.live_ready && Date.now() - asked > 3000) { asked = Date.now(); cmd('live').then(poll).catch(() => {}); }
      if (c.live_ready && c.live !== gen && Date.now() - failed > 2000) { halt(); gen = c.live; play = player(video, gen); }
    }
    drawTags(); draw(); drawInfo();
  };
  const drawTags = () => {
    const x = factsAt(seen && play), at = x.at, bad = trouble(), full = !!until && bad?.[0], own = written(), none = bad?.[2] || stuck() || asks(); if (own) drawInfo();
    const key = none ? '' : JSON.stringify([own, x.rec != null && len(Math.max(0, at - x.rec)), x.moving, x.night, full]);
    if (key === wasTags) return;
    wasTags = key;
    tags.replaceChildren(...(none ? [] : [!own && x.rec != null && h('span', { class: 'tag person' }, 'Recording ', len(Math.max(0, at - x.rec))), !own && x.moving && h('span', { class: 'tag cool' }, 'Movement'), !own && x.night > 0 && h('span', { class: 'tag' }, `Night mode ${x.night}`), full && h('span', { class: 'tag full' }, full)].filter(Boolean)));
  };
  const hide = () => { if (document.hidden && until) end(); };
  document.addEventListener('visibilitychange', hide);
  drawBack(); tease().catch(() => {});
  return { box, update, stop: () => { document.removeEventListener('visibilitychange', hide); end(); } };
}
function guardAction() {
  const d = st.detect, on = () => cmd('arm', { on: true });
  if (d.paused) return ['guard', 'Turn guard on', '', on];
  if (d.test_left > 0) return ['stop', 'Stop the sensitivity test', `or by itself in ${len(d.test_left)}`, () => cmd('test_mode', { on: false })];
  if (d.armed_in > 0) return ['guard', 'Turn guard on now', `or by itself in ${Math.ceil(d.armed_in)} s`, on];
  return ['unguard', 'Turn guard off', '', () => cmd('arm', { on: false })];
}
function live() {
  const pic = stage();
  let busy = null;
  const run = async (b, f) => { busy = b; await act(b && { currentTarget: b }, async () => {
    try { await f(); } catch (x) { if (x instanceof NoContact && st) { st.lost = x.message; pulse(); await poll(); if (!st || st.lost) return; } throw x; }
    await poll();
  }); busy = null; if (guardB.isConnected) tick(); };
  const [body, check] = ICONS.guard.split('z'), cross = ICONS.unguard.split('z')[1], stroke = (cls, d) => s('path', { class: cls, d, pathLength: 1 });
  const words = swap('Turn guard on', 'Turn guard off', ''), other = words.lastChild, small = h('small');
  const guardB = h('button', { type: 'button', class: 'guard', onclick: async () => {
    if (own) return;
    own = true; guardB.setAttribute('aria-busy', 'true');
    await run(null, guardAction()[3]);
    own = false; guardB.removeAttribute('aria-busy');
  } }, s('svg', { class: 'i shield', viewBox: '0 0 24 24', 'aria-hidden': 'true' }, s('path', { d: body + 'z' }), stroke('check', check), stroke('cross', cross), s('path', { class: 'halt', d: ICONS.stop })), h('span', {}, words, small));
  const recI = recIcon(), recW = swap('Record now', 'Stop recording'), recB = h('button', { type: 'button', onclick: () => run(recB, () => cmd('record', { on: !st.detect.manual })) }, recI, recW);
  const photoB = h('button', { type: 'button', class: 'opens', 'aria-haspopup': 'menu', 'aria-expanded': 'false', onclick: () => menu(photoB, [
    { label: 'Quick', note: `${st.camera.w}×${st.camera.h}. The video goes on.`, run: () => run(photoB, async () => { const { id } = await cmd('photo'); toast('Photo saved', [['See it', () => { location.hash = 'item/' + id; }]]); }) },
    { label: 'Sharpest, 8 megapixel', note: 'Video and guard stop for a few seconds.', run: () => run(photoB, async () => { await cmd('full_photo'); toast('Taking the photo. It will be in the library.'); }) },
  ]) }, h('span', { class: 'face' }, icon('photo'), 'Take photo'), h('span', { class: 'more' }, icon('up')));
  shell('live', h('h1', { class: 'visually-hidden' }, 'Live'), pic.box, h('div', { class: 'controls' }, recB, photoB, guardB));
  let was = '', wasRec = null;
  tick = () => {
    pic.update();
    const [ic, name, note] = guardAction(), on = st.detect.manual, cannot = !!st.lost || !st.camera.ok || st.disk.full;
    if (was !== ic + name) {
      const n = ['Turn guard on', 'Turn guard off', name].indexOf(name);
      was = ic + name; guardB.classList.toggle('own', own); guardB.dataset.next = ic; other.textContent = n === 2 ? name : ''; words.to(n);
    }
    if (small.textContent !== (note || '')) small.textContent = note || '';
    if (wasRec !== on) { recB.classList.toggle('own', wasRec != null && busy === recB); recB.classList.toggle('on', on); recI.to(on ? 'stop' : 'rec', wasRec == null || busy !== recB); recW.to(+on); wasRec = on; }
    for (const [b, off] of [[guardB, !!st.lost], [recB, on ? !!st.lost : cannot], [photoB, cannot]]) if (b !== busy) b.disabled = off;
  };
  leave = pic.stop;
  tick();
}
