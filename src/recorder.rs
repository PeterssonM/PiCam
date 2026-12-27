use crate::engine::{Act, Engine, Trigger};
use crate::h264::Splitter;
use crate::health::{self, Meter};
use crate::library::{forget_clip, mark, new_id, save_item, Item, Library};
use crate::mp4::{self, ClipWriter, Track, TICKS};
use crate::order::Order;
use crate::settings::{Settings, PRESETS};
use crate::util::*;
use serde_json::{json, Value};
use std::collections::{HashMap, VecDeque};
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicI64, AtomicU64, AtomicUsize, Ordering::SeqCst};
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::time::Duration;

const LIVE_KEEP: usize = 8;
const QUEUE_LIMIT: usize = 48 << 20;
const RING: f64 = 13.0;
const SETTLE: f64 = 4.0;
const RETRY: f64 = 3.0;
const PHOTOS_WAITING: usize = 3;
const DELETE_AT_ONCE: usize = 20;
const SAVING_SECS: f64 = 120.0;
const SAVING_MOST: usize = 5000;
const NO_TIME: i64 = i64::MIN;
const STUCK: f64 = 600.0;
const RESTART_AGAIN: f64 = 86_400.0;

struct Shot {
    n: u64,
    t: f64,
    key: bool,
    nal: Vec<u8>,
}
enum Msg {
    Begin(Item, Track),
    Frame(Arc<Shot>, u64),
    End,
    Quit,
}
enum Job {
    Thumb(String),
    Photo { item: Item, stream: Vec<u8> },
}
#[derive(Default)]
struct Live {
    gen: u32,
    seq: u32,
    base: f64,
    part: Vec<Arc<Shot>>,
    list: VecDeque<(u32, f64, f64)>,
    until: f64,
    on: bool,
}
type Fact = (bool, u8, Option<(f64, &'static str)>);
struct Core {
    engine: Engine,
    ring: VecDeque<Arc<Shot>>,
    split: Splitter,
    track: Option<Track>,
    last_t: f64,
    seen: f64,
    gaps: VecDeque<f64>,
    started: f64,
    ignore_until: f64,
    ignored: Option<bool>,
    n: u64,
    heard: VecDeque<(u64, bool)>,
    night: u8,
    facts: VecDeque<(f64, Fact)>,
    clip: Option<(String, f64, &'static str)>,
    text: bool,
    clip_end: f64,
    hold: f64,
    live: Live,
    fps: f64,
}
struct App {
    core: Mutex<Core>,
    lib: Mutex<Library>,
    seq: u32,
    offset: AtomicI64,
    settings: Mutex<Settings>,
    changing: Mutex<()>,
    good: Mutex<Option<Settings>>,
    child: Mutex<Option<Child>>,
    restart: AtomicBool,
    full_photo: AtomicBool,
    quit: AtomicBool,
    full: AtomicBool,
    fault: Mutex<Option<String>>,
    card: Mutex<Option<String>>,
    broken: Mutex<Option<(String, f64)>>,
    saving: Mutex<HashMap<String, f64>>,
    clips: Sender<Msg>,
    jobs: Sender<Job>,
    photos: AtomicUsize,
    queued: AtomicUsize,
    rev: AtomicU64,
    health: Mutex<Value>,
    viewers: AtomicUsize,
    dir: PathBuf,
    run: PathBuf,
}
fn pace(gaps: &mut VecDeque<f64>, gap: f64, quickest: f64) -> f64 {
    gaps.push_back(gap);
    if gaps.len() > 5 {
        gaps.pop_front();
    }
    let mut v: Vec<f64> = gaps.iter().copied().collect();
    v.sort_by(f64::total_cmp);
    v[v.len() / 2].clamp(quickest, 0.15)
}
fn night(step: f64, was: u8) -> u8 {
    let above = |by: f64| [0.045, 0.065, 0.085].iter().filter(|x| step > **x - by).count() as u8;
    was.clamp(above(0.0), above(0.003))
}
fn smooth(prev: f64, arrival: f64, step: f64) -> f64 {
    let t = prev + step;
    let off = arrival - t;
    if off.abs() > 0.7 { arrival.max(prev + 0.001) } else { t + off * 0.03 }
}

impl Core {
    fn remember(&mut self, t: f64) {
        let now = (self.engine.moving, self.night, self.clip.as_ref().map(|c| (c.1, c.2)));
        if self.facts.back().is_none_or(|x| x.1 != now) {
            self.facts.push_back((t, now));
        }
        while self.facts.len() > 40 || self.facts.get(1).is_some_and(|x| x.0 < t - 60.0) {
            self.facts.pop_front();
        }
    }
    fn listen(&mut self, n: u64, t: f64) {
        if t >= self.ignore_until {
            if let Some(on) = self.ignored.take() {
                self.engine.motion(on, t);
                self.remember(t);
            }
        }
        while let Some(&(at, on)) = self.heard.front() {
            let at = if at.abs_diff(n) > 15 { n } else { at };
            if at > n {
                break;
            }
            self.heard.pop_front();
            if t >= self.ignore_until {
                self.engine.motion(on, t);
                let when = self.ring.iter().rev().take(16).find(|x| x.n == at).map_or(t, |x| x.t);
                self.remember(when);
            } else {
                self.ignored = Some(on);
            }
        }
    }
}
impl App {
    fn event(&self, kind: &str, text: &str) {
        eprintln!("{kind}: {text}");
        let line = json!({"s": self.seq, "up": uptime(), "kind": kind, "text": text}).to_string();
        let _ = append_limited(&self.dir.join("events.jsonl"), &self.dir.join("events.old.jsonl"), 400_000, &line);
        self.rev.fetch_add(1, SeqCst);
    }
    fn events(&self) -> Vec<Value> {
        let mut v: Vec<Value> = ["events.old.jsonl", "events.jsonl"]
            .iter()
            .filter_map(|n| fs::read_to_string(self.dir.join(n)).ok())
            .flat_map(|s| s.lines().filter_map(|l| serde_json::from_str(l).ok()).collect::<Vec<Value>>())
            .collect();
        v.reverse();
        v.truncate(300);
        let lib = lock(&self.lib);
        for e in &mut v {
            let off = lib.sessions.iter().find(|s| Some(s.seq as u64) == e["s"].as_u64()).and_then(|s| s.offset_ms);
            e["at"] = json!(off.map(|o| o + (e["up"].as_f64().unwrap_or(0.0) * 1000.0) as i64));
        }
        v
    }
    fn media(&self) -> PathBuf {
        self.dir.join("media")
    }
    fn store(&self, it: Item) {
        if let Err(e) = save_item(&self.media(), &it) {
            self.event("storage", &format!("The facts of a recording could not be saved: {e}"));
        }
        lock(&self.lib).insert(it);
    }
    fn set_time(&self, seq: u32, unix_ms: i64, up: f64, source: &str) -> Result<(), String> {
        let mut l = lock(&self.lib);
        let r = l.set_time(seq, unix_ms, up, source);
        self.offset.store(l.session().offset_ms.unwrap_or(NO_TIME), SeqCst);
        r
    }
    fn card_failed(&self, mut item: Item, e: std::io::Error) {
        let (media, id, mut safe) = (self.media(), item.id.clone(), item.up - 0.01);
        match mp4::repair(&media, &id) {
            Ok(Some((secs, size, _))) => {
                safe += secs;
                (item.secs, item.size, item.cut) = (secs, size, true);
                self.store(item);
                let _ = self.jobs.send(Job::Thumb(id.clone()));
            }
            Ok(None) => forget_clip(&media, &id),
            Err(_) => {}
        }
        *lock(&self.broken) = Some((id, safe));
        let text = format!("Writing to the card failed: {e}");
        if lock(&self.card).replace(text.clone()).is_none() {
            self.event("storage", &format!("{text}. Trying again."));
        }
    }
    fn card_works(&self) {
        if lock(&self.card).take().is_some() {
            self.event("storage", "Writing to the card works again.");
        }
    }
    fn send(&self, m: Msg) {
        if let Msg::Frame(f, _) = &m {
            self.queued.fetch_add(f.nal.len(), SeqCst);
        }
        let _ = self.clips.send(m);
    }
    fn begin(&self, c: &mut Core, t: f64, trigger: Trigger, pre: f64) {
        let Some(track) = c.track.clone() else { return };
        if self.full.load(SeqCst) || self.queued.load(SeqCst) > QUEUE_LIMIT {
            return;
        }
        let mut free = c.ring.iter().enumerate().filter(|(_, f)| f.key && f.t > c.clip_end).map(|(i, f)| (i, f.t));
        let from = free.clone().take_while(|x| x.1 <= t - pre).last().or_else(|| free.next()).map(|x| x.0);
        let Some(first) = from.map(|i| c.ring[i].t) else { return };
        let id = new_id(self.seq, first, 'v');
        let item = Item { id: id.clone(), kind: "video".into(), trigger: trigger.name().into(), up: first, w: track.w, h: track.h, ..Default::default() };
        self.send(Msg::Begin(item, track));
        for f in c.ring.iter().skip(from.unwrap()) {
            self.send(Msg::Frame(f.clone(), ((f.t - first) * TICKS as f64) as u64));
            c.clip_end = f.t;
        }
        c.clip = Some((id, first, trigger.name()));
    }
    fn end(&self, c: &mut Core) {
        if c.clip.take().is_some() {
            self.send(Msg::End);
        }
    }
    fn on_frame(&self, c: &mut Core, key: bool, nal: Vec<u8>, s: &Settings) {
        let now = uptime();
        let n = c.n;
        c.n += 1;
        let mut step = 1.0 / s.preset().fps as f64;
        if c.started == 0.0 {
            c.started = now;
            c.last_t = now - step;
            c.seen = now - step;
            c.gaps.clear();
            c.ignore_until = now + SETTLE;
            c.ignored = None;
            c.live.base = now;
        }
        let t = if s.slows() {
            let gap = now - c.seen;
            step = pace(&mut c.gaps, gap, step);
            c.night = night(step, c.night);
            smooth(c.last_t, now, step) + (now - c.last_t - step).clamp(-0.1 * step, 0.7) * 0.12
        } else {
            smooth(c.last_t, now, step)
        };
        c.fps = c.fps * 0.98 + 0.02 / (t - c.last_t).max(0.001);
        (c.last_t, c.seen) = (t, now);
        if key {
            let p = s.preset();
            c.track = Some(Track { w: p.w, h: p.h, sps: c.split.sps.clone(), pps: c.split.pps.clone() });
        }
        if c.track.is_none() {
            return;
        }
        if let Some((id, safe)) = lock(&self.broken).take() {
            if c.clip.as_ref().is_some_and(|x| x.0 == id) {
                self.end(c);
                c.clip_end = c.clip_end.min(safe);
                c.hold = t + RETRY;
            }
        }
        let f = Arc::new(Shot { n, t, key, nal });
        c.listen(n, t);
        let acts = c.engine.frame(t, key, &s.recording);
        if acts.contains(&Act::Stop) {
            self.end(c);
        }
        c.ring.push_back(f.clone());
        while c.ring.front().is_some_and(|x| x.t < t - RING) {
            c.ring.pop_front();
        }
        for a in &acts {
            match a {
                Act::Start { trigger, pre } => self.begin(c, t, *trigger, *pre),
                Act::Photo => drop(self.photo(c, "motion")),
                Act::Stop => {}
            }
        }
        if let Some((_, first, _)) = c.clip {
            if t > c.clip_end {
                self.send(Msg::Frame(f.clone(), ((t - first) * TICKS as f64) as u64));
                c.clip_end = t;
            }
        } else if key && t >= c.hold && c.engine.recording().is_some() {
            let tr = c.engine.recording().unwrap().1;
            self.begin(c, t, tr, RING);
        }
        c.remember(t);
        let want = t < c.live.until;
        if want && !c.live.on {
            c.live.on = true;
            let keys: Vec<(usize, f64)> = c.ring.iter().enumerate().filter(|x| x.1.key).map(|x| (x.0, x.1.t)).collect();
            let from = keys.iter().rev().find(|k| k.1 <= t - 3.2).or(keys.first()).map_or(0, |k| k.0);
            for x in c.ring.iter().skip(from).cloned().collect::<Vec<_>>() {
                self.live(c, x);
            }
        } else if want {
            self.live(c, f);
        } else if c.live.on {
            self.live_off(c);
        }
    }
    fn live_off(&self, c: &mut Core) {
        let dir = self.run.join("live").join(c.live.gen.to_string());
        for e in fs::read_dir(dir).into_iter().flatten().flatten() {
            let _ = fs::remove_file(e.path());
        }
        c.live.on = false;
        c.live.part.clear();
        c.live.list.clear();
    }
    fn live(&self, c: &mut Core, f: Arc<Shot>) {
        let dir = self.run.join("live").join(c.live.gen.to_string());
        let ticks = |t: f64| ((t - c.live.base) * TICKS as f64).max(0.0) as u64;
        if f.key && c.live.part.first().is_some_and(|x| f.t - x.t > 0.9) {
            let end = f.t;
            let v: Vec<_> = c.live.part.iter().map(|x| (&x.nal[..], x.key, ticks(x.t))).collect();
            let seg = mp4::live_segment(c.live.seq + 1, &v, ticks(end));
            let secs = end - c.live.part[0].t;
            let _ = fs::write(dir.join(format!("{}.m4s", c.live.seq)), seg);
            c.live.list.push_back((c.live.seq, secs, c.live.part[0].t));
            c.live.seq += 1;
            if c.live.list.len() > LIVE_KEEP {
                c.live.list.pop_front();
                let gone = c.live.list[0].0.saturating_sub(4);
                let _ = fs::remove_file(dir.join(format!("{gone}.m4s")));
            }
            let target = c.live.list.iter().map(|x| x.1.round() as u32).max().unwrap_or(1).max(1);
            let mut m = format!(
                "#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-TARGETDURATION:{target}\n#EXT-X-MEDIA-SEQUENCE:{}\n#EXT-X-MAP:URI=\"init.mp4\"\n",
                c.live.list[0].0
            );
            for (n, d, at) in &c.live.list {
                m += &format!("#EXT-X-PROGRAM-DATE-TIME:{}\n", stream_date(*at));
                m += &format!("#EXTINF:{d:.3},\n{n}.m4s\n");
            }
            let tmp = dir.join("tmp");
            let _ = fs::write(&tmp, m).and_then(|_| fs::rename(&tmp, dir.join("live.m3u8")));
            c.live.part.clear();
        } else if f.key && c.live.part.is_empty() {
            if let Some(t) = &c.track {
                let _ = fs::write(dir.join("init.mp4"), mp4::live_init(t));
            }
        }
        if f.key || !c.live.part.is_empty() {
            c.live.part.push(f);
        }
    }
    fn photo(&self, c: &Core, trigger: &str) -> Result<String, String> {
        if self.full.load(SeqCst) {
            return Err("The storage is full.".into());
        }
        let motion = trigger == "motion";
        if motion && self.photos.load(SeqCst) >= PHOTOS_WAITING {
            return Err("Other photos are still being saved.".into());
        }
        let (Some(t), Some(k)) = (&c.track, c.ring.iter().rev().position(|f| f.key)) else {
            return Err("The camera is not ready yet.".into());
        };
        let mut stream = vec![];
        let tail: Vec<_> = c.ring.iter().skip(c.ring.len() - 1 - k).collect();
        for n in [&t.sps, &t.pps].into_iter().chain(tail.iter().map(|f| &f.nal)) {
            stream.extend([0, 0, 0, 1]);
            stream.extend(n);
        }
        let up = tail.last().unwrap().t;
        let id = new_id(self.seq, up, 'p');
        let item = Item { id: id.clone(), kind: "photo".into(), trigger: trigger.into(), up, w: t.w, h: t.h, ..Default::default() };
        self.photos.fetch_add(motion as usize, SeqCst);
        let _ = self.jobs.send(Job::Photo { item, stream });
        Ok(id)
    }
    fn stop_camera(&self) {
        if let Some(c) = lock(&self.child).as_mut() {
            unsafe { libc::kill(c.id() as i32, libc::SIGTERM) };
        }
    }
    fn make_space(&self) {
        let want = lock(&self.settings).system.min_free_mb << 20;
        let mut kept = lock(&self.saving).clone();
        kept.retain(|_, until| *until > uptime());
        let mut gone = 0;
        while let Some((free, _)) = disk(&self.dir) {
            if free >= want {
                if self.full.swap(false, SeqCst) {
                    self.event("storage", "There is space again. Recording continues.");
                }
                break;
            }
            if gone == DELETE_AT_ONCE {
                break;
            }
            let mut lib = lock(&self.lib);
            let Some(v) = lib.next_victim(|id| kept.contains_key(id)) else {
                drop(lib);
                if !self.full.swap(true, SeqCst) {
                    self.event("storage", "Storage is full and only favourites are left. Recording has stopped.");
                }
                break;
            };
            lib.delete(&v);
            gone += 1;
        }
        if gone > 0 {
            eprintln!("deleted {gone} old items to make space");
        }
    }
}

const ZONE: &str = "Europe/Stockholm";
fn camera_program(name: &str) -> Command {
    let mut c = Command::new(std::env::var("PICAM_CAMERA").unwrap_or_else(|_| format!("/usr/bin/{name}")));
    c.env("TZ", ZONE);
    c
}

fn camera_loop(app: Arc<App>) {
    let mut fails = 0u32;
    let mut gen = 0;
    while !app.quit.load(SeqCst) {
        app.restart.store(false, SeqCst);
        if app.full_photo.load(SeqCst) {
            full_photo(&app);
            app.full_photo.store(false, SeqCst);
        }
        let s = lock(&app.settings).clone();
        let motion = app.run.join("motion.json");
        let libs = if fails >= 2 && fails % 2 == 0 { None } else { text_libs(&s) };
        if fails == 2 && libs.is_none() && text_libs(&s).is_some() {
            app.event("camera", "Trying without the text in the picture.");
        }
        tell_clock(&app);
        let _ = fs::write(&motion, s.motion_json(libs.is_some().then(|| clock_file(&app)).as_deref()));
        gen += 1;
        let live = app.run.join("live");
        let _ = fs::create_dir_all(live.join(gen.to_string()));
        if gen > 2 {
            let _ = fs::remove_dir_all(live.join((gen - 2).to_string()));
        }
        {
            let mut c = lock(&app.core);
            c.ring.clear();
            c.split = Splitter::default();
            c.track = None;
            c.text = libs.is_some();
            (c.n, c.night) = (0, 0);
            c.heard.clear();
            c.facts.clear();
            c.started = 0.0;
            c.seen = uptime();
            c.fps = s.preset().fps as f64;
            c.live = Live { gen, until: c.live.until, ..Default::default() };
        }
        let child = camera_program("rpicam-vid")
            .args(s.video_args(&motion.to_string_lossy(), tuning(&app, &s, false).as_deref(), libs.as_deref()))
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn();
        let mut why = String::new();
        match child {
            Err(e) => why = format!("the camera program could not start: {e}"),
            Ok(mut ch) => {
                let (mut out, err) = (ch.stdout.take().unwrap(), ch.stderr.take().unwrap());
                *lock(&app.child) = Some(ch);
                if app.quit.load(SeqCst) || app.restart.load(SeqCst) || app.full_photo.load(SeqCst) {
                    app.stop_camera();
                }
                let (a, mut order) = (app.clone(), Order::new(s.looks_every()));
                let log = std::thread::spawn(move || {
                    let mut last = String::new();
                    for l in BufReader::new(err).split(b'\n').map_while(Result::ok) {
                        let l = String::from_utf8_lossy(&l).into_owned();
                        let moves = order.line(&l);
                        if !moves.is_empty() {
                            lock(&a.core).heard.extend(moves);
                        } else if l.contains("ERROR") {
                            last = l.replace("ERROR:", "").trim().chars().take(160).collect();
                        }
                    }
                    last
                });
                let mut buf = vec![0u8; 64 << 10];
                let mut frames = vec![];
                while let Ok(n) = out.read(&mut buf) {
                    if n == 0 {
                        break;
                    }
                    let mut now = lock(&app.settings).clone();
                    now.camera = s.camera.clone();
                    let mut c = lock(&app.core);
                    c.split.push(&buf[..n], &mut frames);
                    for f in frames.drain(..) {
                        app.on_frame(&mut c, f.key, f.data, &now);
                    }
                }
                let ended = lock(&app.child).take();
                if let Some(mut ch) = ended {
                    let _ = ch.kill();
                    let _ = ch.wait();
                }
                if let Ok(l) = log.join() {
                    why = l;
                }
            }
        }
        let ran = {
            let mut c = lock(&app.core);
            c.engine.camera_gone();
            app.end(&mut c);
            let up = if c.started > 0.0 { uptime() - c.started } else { 0.0 };
            c.started = 0.0;
            up
        };
        if app.quit.load(SeqCst) || app.restart.load(SeqCst) || app.full_photo.load(SeqCst) {
            fails = 0;
            continue;
        }
        if ran > 60.0 {
            fails = 0;
        }
        fails += 1;
        let good = lock(&app.good).clone().unwrap_or_default();
        let text = if why.is_empty() { "the camera stopped giving pictures".to_string() } else { why };
        if fails == 1 || fails % 20 == 0 {
            app.event("camera", &format!("Camera problem: {text}. Trying again."));
        }
        *lock(&app.fault) = Some(text);
        if fails >= 2 && good.camera_differs(&s) {
            let _one = lock(&app.changing);
            let cur = Settings { camera: good.camera, motion: good.motion, ..lock(&app.settings).clone() };
            let _ = save_settings(&app.dir, &cur);
            *lock(&app.settings) = cur;
            app.event("settings", "The camera did not work with the new settings. The old ones are back.");
            fails = 0;
        }
        let wait = [1, 2, 5, 10, 30][(fails as usize).min(4)] * 5;
        for _ in 0..wait {
            if app.quit.load(SeqCst) || app.restart.load(SeqCst) || app.full_photo.load(SeqCst) {
                break;
            }
            std::thread::sleep(Duration::from_millis(200));
        }
    }
}
fn tuning(app: &App, s: &Settings, photo: bool) -> Option<String> {
    let made = fs::read_to_string("/usr/share/libcamera/ipa/rpi/vc4/imx219.json").ok().filter(|_| s.camera.dark).and_then(|t| crate::settings::tuning(&t, photo))?;
    let to = app.run.join("tuning.json");
    fs::write(&to, made).ok()?;
    Some(to.to_string_lossy().into())
}
fn text_libs(s: &Settings) -> Option<String> {
    let made_for = ["librpicam_app.so.1.15.0", "libcamera.so.0.8.0"];
    let dir = std::env::var("PICAM_TEXT").ok().or_else(|| {
        made_for.iter().all(|f| Path::new("/usr/lib/aarch64-linux-gnu").join(f).exists()).then(|| "/usr/local/lib/picam".to_string())
    })?;
    (s.camera.text && Path::new(&dir).join("picam-text.so").exists()).then_some(dir)
}
fn clock_file(app: &App) -> String {
    app.run.join("clock").to_string_lossy().into()
}
fn tell_clock(app: &App) {
    let now = Some(app.offset.load(SeqCst)).filter(|o| *o != NO_TIME).map_or(String::new(), |o| o.to_string());
    let (to, tmp) = (clock_file(app), app.run.join("clock.new"));
    if fs::read_to_string(&to).ok().as_ref() != Some(&now) {
        let _ = fs::write(&tmp, now).and_then(|_| fs::rename(&tmp, to));
    }
}
fn full_photo(app: &App) {
    let s = lock(&app.settings).clone();
    let up = uptime();
    let id = new_id(app.seq, up, 'p');
    let media = app.media();
    let tmp = media.join(format!("{id}.tmp"));
    let (list, tune) = (app.run.join("text.json").to_string_lossy().into_owned(), tuning(app, &s, true));
    tell_clock(app);
    let _ = fs::write(&list, json!({"picam_text": crate::settings::text_json(&clock_file(app), false, false)}).to_string());
    let take = |libs: Option<&str>| {
        let args = s.photo_args(&tmp.to_string_lossy(), tune.as_deref(), libs.map(|l| (&list[..], l)));
        let ch = camera_program("rpicam-still").args(args).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn();
        let ok = ch.is_ok_and(|mut c| wait_max(&mut c, 15.0));
        fs::metadata(&tmp).ok().map(|m| m.len()).filter(|n| ok && *n >= 1000)
    };
    let libs = text_libs(&s);
    let Some(size) = take(libs.as_deref()).or_else(|| libs.as_ref().and_then(|_| take(None))) else {
        let _ = fs::remove_file(&tmp);
        return app.event("camera", "The full photo failed.");
    };
    let done = fs::File::open(&tmp).and_then(|f| f.sync_all()).and_then(|_| fs::rename(&tmp, media.join(format!("{id}.jpg"))));
    if done.is_ok() {
        let it = Item { id: id.clone(), kind: "photo".into(), trigger: "manual".into(), up, size, w: 3280, h: 2464, ..Default::default() };
        app.store(it);
        let _ = app.jobs.send(Job::Thumb(id));
    }
}
fn wait_max(c: &mut Child, secs: f64) -> bool {
    let end = uptime() + secs;
    while uptime() < end {
        match c.try_wait() {
            Ok(Some(s)) => return s.success(),
            Ok(None) => std::thread::sleep(Duration::from_millis(50)),
            Err(_) => return false,
        }
    }
    let _ = c.kill();
    let _ = c.wait();
    false
}
fn clip_loop(app: Arc<App>, rx: Receiver<Msg>) {
    let mut cur: Option<(ClipWriter, Item)> = None;
    let mut synced = uptime();
    let media = app.media();
    loop {
        let m = rx.recv_timeout(Duration::from_millis(500));
        match m {
            Ok(Msg::Begin(item, track)) => {
                match save_item(&media, &item).and_then(|_| ClipWriter::create(&media, &item.id, track)) {
                    Ok(w) => cur = Some((w, item)),
                    Err(e) => app.card_failed(item, e),
                }
            }
            Ok(Msg::Frame(f, at)) => {
                app.queued.fetch_sub(f.nal.len(), SeqCst);
                if let Some((w, _)) = &mut cur {
                    w.add(&f.nal, f.key, at);
                }
            }
            Ok(Msg::End) => {
                if let Some((w, mut item)) = cur.take() {
                    match w.finish() {
                        Ok((secs, size)) => {
                            (item.secs, item.size) = (secs, size);
                            let id = item.id.clone();
                            app.store(item);
                            let _ = app.jobs.send(Job::Thumb(id));
                            app.card_works();
                        }
                        Err(e) => app.card_failed(item, e),
                    }
                }
            }
            Ok(Msg::Quit) | Err(RecvTimeoutError::Disconnected) => return,
            Err(RecvTimeoutError::Timeout) => {}
        }
        if uptime() - synced > 1.5 {
            if let Some((mut w, item)) = cur.take() {
                match w.sync() {
                    Ok(()) => {
                        cur = Some((w, item));
                        app.card_works();
                    }
                    Err(e) => {
                        drop(w);
                        app.card_failed(item, e);
                    }
                }
            }
            synced = uptime();
        }
    }
}
fn ffmpeg(args: &[&str]) -> bool {
    let prog = std::env::var("PICAM_FFMPEG").unwrap_or_else(|_| "ffmpeg".into());
    let c = Command::new("nice")
        .args(["-n", "10", &prog, "-nostdin", "-v", "error", "-y", "-threads", "1"])
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn();
    c.is_ok_and(|mut c| wait_max(&mut c, 30.0))
}
fn make_thumb(app: &App, id: &str) {
    let (media, thumbs, item) = {
        let l = lock(&app.lib);
        (l.media(), l.thumbs(), l.items.get(id).cloned())
    };
    let Some(it) = item else { return };
    let src = media.join(it.file());
    let tmp = thumbs.join("tmp.jpg");
    let pre = lock(&app.settings).recording.pre_secs as f64 + 1.0;
    let at = if it.kind == "video" && it.trigger == "motion" && it.secs > pre + 1.0 { pre } else { 0.0 };
    let (at, src, out) = (at.to_string(), src.to_string_lossy().into_owned(), tmp.to_string_lossy().into_owned());
    let seek: &[&str] = if it.kind == "video" { &["-ss", &at] } else { &[] };
    if ffmpeg(&[seek, &["-i", &src, "-frames:v", "1", "-vf", "scale=480:-2", "-q:v", "5", &out]].concat()) && tmp.exists()
        && fs::rename(&tmp, thumbs.join(format!("{id}.jpg"))).is_ok() {
            lock(&app.lib).has_thumb(id);
        }
}
fn job_loop(app: Arc<App>, rx: Receiver<Job>) {
    let (mut space, mut beat) = (0.0, uptime());
    let mut thumbs: Vec<String> = lock(&app.lib).items.values().rev().filter(|i| !i.thumb).take(200).map(|i| i.id.clone()).collect();
    thumbs.reverse();
    loop {
        match rx.recv_timeout(Duration::from_secs(thumbs.is_empty() as u64)) {
            Ok(Job::Thumb(id)) => thumbs.push(id),
            Ok(Job::Photo { mut item, stream }) => {
                let (raw, motion) = (app.run.join("photo.h264"), item.trigger == "motion");
                let media = app.media();
                let tmp = media.join(format!("{}.tmp", item.id));
                let ok = fs::write(&raw, stream).is_ok()
                    && ffmpeg(&["-f", "h264", "-i", &raw.to_string_lossy(), "-c:v", "mjpeg", "-update", "1", "-q:v", "2", "-f", "image2", &tmp.to_string_lossy()]);
                let _ = fs::remove_file(&raw);
                let saved = ok
                    && fs::File::open(&tmp).and_then(|f| f.sync_all()).is_ok()
                    && fs::rename(&tmp, media.join(format!("{}.jpg", item.id))).is_ok();
                if saved {
                    item.size = fs::metadata(media.join(item.file())).map_or(0, |m| m.len());
                    thumbs.push(item.id.clone());
                    app.store(item);
                } else {
                    let _ = fs::remove_file(&tmp);
                    app.event("camera", "A photo could not be saved.");
                }
                app.photos.fetch_sub(motion as usize, SeqCst);
            }
            Err(RecvTimeoutError::Timeout) => {
                if let Some(id) = thumbs.pop() {
                    make_thumb(&app, &id);
                }
            }
            Err(_) => return,
        }
        let t = uptime();
        if t - space > 15.0 {
            space = t;
            app.make_space();
            let file = app.media().join("card.try");
            if lock(&app.card).is_some() && write_atomic(&file, b"ok").is_ok() {
                let _ = fs::remove_file(file);
                app.card_works();
            }
            if app.offset.load(SeqCst) == NO_TIME && Path::new("/run/systemd/timesync/synchronized").exists() {
                let _ = app.set_time(app.seq, unix_ms(), uptime(), "ntp");
            }
        }
        if t - beat > 120.0 {
            beat = t;
            lock(&app.lib).heartbeat(t);
        }
    }
}
fn led_loop(app: Arc<App>) {
    let Ok(dir) = std::env::var("PICAM_LED") else { return };
    let dir = PathBuf::from(dir);
    let mut last = None;
    for i in 0u64.. {
        if app.quit.load(SeqCst) {
            return;
        }
        let (use_led, fault) = (lock(&app.settings).system.led, lock(&app.fault).is_some() || lock(&app.card).is_some() || app.full.load(SeqCst));
        let (paused, armed) = {
            let c = lock(&app.core);
            (c.engine.paused, c.engine.armed(uptime()))
        };
        let n = i % 30;
        let on = use_led && if fault { i % 4 < 2 } else if paused { n == 0 || n == 3 } else if armed { n == 0 } else { true };
        if last != Some(on) {
            let _ = fs::write(dir.join("brightness"), if on { "1" } else { "0" });
            last = Some(on);
        }
        std::thread::sleep(Duration::from_millis(100));
    }
}
fn stream_date(up: f64) -> String {
    let ms = (up * 1000.0).round() as u64;
    let (day, s) = (ms / 86_400_000, ms / 1000 % 86_400);
    format!("{}-{:02}-{:02}T{:02}:{:02}:{:02}.{:03}Z", 2020 + day / 336, day / 28 % 12 + 1, day % 28 + 1, s / 3600, s / 60 % 60, s % 60, ms % 1000)
}
fn health_loop(app: Arc<App>) {
    let (mut m, mut last) = (Meter::default(), f64::MIN);
    while !app.quit.load(SeqCst) {
        let every = if app.viewers.load(SeqCst) > 0 { 2.0 } else { 20.0 };
        if uptime() - last >= every {
            last = uptime();
            let (v, dip) = m.read();
            *lock(&app.health) = v;
            if dip {
                app.event("power", "The power supply gave too little voltage. Try a better charger or cable.");
            }
        }
        std::thread::sleep(Duration::from_millis(250));
    }
}
#[derive(PartialEq, Debug)]
enum Stuck {
    No,
    Restart,
    Forget,
    Hopeless,
}
fn stuck(up: f64, quiet: f64, most: f64, tried: bool) -> Stuck {
    match tried {
        false if quiet >= most => Stuck::Restart,
        true if quiet >= most => Stuck::Hopeless,
        true if quiet == 0.0 && up >= RESTART_AGAIN => Stuck::Forget,
        _ => Stuck::No,
    }
}
fn restart_pi(app: &App, tried: &Path) {
    if let Err(e) = write_atomic(tried, b"{}") {
        return app.event("camera", &format!("The camera is stuck. The Pi was not restarted, because the card cannot be written to: {e}"));
    }
    app.event("camera", "The camera has given no picture for a long time. The Pi restarts itself once.");
    let path = std::env::var("PICAM_HELPER").unwrap_or_else(|_| "/run/picam-helper/helper.sock".into());
    let ask = || -> std::io::Result<()> {
        let mut s = UnixStream::connect(path)?;
        s.set_read_timeout(Some(Duration::from_secs(10)))?;
        s.write_all(b"{\"cmd\":\"reboot\"}\n")?;
        let mut line = String::new();
        BufReader::new(s).read_line(&mut line)?;
        match serde_json::from_str::<Value>(&line)?["error"].as_str() {
            Some(e) => Err(std::io::Error::other(e.to_string())),
            None => Ok(()),
        }
    };
    if let Err(e) = ask() {
        app.event("camera", &format!("The Pi could not restart itself: {e}"));
    }
}
fn watch_loop(app: Arc<App>) {
    let mut since_ok = 0.0;
    let most = std::env::var("PICAM_STUCK").ok().and_then(|s| s.parse().ok()).unwrap_or(STUCK);
    let file = app.dir.join("restarted.json");
    let (mut tried, mut told, mut quiet_from, mut last) = (file.exists(), false, uptime(), 0);
    while !app.quit.load(SeqCst) {
        std::thread::sleep(Duration::from_secs(1));
        let (seen, started, n) = {
            let c = lock(&app.core);
            (c.seen, c.started, c.n)
        };
        let t = uptime();
        if n > 0 && n != last {
            (quiet_from, told) = (t, false);
        }
        last = n;
        match stuck(t, t - quiet_from, most, tried) {
            Stuck::Restart => {
                tried = true;
                told = true;
                restart_pi(&app, &file);
            }
            Stuck::Hopeless if !told => {
                told = true;
                app.event("camera", "The camera still gives no picture, and a restart did not help. Look at the camera and its cable.");
            }
            Stuck::Forget => tried = fs::remove_file(&file).is_err(),
            _ => {}
        }
        let due = lock(&app.core).engine.guard_due(t);
        if due {
            app.event("detection", "The guard turned itself on again.");
        }
        if t - seen > 12.0 && lock(&app.child).is_some() {
            eprintln!("camera hangs, restarting it");
            app.stop_camera();
            std::thread::sleep(Duration::from_secs(2));
            if let Some(c) = lock(&app.child).as_mut() {
                let _ = c.kill();
            }
            lock(&app.core).seen = t;
        }
        if started > 0.0 && t - started > 8.0 && t - seen < 3.0
            && since_ok != started {
                since_ok = started;
                let now = lock(&app.settings).clone();
                if lock(&app.good).as_ref().is_none_or(|g| g.camera_differs(&now)) {
                    let _ = write_atomic(&app.dir.join("settings.good.json"), &serde_json::to_vec_pretty(&now).unwrap());
                    *lock(&app.good) = Some(now);
                }
                if lock(&app.fault).take().is_some() {
                    app.event("camera", "The camera works again.");
                }
            }
        tell_clock(&app);
        notify("WATCHDOG=1");
    }
}
fn save_settings(dir: &Path, s: &Settings) -> Result<(), String> {
    write_with_backup(&dir.join("settings.json"), &serde_json::to_vec_pretty(s).unwrap()).map_err(|e| format!("could not save: {e}"))
}

fn status(app: &App) -> Value {
    let t = uptime();
    let (free, total) = disk(&app.dir).unwrap_or_default();
    let s = lock(&app.settings).clone();
    let card = lock(&app.card).clone();
    let fault = lock(&app.fault).clone().or_else(|| card.clone());
    let c = lock(&app.core);
    let e = &c.engine;
    let cam = json!({
        "ok": c.started > 0.0 && t - c.seen < 3.0, "fault": fault, "fps": (c.fps * 10.0).round() / 10.0,
        "w": s.preset().w, "h": s.preset().h, "live": c.live.gen, "live_ready": c.live.list.len() >= 2, "live_base": c.live.base, "rate": s.preset().fps, "night": s.slows(), "text": c.text,
        "facts": c.facts.iter().map(|(t, f)| json!([(t * 1e4).round() / 1e4, f.0, f.1, f.2.map(|r| r.0), f.2.map(|r| r.1)])).collect::<Vec<_>>(),
    });
    let rec = c.clip.as_ref().map(|(id, first, _)| json!({"id": id, "secs": t - first, "trigger": e.recording().map(|r| r.1.name())}));
    let det = json!({
        "moving": e.moving, "armed": e.armed(t), "paused": e.paused, "manual": e.manual,
        "armed_in": (e.armed_at - t).max(0.0), "test_left": (e.test_until - t).max(0.0),
        "off_for": if e.paused { t - e.off_since } else { 0.0 }, "back_in": if e.off_until > 0.0 { (e.off_until - t).max(0.0) } else { 0.0 },
    });
    drop(c);
    let l = lock(&app.lib);
    let ses = l.session();
    json!({
        "camera": cam, "recording": rec, "detect": det,
        "up": t, "session": ses.seq, "now_ms": ses.offset_ms.map(|o| o + (t * 1000.0) as i64), "time_source": ses.source,
        "disk": {"free": free, "total": total, "reserve": s.system.min_free_mb << 20, "fav": l.fav_bytes(), "full": app.full.load(SeqCst), "fault": card, "bitrate": s.bitrate()},
        "health": *lock(&app.health), "rev": l.rev, "ev": app.rev.load(SeqCst), "run": l.run,
    })
}
fn list(app: &App) -> Value {
    let l = lock(&app.lib);
    let items: Vec<Value> = l.items.values().rev().map(|i| {
        let mut v = serde_json::to_value(i).unwrap();
        let ses = l.sessions.iter().find(|s| s.seq == i.session());
        v["session"] = json!(i.session());
        v["at"] = json!(ses.and_then(|s| s.offset_ms).map(|o| o + (i.up * 1000.0) as i64));
        v["thumb"] = json!(i.thumb);
        v
    }).collect();
    let sessions: Vec<Value> = l.sessions.iter().map(|s| json!({
        "seq": s.seq, "source": s.source, "known": s.offset_ms.is_some(), "after": l.known_before(s.seq), "last_up": s.last_up,
    })).collect();
    json!({"items": items, "sessions": sessions, "rev": l.rev})
}
fn command(app: &App, q: &Value) -> Result<Value, String> {
    let on = q["on"].as_bool().unwrap_or(false);
    let ids: Vec<String> = q["ids"].as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).filter(|x| valid_id(x)).collect()).unwrap_or_default();
    let changed = |r: Result<usize, String>| r.map(|n| json!({"count": n}));
    match q["cmd"].as_str().unwrap_or("") {
        "status" => Ok(status(app)),
        "list" => Ok(list(app)),
        "sync" => Ok(lock(&app.lib).sync(q["run"].as_str().unwrap_or(""), q["since"].as_u64(), q["before"].as_str(), q["limit"].as_u64().unwrap_or(400).min(2000) as usize)),
        "history" => {
            let l = lock(&app.lib);
            let (s, now) = (l.sessions.clone(), l.session().offset_ms.map_or_else(unix_ms, |o| o + (uptime() * 1000.0) as i64));
            drop(l);
            Ok(health::history(q["hours"].as_u64().unwrap_or(24).clamp(1, 24 * 31), &s, now))
        }
        "live" => {
            lock(&app.core).live.until = uptime() + 12.0;
            Ok(json!({}))
        }
        "events" => Ok(json!(app.events())),
        "get_settings" => Ok(json!({
            "settings": *lock(&app.settings), "defaults": Settings::default(),
            "presets": PRESETS.iter().map(|p| json!({"id": p.id, "w": p.w, "h": p.h, "fps": p.fps, "bitrate": p.bitrate})).collect::<Vec<_>>(),
        })),
        "set_settings" => {
            let new: Settings = serde_json::from_value(q["settings"].clone()).map_err(|e| format!("not valid: {e}"))?;
            new.check()?;
            let one = lock(&app.changing);
            let cam = lock(&app.settings).camera_differs(&new);
            save_settings(&app.dir, &new)?;
            *lock(&app.settings) = new;
            drop(one);
            if cam {
                app.restart.store(true, SeqCst);
                app.stop_camera();
            }
            app.event("settings", "Settings were changed.");
            Ok(json!({"camera_restarts": cam}))
        }
        "photo" => {
            let c = lock(&app.core);
            app.photo(&c, "manual").map(|id| json!({"id": id}))
        }
        "full_photo" => {
            if app.full.load(SeqCst) {
                return Err("The storage is full.".into());
            }
            if app.full_photo.swap(true, SeqCst) {
                return Err("A full photo is already being taken.".into());
            }
            app.stop_camera();
            Ok(json!({}))
        }
        "record" => {
            lock(&app.core).engine.manual = on;
            Ok(json!({}))
        }
        "arm" => {
            let mins = q["mins"].as_u64().unwrap_or(0).min(7 * 24 * 60);
            lock(&app.core).engine.guard(on, uptime(), mins as f64 * 60.0);
            app.event("detection", &match (on, mins) {
                (true, _) => "The guard was turned on.".to_string(),
                (_, 0) => "The guard was turned off.".to_string(),
                (_, m) if m % 60 == 0 => format!("The guard was turned off for {} h.", m / 60),
                (_, m) => format!("The guard was turned off for {m} min."),
            });
            Ok(json!({}))
        }
        "test_mode" => {
            lock(&app.core).engine.test(on, uptime());
            Ok(json!({}))
        }
        "restart_camera" => {
            app.restart.store(true, SeqCst);
            app.stop_camera();
            app.event("camera", "The camera was restarted from the page.");
            Ok(json!({}))
        }
        "trash" => changed(mark(&app.lib, &ids, |i| i.trashed = true)),
        "restore" => changed(mark(&app.lib, &ids, |i| i.trashed = false)),
        "fav" => changed(mark(&app.lib, &ids, |i| i.fav = on)),
        "saving" => {
            let (mut all, now) = (lock(&app.saving), uptime());
            all.retain(|_, until| *until > now);
            for id in ids {
                if all.len() < SAVING_MOST || all.contains_key(&id) {
                    all.insert(id, now + SAVING_SECS);
                }
            }
            changed(Ok(all.len()))
        }
        c @ ("delete" | "empty_trash") => {
            let mut l = lock(&app.lib);
            let v: Vec<String> = l.items.values().filter(|i| i.trashed && (c == "empty_trash" || ids.contains(&i.id))).map(|i| i.id.clone()).collect();
            v.iter().for_each(|i| l.delete(i));
            changed(Ok(v.len()))
        }
        "set_time" => {
            let (ms, src) = (q["unix_ms"].as_i64().ok_or("no time given")?, if q["source"] == "manual" { "manual" } else { "phone" });
            let first = app.offset.load(SeqCst) == NO_TIME;
            app.set_time(app.seq, ms, uptime(), src)?;
            if first || src == "manual" {
                app.event("time", if src == "manual" { "The time was set by hand." } else { "The time was set from the phone." });
            }
            Ok(json!({}))
        }
        "fix_session" => {
            let seq = q["session"].as_u64().ok_or("no session given")? as u32;
            let ms = q["unix_ms"].as_i64().ok_or("no time given")?;
            let up = match q["item"].as_str() {
                Some(id) => lock(&app.lib).items.get(id).filter(|i| i.session() == seq).ok_or("unknown clip")?.up,
                None => 0.0,
            };
            app.set_time(seq, ms, up, "manual")?;
            Ok(json!({}))
        }
        "log" => {
            let k = q["kind"].as_str().unwrap_or("note").to_string();
            app.event(&k, &q["text"].as_str().unwrap_or("").chars().take(200).collect::<String>());
            Ok(json!({}))
        }
        _ => Err("unknown command".into()),
    }
}
fn watch(app: &App, s: UnixStream) {
    let _ = s.set_write_timeout(Some(Duration::from_secs(5)));
    if app.viewers.fetch_add(1, SeqCst) < 12 {
        let (mut old, mut sent) = (Value::Null, f64::MIN);
        while !app.quit.load(SeqCst) {
            let v = status(app);
            let mut k = v.clone();
            for x in ["/now_ms", "/up", "/disk/free", "/camera/fps", "/recording/secs", "/detect/armed_in", "/detect/test_left", "/detect/off_for", "/detect/back_in"] {
                if let Some(x) = k.pointer_mut(x) {
                    let n = x.as_f64().unwrap_or(0.0);
                    *x = if x.is_null() { Value::Null } else { json!(n > 0.0) };
                }
            }
            if k != old || uptime() - sent > 5.0 {
                if (&s).write_all((v.to_string() + "\n").as_bytes()).is_err() {
                    break;
                }
                (old, sent) = (k, uptime());
            }
            std::thread::sleep(Duration::from_millis(200));
        }
    }
    app.viewers.fetch_sub(1, SeqCst);
}
fn serve(app: Arc<App>, s: UnixStream) {
    let _ = s.set_read_timeout(Some(Duration::from_secs(10)));
    let mut line = String::new();
    if BufReader::new((&s).take(1 << 20)).read_line(&mut line).is_err() {
        return;
    }
    let q = serde_json::from_str::<Value>(&line).map_err(|e| e.to_string());
    if q.as_ref().is_ok_and(|q| q["cmd"] == "watch") {
        return watch(&app, s);
    }
    let r = q.and_then(|q| command(&app, &q));
    let v = match r {
        Ok(v) => json!({"ok": v}),
        Err(e) => json!({"error": e}),
    };
    let _ = (&s).write_all((v.to_string() + "\n").as_bytes());
}
pub fn listen(path: &Path) -> UnixListener {
    use std::os::unix::fs::PermissionsExt;
    let _ = fs::remove_file(path);
    let l = UnixListener::bind(path).expect("socket");
    let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o660));
    l
}

static STOP: AtomicBool = AtomicBool::new(false);
extern "C" fn on_signal(_: i32) {
    STOP.store(true, SeqCst);
}
pub fn main() {
    unsafe {
        let h = on_signal as extern "C" fn(i32) as libc::sighandler_t;
        libc::signal(libc::SIGTERM, h);
        libc::signal(libc::SIGINT, h);
    }
    let (dir, run) = (data_dir(), run_dir());
    let _ = fs::create_dir_all(&run);
    let _ = fs::remove_dir_all(run.join("live"));
    let boot = std::env::var("PICAM_BOOT").ok().or_else(|| fs::read_to_string("/proc/sys/kernel/random/boot_id").ok()).unwrap_or_default().trim().to_string();
    let before: Vec<crate::library::Session> = read_json(&dir.join("sessions.json")).unwrap_or_default();
    let lib = Library::open(&dir, &boot);
    let stored = |name: &str| read_json(&dir.join(name)).filter(|s: &Settings| s.check().is_ok());
    let settings = stored("settings.json").unwrap_or_default();
    let (clips, clips_rx) = channel();
    let (jobs, jobs_rx) = channel();
    let new = before.last().is_none_or(|s| s.boot != boot);
    let clean = dir.join("clean-stop");
    let was_clean = fs::remove_file(&clean).is_ok();
    let armed_at = if new { uptime() + settings.recording.arm_delay_secs as f64 } else { 0.0 };
    let app = Arc::new(App {
        core: Mutex::new(Core {
            engine: Engine::new(armed_at),
            ring: VecDeque::new(),
            split: Splitter::default(),
            track: None,
            last_t: 0.0,
            seen: uptime(),
            gaps: VecDeque::new(),
            started: 0.0,
            ignore_until: 0.0,
            ignored: None,
            n: 0,
            heard: VecDeque::new(),
            night: 0,
            facts: VecDeque::new(),
            clip: None,
            text: false,
            clip_end: 0.0,
            hold: 0.0,
            live: Live::default(),
            fps: 0.0,
        }),
        good: Mutex::new(stored("settings.good.json")),
        changing: Mutex::new(()),
        settings: Mutex::new(settings),
        child: Mutex::new(None),
        restart: AtomicBool::new(false),
        full_photo: AtomicBool::new(false),
        quit: AtomicBool::new(false),
        full: AtomicBool::new(false),
        fault: Mutex::new(None),
        card: Mutex::new(None),
        broken: Mutex::new(None),
        saving: Mutex::new(HashMap::new()),
        clips,
        jobs,
        photos: AtomicUsize::new(0),
        queued: AtomicUsize::new(0),
        rev: AtomicU64::new(1),
        health: Mutex::new(json!({})),
        viewers: AtomicUsize::new(0),
        dir: dir.clone(),
        run: run.clone(),
        seq: lib.session().seq,
        offset: AtomicI64::new(lib.session().offset_ms.unwrap_or(NO_TIME)),
        lib: Mutex::new(lib),
    });
    if new {
        let mut text = "The camera was switched on.".to_string();
        if let Some(p) = before.last().filter(|_| !was_clean) {
            text += &format!(" Before that, the power was cut after about {} minutes.", (p.last_up / 60.0).round());
        }
        app.event("start", &text);
    } else {
        app.event("start", "The recorder program started again.");
    }
    app.make_space();
    let (repaired, troubles) = {
        let mut l = lock(&app.lib);
        (l.repair(), std::mem::take(&mut l.troubles))
    };
    if repaired > 0 {
        app.event("storage", &format!("{repaired} unfinished clip was repaired."));
    }
    if let Some(first) = troubles.first() {
        let more = if troubles.len() > 1 { format!(" ({} problems)", troubles.len()) } else { String::new() };
        app.event("storage", &format!("{first}{more}"));
    }
    let sock = listen(&run.join("recorder.sock"));
    let a = app.clone();
    std::thread::spawn(move || {
        for s in sock.incoming().flatten() {
            let a = a.clone();
            std::thread::spawn(move || serve(a, s));
        }
    });
    let a = app.clone();
    let writer = std::thread::spawn(move || clip_loop(a, clips_rx));
    for f in [watch_loop as fn(Arc<App>), led_loop, health_loop] {
        let a = app.clone();
        std::thread::spawn(move || f(a));
    }
    let a = app.clone();
    std::thread::spawn(move || job_loop(a, jobs_rx));
    let a = app.clone();
    let cam = std::thread::spawn(move || camera_loop(a));
    notify("READY=1");
    while !STOP.load(SeqCst) && !cam.is_finished() && !writer.is_finished() {
        std::thread::sleep(Duration::from_millis(100));
    }
    app.quit.store(true, SeqCst);
    app.stop_camera();
    let end = uptime() + 4.0;
    while !cam.is_finished() && uptime() < end {
        std::thread::sleep(Duration::from_millis(50));
    }
    app.end(&mut lock(&app.core));
    app.send(Msg::Quit);
    let _ = writer.join();
    lock(&app.lib).heartbeat(uptime());
    let _ = write_atomic(&clean, b"1");
    if !STOP.load(SeqCst) {
        std::process::exit(1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn the_pi_restarts_once_and_not_again_for_a_day() {
        assert_eq!(stuck(700.0, 599.0, STUCK, false), Stuck::No);
        assert_eq!(stuck(700.0, 600.0, STUCK, false), Stuck::Restart);
        assert_eq!(stuck(700.0, 600.0, STUCK, true), Stuck::Hopeless);
        assert_eq!(stuck(1e7, 600.0, STUCK, true), Stuck::Hopeless);
        assert_eq!(stuck(86_399.0, 0.0, STUCK, true), Stuck::No);
        assert_eq!(stuck(86_400.0, 0.0, STUCK, true), Stuck::Forget);
        assert_eq!(stuck(1e7, 0.0, STUCK, false), Stuck::No);
    }
    #[test]
    fn night_levels() {
        let mut n = 0;
        let mut go = |ms: f64| {
            n = night(ms / 1000.0, n);
            n
        };
        assert_eq!([33.0, 40.0, 50.0, 60.0, 70.0, 80.0, 90.0, 100.0].map(&mut go), [0, 0, 1, 1, 2, 2, 3, 3]);
        assert_eq!([90.0, 80.0, 70.0, 60.0, 50.0, 40.0, 33.0].map(&mut go), [3, 2, 2, 1, 1, 0, 0]);
    }
    #[test]
    fn times_follow_a_changing_pace() {
        let (mut real, mut t, mut seen, mut gaps, step) = (100.0, 100.0, 100.0, VecDeque::new(), 1.0 / 30.0);
        for n in 0..900 {
            let every = if (300..600).contains(&n) { 0.1 } else { step };
            real += every;
            let now = real + [0.0, 0.012, 0.004, 0.02, 0.007][n % 5];
            let p = pace(&mut gaps, now - seen, step);
            let new = smooth(t, now, p) + (now - t - p).clamp(-0.1 * p, 0.7) * 0.12;
            assert!(new > t, "{n}: never back");
            assert!((new - now).abs() < 0.25, "{n}: {} off", new - now);
            if n % 300 > 60 {
                assert!((new - t - every).abs() < 0.012, "{n}: even, {} instead of {every}", new - t);
                assert!((new - now).abs() < 0.08, "{n}: {} off", new - now);
            }
            (t, seen) = (new, now);
        }
    }
    #[test]
    fn steady_times() {
        let (mut t, mut steps) = (0.0, vec![]);
        for i in 1..1000 {
            let real = i as f64 * 0.0404;
            let n = smooth(t, (real / 0.2).ceil() * 0.2, 0.04);
            steps.push(n - t);
            t = n;
        }
        assert!((t - 999.0 * 0.0404).abs() < 0.3, "follows the clock");
        assert!(steps.iter().all(|s| (0.03..0.05).contains(s)), "no jumps");
        assert_eq!(smooth(10.0, 15.0, 0.04), 15.0, "a real gap stays a gap");
    }
}
