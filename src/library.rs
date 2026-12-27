use crate::mp4;
use crate::util::*;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet, VecDeque};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Item {
    pub id: String,
    pub kind: String,
    pub trigger: String,
    pub up: f64,
    pub secs: f64,
    pub size: u64,
    pub w: u32,
    pub h: u32,
    pub fav: bool,
    pub trashed: bool,
    pub cut: bool,
    #[serde(skip)]
    pub thumb: bool,
    #[serde(skip)]
    pub rev: u64,
}
impl Item {
    pub fn session(&self) -> u32 {
        session_of(&self.id)
    }
    pub fn file(&self) -> String {
        format!("{}.{}", self.id, if self.kind == "photo" { "jpg" } else { "mp4" })
    }
}
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Session {
    pub seq: u32,
    pub boot: String,
    pub offset_ms: Option<i64>,
    pub source: String,
    pub last_up: f64,
}
pub struct Library {
    dir: PathBuf,
    pub items: BTreeMap<String, Item>,
    pub sessions: Vec<Session>,
    pub unfinished: Vec<String>,
    pub troubles: Vec<String>,
    pub rev: u64,
    gone: VecDeque<(u64, String)>,
    forgot: u64,
    pub run: String,
}

fn session_of(name: &str) -> u32 {
    name.get(..6).and_then(|s| s.parse().ok()).unwrap_or(0)
}
fn names(dir: &Path) -> std::io::Result<Vec<String>> {
    let mut v = fs::read_dir(dir)?.map(|e| Ok(e?.file_name().to_string_lossy().into_owned())).collect::<std::io::Result<Vec<String>>>()?;
    v.sort();
    Ok(v)
}
pub fn new_id(seq: u32, up: f64, kind: char) -> String {
    format!("{seq:06}-{:012}{kind}", (up * 1000.0).max(0.0) as u64)
}
pub fn save_item(media: &Path, it: &Item) -> std::io::Result<()> {
    write_atomic(&media.join(format!("{}.json", it.id)), &serde_json::to_vec(it)?)
}
pub fn forget_clip(media: &Path, id: &str) {
    ["part", "idx", "json"].iter().for_each(|x| drop(fs::remove_file(media.join(format!("{id}.{x}")))));
}
static MARKING: Mutex<()> = Mutex::new(());
pub fn mark(lib: &Mutex<Library>, ids: &[String], f: impl Fn(&mut Item)) -> Result<usize, String> {
    let _one = lock(&MARKING);
    let media = lock(lib).media();
    let (mut n, mut bad) = (0, None);
    for id in ids {
        let Some(mut it) = lock(lib).items.get(id).cloned() else { continue };
        f(&mut it);
        let file = media.join(format!("{id}.json"));
        if let Err(e) = replace(&file, &serde_json::to_vec(&it).unwrap()) {
            bad = Some(e);
            break;
        }
        if lock(lib).change(id, &f) {
            n += 1;
        } else {
            let _ = fs::remove_file(file);
        }
    }
    sync_dir(&media);
    bad.map_or(Ok(n), |e| Err(e.to_string()))
}

impl Library {
    pub fn media(&self) -> PathBuf {
        self.dir.join("media")
    }
    pub fn thumbs(&self) -> PathBuf {
        self.dir.join("thumbs")
    }
    pub fn open(dir: &Path, boot: &str) -> Self {
        let mut l = Library { dir: dir.into(), items: BTreeMap::new(), sessions: read_json(&dir.join("sessions.json")).unwrap_or_default(), unfinished: vec![], troubles: vec![], rev: 1, gone: VecDeque::new(), forgot: 0, run: random_hex(4) };
        let (media, thumbs) = (l.media(), l.thumbs());
        for d in [&media, &thumbs] {
            if let Err(e) = fs::create_dir_all(d) {
                l.troubles.push(format!("A folder could not be made: {e}"));
            }
        }
        let read = names(&media);
        if let Err(e) = &read {
            l.troubles.push(format!("The recordings could not be read: {e}"));
        }
        let (complete, files) = (read.is_ok(), read.unwrap_or_default());
        let mut keep = HashSet::new();
        for n in &files {
            let Some((id, ext)) = n.split_once('.').filter(|x| valid_id(x.0)) else { continue };
            match ext {
                "part" => {
                    keep.insert(id);
                    l.unfinished.push(id.into());
                }
                "mp4" | "jpg" => {
                    keep.insert(id);
                    if let Err(e) = l.load(id, n) {
                        l.troubles.push(format!("A recording could not be read: {e}"));
                    }
                }
                "tmp" | "json.new" => drop(fs::remove_file(media.join(n))),
                _ => {}
            }
        }
        for n in &files {
            if let Some((id, ext @ ("json" | "idx"))) = n.split_once('.') {
                if valid_id(id) && (!keep.contains(id) || (ext == "idx" && !l.unfinished.iter().any(|u| u == id))) {
                    let _ = fs::remove_file(media.join(n));
                }
            }
        }
        let used: HashSet<u32> = files.iter().filter(|n| n.split_once('.').is_some_and(|x| valid_id(x.0))).map(|n| session_of(n)).collect();
        let same = l.sessions.last().filter(|s| s.boot == boot).cloned();
        let old_ids = same.as_ref().is_some_and(|s| files.iter().any(|n| session_of(n) == s.seq && n.find('.') == Some(OLD_ID)));
        if same.is_none() || old_ids {
            let seq = l.sessions.last().map_or(0, |s| s.seq).max(used.iter().copied().max().unwrap_or(0)) + 1;
            l.sessions.push(Session { seq, boot: boot.into(), ..same.unwrap_or_default() });
        }
        let small = names(&thumbs);
        let shown: HashSet<&str> = small.iter().flatten().filter_map(|n| n.strip_suffix(".jpg")).collect();
        l.items.values_mut().for_each(|i| i.thumb = shown.contains(&i.id[..]));
        if complete {
            for id in shown.iter().filter(|id| valid_id(id) && !keep.contains(*id)) {
                let _ = fs::remove_file(thumbs.join(format!("{id}.jpg")));
            }
            let now = l.sessions.last().unwrap().seq;
            let end = |s: &Session| s.offset_ms.map(|o| o + (s.last_up * 1000.0) as i64);
            let newest = l.sessions.iter().filter_map(end).max().unwrap_or(0);
            l.sessions.retain(|s| s.seq + 50 > now || used.contains(&s.seq) || (s.seq + 1000 > now && end(s).is_some_and(|e| e > newest - KEEP_TIMES_MS)));
        }
        if let Err(e) = l.save_sessions() {
            l.troubles.push(format!("The times could not be saved: {e}"));
        }
        l
    }
    pub fn repair(&mut self) -> usize {
        let (media, mut n) = (self.media(), 0);
        for id in std::mem::take(&mut self.unfinished) {
            match mp4::repair(&media, &id) {
                Ok(Some((secs, size, t))) => {
                    let it: Item = read_json(&media.join(format!("{id}.json"))).unwrap_or_default();
                    self.adopt(&id, Item { secs, size, w: t.w, h: t.h, cut: true, ..it });
                    n += 1;
                }
                Ok(None) => forget_clip(&media, &id),
                Err(e) => self.troubles.push(format!("An unfinished clip could not be repaired. Its files are still there: {e}")),
            }
        }
        n
    }
    fn load(&mut self, id: &str, name: &str) -> std::io::Result<()> {
        let size = fs::metadata(self.media().join(name))?.len();
        let known = match fs::read(self.media().join(format!("{id}.json"))) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
            r => serde_json::from_slice::<Item>(&r?).ok(),
        };
        match known {
            Some(it) if it.id == id && it.size == size && (it.secs > 0.0 || it.kind == "photo") => self.insert(it),
            it => self.adopt(id, Item { size, ..it.unwrap_or_default() }),
        }
        Ok(())
    }
    fn adopt(&mut self, id: &str, mut it: Item) {
        it.id = id.into();
        it.kind = if id.ends_with('p') { "photo" } else { "video" }.into();
        it.up = id[7..id.len() - 1].parse::<f64>().unwrap_or(0.0) / 1000.0;
        if it.trigger.is_empty() {
            it.trigger = "motion".into();
        }
        if it.kind == "video" && it.secs == 0.0 {
            it.secs = mp4::length(&self.media().join(it.file())).unwrap_or(0.0);
        }
        if let Err(e) = save_item(&self.media(), &it) {
            self.troubles.push(format!("The facts of a recording could not be saved: {e}"));
        }
        self.insert(it);
    }
    pub fn insert(&mut self, it: Item) {
        self.rev += 1;
        let it = Item { rev: self.rev, ..it };
        self.items.insert(it.id.clone(), it);
    }
    fn change(&mut self, id: &str, f: &impl Fn(&mut Item)) -> bool {
        self.rev += 1;
        let rev = self.rev;
        self.items.get_mut(id).map(|i| {
            f(i);
            i.rev = rev;
        }).is_some()
    }
    fn save_sessions(&self) -> std::io::Result<()> {
        write_with_backup(&self.dir.join("sessions.json"), &serde_json::to_vec(&self.sessions)?)
    }
    pub fn session(&self) -> &Session {
        self.sessions.last().unwrap()
    }
    pub fn heartbeat(&mut self, up: f64) {
        self.sessions.last_mut().unwrap().last_up = up;
        let _ = self.save_sessions();
    }
    pub fn set_time(&mut self, seq: u32, unix_ms: i64, up: f64, source: &str) -> Result<(), String> {
        if !(1_704_000_000_000..4_102_000_000_000).contains(&unix_ms) {
            return Err("that date does not look right".into());
        }
        let boot = self.sessions.iter().find(|s| s.seq == seq).ok_or("unknown session")?.boot.clone();
        for s in self.sessions.iter_mut().filter(|s| s.boot == boot) {
            s.offset_ms = Some(unix_ms - (up * 1000.0) as i64);
            s.source = source.into();
        }
        self.rev += 1;
        self.save_sessions().map_err(|e| e.to_string())
    }
    pub fn known_before(&self, seq: u32) -> Option<i64> {
        self.sessions.iter().rev().filter(|s| s.seq < seq).find_map(|s| s.offset_ms.map(|o| o + (s.last_up * 1000.0) as i64))
    }
    pub fn delete(&mut self, id: &str) {
        if let Some(it) = self.items.remove(id) {
            self.rev += 1;
            self.gone.push_back((self.rev, id.into()));
            if self.gone.len() > 3000 {
                self.forgot = self.gone.pop_front().unwrap().0;
            }
            let _ = fs::remove_file(self.media().join(it.file()));
            let _ = fs::remove_file(self.thumbs().join(format!("{id}.jpg")));
            let _ = fs::remove_file(self.media().join(format!("{id}.json")));
        }
    }
    pub fn has_thumb(&mut self, id: &str) {
        self.change(id, &|i| i.thumb = true);
    }
    pub fn sync(&self, run: &str, since: Option<u64>, before: Option<&str>, limit: usize) -> serde_json::Value {
        use serde_json::json;
        let row = |i: &Item| json!([i.id, i.trigger, (i.secs * 10.0).round() / 10.0, i.size, i.w, i.h, i.fav as u8 | (i.trashed as u8) << 1 | (i.cut as u8) << 2 | (i.thumb as u8) << 3]);
        let sessions: Vec<_> = self.sessions.iter().map(|s| json!({"seq": s.seq, "source": s.source, "offset": s.offset_ms, "after": self.known_before(s.seq)})).collect();
        let mut v = json!({"run": self.run, "rev": self.rev, "sessions": sessions});
        if let Some(n) = since.filter(|n| run == self.run && *n >= self.forgot) {
            v["items"] = self.items.values().filter(|i| i.rev > n).map(row).collect();
            v["gone"] = self.gone.iter().filter(|g| g.0 > n).map(|g| json!(g.1)).collect();
            return v;
        }
        let end = before.unwrap_or("~").to_string();
        let rows: Vec<&Item> = self.items.range(..end).rev().take(limit).map(|x| x.1).collect();
        v["more"] = json!(rows.len() == limit);
        v["items"] = rows.into_iter().map(row).collect();
        v["reset"] = json!(before.is_none());
        v
    }
    pub fn next_victim(&self, kept: impl Fn(&str) -> bool) -> Option<String> {
        let pick = |spare: bool| {
            let free = |i: &&Item| !spare || !kept(&i.id);
            self.items.values().filter(free).find(|i| i.trashed).or_else(|| self.items.values().filter(free).find(|i| !i.fav))
        };
        pick(true).or_else(|| pick(false)).map(|i| i.id.clone())
    }
    pub fn fav_bytes(&self) -> u64 {
        self.items.values().filter(|i| i.fav && !i.trashed).map(|i| i.size).sum()
    }
}

const KEEP_TIMES_MS: i64 = 35 * 86_400_000;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mp4::{ClipWriter, Track};
    fn dir() -> PathBuf {
        let d = std::env::temp_dir().join(format!("picam-l-{}", random_hex(6)));
        fs::create_dir_all(&d).unwrap();
        d
    }
    #[test]
    fn times_are_kept_for_the_graphs_and_lone_thumbs_go() {
        let (d, day) = (dir(), 86_400_000i64);
        let start = 1_800_000_000_000i64;
        let many: Vec<Session> = (1..=300).map(|n| Session { seq: n, boot: format!("b{n}"), offset_ms: Some(start + n as i64 * day / 4), last_up: 60.0, ..Default::default() }).collect();
        fs::write(d.join("sessions.json"), serde_json::to_vec(&many).unwrap()).unwrap();
        let mut l = Library::open(&d, "now");
        assert_eq!(l.sessions.len(), 141);
        assert!(l.sessions[0].offset_ms.unwrap() <= start + 75 * day - 31 * day);
        let id = item(&mut l, 5.0);
        let (mine, lone, other) = (l.thumbs().join(format!("{id}.jpg")), l.thumbs().join("000009-0000000001v.jpg"), l.thumbs().join("notes.txt"));
        [&mine, &lone, &other].iter().for_each(|f| fs::write(f, b"x").unwrap());
        let l = Library::open(&d, "now");
        assert!(l.items[&id].thumb && mine.exists() && other.exists() && !lone.exists());
        fs::remove_dir_all(d).unwrap();
    }
    fn item(l: &mut Library, up: f64) -> String {
        let id = new_id(l.session().seq, up, 'p');
        fs::write(l.media().join(format!("{id}.jpg")), b"xx").unwrap();
        let it = Item { id: id.clone(), kind: "photo".into(), up, size: 2, ..Default::default() };
        save_item(&l.media(), &it).unwrap();
        l.insert(it);
        id
    }
    fn track() -> Track {
        Track { w: 64, h: 48, sps: vec![0x67, 100, 0, 40, 1], pps: vec![0x68, 1] }
    }
    fn clip(l: &Library, up: f64, pictures: u64) -> (String, ClipWriter) {
        let id = new_id(l.session().seq, up, 'v');
        save_item(&l.media(), &Item { id: id.clone(), kind: "video".into(), trigger: "manual".into(), up, w: 64, h: 48, ..Default::default() }).unwrap();
        let mut w = ClipWriter::create(&l.media(), &id, track()).unwrap();
        (0..pictures).for_each(|i| w.add(&[0x65; 20], i % 10 == 0, i * 3600));
        w.sync().unwrap();
        (id, w)
    }
    fn files(l: &Library) -> Vec<String> {
        names(&l.media()).unwrap()
    }
    #[test]
    fn order_stays_right_after_115_days() {
        let d = dir();
        let mut l = Library::open(&d, "a");
        let ids = [9_999_999.0, 10_000_001.0, 900_000_000.0].map(|up| item(&mut l, up));
        assert!(ids.iter().all(|i| valid_id(i)), "{ids:?}");
        assert_eq!(l.items.keys().collect::<Vec<_>>(), ids.iter().collect::<Vec<_>>());
        let l = Library::open(&d, "a");
        assert_eq!((l.items.len(), l.session().seq, l.next_victim(|_| false)), (3, 1, Some(ids[0].clone())));
        fs::remove_dir_all(d).unwrap();
    }
    #[test]
    fn old_short_ids_go_on_working() {
        let d = dir();
        let mut l = Library::open(&d, "a");
        l.set_time(1, 1_800_000_100_000, 100.0, "phone").unwrap();
        let old = "000001-0000200000p";
        fs::write(l.media().join(format!("{old}.jpg")), b"xx").unwrap();
        fs::write(l.media().join(format!("{old}.json")), format!(r#"{{"id":"{old}","kind":"photo","up":200.0,"size":2,"fav":true}}"#)).unwrap();
        fs::write(l.thumbs().join(format!("{old}.jpg")), b"x").unwrap();
        let lost = "000001-0000100000p";
        fs::write(l.media().join(format!("{lost}.jpg")), b"xx").unwrap();
        let mut l = Library::open(&d, "a");
        assert_eq!((l.session().seq, l.session().offset_ms), (2, Some(1_800_000_000_000)), "long names get a number of their own");
        assert!(l.items[old].fav && l.items[old].thumb && l.items[lost].up == 100.0);
        let new = item(&mut l, 300.0);
        assert_eq!(l.items.keys().collect::<Vec<_>>(), [lost, old, &new[..]]);
        l.set_time(2, 1_800_000_400_000, 300.0, "manual").unwrap();
        assert_eq!((l.sessions[0].offset_ms, l.sessions[1].offset_ms), (Some(1_800_000_100_000), Some(1_800_000_100_000)));
        assert_eq!(Library::open(&d, "a").session().seq, 2);
        fs::remove_dir_all(d).unwrap();
    }
    #[test]
    fn a_clip_without_facts_gets_its_length_from_the_file() {
        let d = dir();
        let (id, w) = clip(&Library::open(&d, "a"), 5.0, 30);
        let size = w.finish().unwrap().1;
        let l = Library::open(&d, "b");
        let it = &l.items[&id];
        assert!((it.secs - 1.2).abs() < 0.001 && it.size == size && it.trigger == "manual" && !it.cut);
        let file = l.media().join(it.file());
        assert_eq!(mp4::about(&file), Some((100, 40, 30)));
        fs::write(&file, b"not a video at all, but long enough to be read as one").unwrap();
        assert_eq!((mp4::about(&file), mp4::length(&file)), (None, None));
        fs::remove_dir_all(d).unwrap();
    }
    #[test]
    fn what_cannot_be_read_is_left_alone() {
        use std::os::unix::fs::PermissionsExt;
        let mode = |f: &Path, m: u32| fs::set_permissions(f, fs::Permissions::from_mode(m)).unwrap();
        let d = dir();
        let mut l = Library::open(&d, "a");
        let photo = item(&mut l, 1.0);
        fs::write(l.thumbs().join(format!("{photo}.jpg")), b"x").unwrap();
        let id = clip(&l, 5.0, 300).0;
        let (before, part, facts) = (files(&l), l.media().join(format!("{id}.part")), l.media().join(format!("{photo}.json")));
        fs::write(l.media().join("000001-000000009000p.tmp"), b"x").unwrap();
        [&part, &facts].iter().for_each(|f| mode(f, 0));
        let mut l = Library::open(&d, "b");
        assert_eq!((l.repair(), l.items.len(), l.troubles.len()), (0, 0, 2), "{:?}", l.troubles);
        assert_eq!(files(&l), before, "only the half photo is gone");
        assert!(l.thumbs().join(format!("{photo}.jpg")).exists());
        mode(&l.media(), 0);
        let l = Library::open(&d, "b");
        assert!(l.items.is_empty() && l.thumbs().join(format!("{photo}.jpg")).exists());
        mode(&l.media(), 0o755);
        [&part, &facts].iter().for_each(|f| mode(f, 0o644));
        let mut l = Library::open(&d, "c");
        assert_eq!((l.repair(), l.items.len(), l.troubles.len()), (1, 2, 0), "{:?}", l.troubles);
        fs::remove_dir_all(d).unwrap();
    }
    #[test]
    fn items_being_saved_go_last() {
        let d = dir();
        let mut l = Library::open(&d, "a");
        let ids: Vec<_> = (1..=4).map(|i| item(&mut l, i as f64)).collect();
        let l = Mutex::new(l);
        mark(&l, &ids[1..2], |i| i.trashed = true).unwrap();
        mark(&l, &ids[3..], |i| i.fav = true).unwrap();
        let (mut l, mut order) = (l.into_inner().unwrap(), vec![]);
        while let Some(v) = l.next_victim(|id| id == ids[0] || id == ids[1]) {
            l.delete(&v);
            order.push(v);
        }
        assert_eq!(order, [ids[2].clone(), ids[1].clone(), ids[0].clone()]);
        fs::remove_dir_all(d).unwrap();
    }
    #[test]
    fn a_damaged_end_is_cut_off() {
        let d = dir();
        let (id, w) = clip(&Library::open(&d, "a"), 5.0, 1500);
        drop(w);
        let media = d.join("media");
        let (p, x) = (media.join(format!("{id}.part")), media.join(format!("{id}.idx")));
        let (part, idx) = (fs::read(&p).unwrap(), fs::read(&x).unwrap());
        for left in [1499usize, 1498, 1400, 1001, 700, 3, 1] {
            let mut b = part.clone();
            b[44 + left * 24..].fill(0);
            fs::write(&p, b).unwrap();
            fs::write(&x, &idx).unwrap();
            let r = mp4::repair(&media, &id).unwrap().unwrap();
            assert!((r.0 - left as f64 * 0.04).abs() < 0.001, "{left}: {}", r.0);
            assert_eq!(mp4::length(&media.join(format!("{id}.mp4"))).map(|s| (s * 25.0).round() as usize), Some(left));
        }
        fs::write(&p, vec![0; part.len()]).unwrap();
        fs::write(&x, &idx).unwrap();
        assert!(mp4::repair(&media, &id).is_err() && p.exists() && x.exists());
        fs::remove_dir_all(d).unwrap();
    }
    #[test]
    fn times_are_corrected_afterwards() {
        let d = dir();
        let mut l = Library::open(&d, "a");
        item(&mut l, 100.0);
        l.heartbeat(200.0);
        assert_eq!(l.session().offset_ms, None);
        let l2 = Library::open(&d, "a");
        assert_eq!(l2.session().seq, 1, "a restart of the program is the same session");
        let mut l = Library::open(&d, "b");
        assert_eq!(l.session().seq, 2);
        l.set_time(1, 1_800_000_100_000, 100.0, "manual").unwrap();
        assert_eq!(l.sessions[0].offset_ms, Some(1_800_000_000_000));
        assert_eq!(l.known_before(2), Some(1_800_000_200_000));
        assert!(l.set_time(1, 5, 0.0, "manual").is_err());
        fs::remove_dir_all(d).unwrap();
    }
    #[test]
    fn delete_order() {
        let d = dir();
        let mut l = Library::open(&d, "a");
        let ids: Vec<_> = (1..=4).map(|i| item(&mut l, i as f64)).collect();
        let l = Mutex::new(l);
        assert_eq!(mark(&l, &[ids[0].clone(), "gone".into()], |i| i.fav = true), Ok(1));
        mark(&l, &ids[2..3], |i| i.trashed = true).unwrap();
        let mut l = l.into_inner().unwrap();
        let mut order = vec![];
        while let Some(v) = l.next_victim(|_| false) {
            l.delete(&v);
            order.push(v);
        }
        assert_eq!(order, [ids[2].clone(), ids[1].clone(), ids[3].clone()]);
        assert_eq!(l.items.len(), 1);
        let l = Library::open(&d, "a");
        assert!(l.items.len() == 1 && l.items[&ids[0]].fav);
        fs::remove_dir_all(d).unwrap();
    }
    #[test]
    fn any_cut_point_can_be_repaired() {
        let d = dir();
        let (id, w) = clip(&Library::open(&d, "a"), 5.0, 6);
        drop(w);
        let mut r = Library::open(&d, "b");
        assert_eq!(r.unfinished, [&id[..]]);
        let [part_file, idx_file, json_file] = ["part", "idx", "json"].map(|x| r.media().join(format!("{id}.{x}")));
        let [part, idx, json] = [&part_file, &idx_file, &json_file].map(|f| fs::read(f).unwrap());
        for (p, i) in (0..=part.len()).map(|p| (p, idx.len())).chain((0..idx.len()).map(|i| (part.len(), i))) {
            fs::write(&part_file, &part[..p]).unwrap();
            fs::write(&idx_file, &idx[..i]).unwrap();
            fs::write(&json_file, &json).unwrap();
            r.unfinished = vec![id.clone()];
            let whole = (p.saturating_sub(44) / 24).min(i.saturating_sub(27) / 12);
            assert_eq!(r.repair(), (whole > 0) as usize, "part {p}, index {i}");
            assert_eq!(r.items.remove(&id).map(|x| ((x.secs * 25.0).round() as usize, x.cut)), (whole > 0).then_some((whole, true)), "part {p}, index {i}");
            assert!(r.troubles.is_empty() && !part_file.exists() && !idx_file.exists());
        }
        fs::remove_dir_all(d).unwrap();
    }
    #[test]
    fn the_page_gets_only_changes() {
        let d = dir();
        let mut l = Library::open(&d, "a");
        let ids: Vec<String> = (1..=5).map(|n| item(&mut l, n as f64)).collect();
        let first = l.sync("", None, None, 2);
        assert_eq!((first["items"].as_array().unwrap().len(), first["items"][0][0].as_str().unwrap()), (2, &ids[4][..]));
        assert_eq!(first["more"], true);
        let next = l.sync("", None, first["items"][1][0].as_str(), 9);
        assert_eq!((next["items"].as_array().unwrap().len(), &next["more"]), (3, &serde_json::json!(false)));
        let (run, rev) = (first["run"].as_str().unwrap(), first["rev"].as_u64());
        assert_eq!(l.sync(run, rev, None, 9)["items"], serde_json::json!([]));
        let l = Mutex::new(l);
        mark(&l, &ids[..1], |i| i.fav = true).unwrap();
        let mut l = l.into_inner().unwrap();
        l.delete(&ids[1]);
        l.has_thumb(&ids[2]);
        let c = l.sync(run, rev, None, 9);
        assert_eq!(c["items"].as_array().unwrap().iter().map(|i| i[6].as_u64().unwrap()).collect::<Vec<_>>(), [1, 8]);
        assert_eq!(c["gone"], serde_json::json!([ids[1]]));
        assert_eq!(l.sync("other", rev, None, 9)["reset"], true, "the recorder restarted");
        fs::remove_dir_all(d).unwrap();
    }
}
