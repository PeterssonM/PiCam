use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};

pub const TICKS: u64 = 90_000;
const HEAD: u64 = 28 + 16;
const LOOK: usize = 500;
const BAD_READS: usize = 20;

fn bx(kind: &[u8; 4], parts: &[&[u8]]) -> Vec<u8> {
    let n: usize = 8 + parts.iter().map(|p| p.len()).sum::<usize>();
    let mut v = Vec::with_capacity(n);
    v.extend((n as u32).to_be_bytes());
    v.extend(kind);
    parts.iter().for_each(|p| v.extend(*p));
    v
}
fn u32s(v: &[u32]) -> Vec<u8> {
    v.iter().flat_map(|x| x.to_be_bytes()).collect()
}
const MATRIX: [u32; 9] = [0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x4000_0000];

#[derive(Clone, Debug, PartialEq)]
pub struct Track {
    pub w: u32,
    pub h: u32,
    pub sps: Vec<u8>,
    pub pps: Vec<u8>,
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Sample {
    pub size: u32,
    pub key: bool,
    pub at: u64,
}
fn ftyp() -> Vec<u8> {
    bx(b"ftyp", &[b"isom", &[0, 0, 2, 0], b"isom", b"avc1", b"mp42"])
}
fn stsd(t: &Track) -> Vec<u8> {
    let mut avcc = vec![1, t.sps[1], t.sps[2], t.sps[3], 0xff, 0xe1];
    avcc.extend((t.sps.len() as u16).to_be_bytes());
    avcc.extend(&t.sps);
    avcc.push(1);
    avcc.extend((t.pps.len() as u16).to_be_bytes());
    avcc.extend(&t.pps);
    if matches!(t.sps[1], 100 | 110 | 122 | 144) {
        avcc.extend([0xfd, 0xf8, 0xf8, 0]);
    }
    let mut e = vec![0, 0, 0, 0, 0, 0, 0, 1];
    e.extend([0u8; 16]);
    e.extend((t.w as u16).to_be_bytes());
    e.extend((t.h as u16).to_be_bytes());
    e.extend(u32s(&[0x48_0000, 0x48_0000, 0]));
    e.extend([0, 1]);
    e.extend([0u8; 32]);
    e.extend([0, 0x18, 0xff, 0xff]);
    let avc1 = bx(b"avc1", &[&e, &bx(b"avcC", &[&avcc])]);
    bx(b"stsd", &[&u32s(&[0, 1]), &avc1])
}
fn moov(t: &Track, dur: u64, tables: &[u8], fragmented: bool) -> Vec<u8> {
    let d = dur.min(u32::MAX as u64) as u32;
    let mut mvhd = u32s(&[0, 0, 0, TICKS as u32, d, 0x10000, 0x0100_0000, 0, 0]);
    mvhd.extend(u32s(&MATRIX));
    mvhd.extend(u32s(&[0, 0, 0, 0, 0, 0, 2]));
    let mut tkhd = u32s(&[3, 0, 0, 1, 0, d, 0, 0, 0, 0]);
    tkhd.extend(u32s(&MATRIX));
    tkhd.extend(u32s(&[t.w << 16, t.h << 16]));
    let mdhd = [u32s(&[0, 0, 0, TICKS as u32, d]), vec![0x55, 0xc4, 0, 0]].concat();
    let hdlr = [u32s(&[0, 0]), b"vide".to_vec(), vec![0; 12], b"camera\0".to_vec()].concat();
    let dref = bx(b"dref", &[&u32s(&[0, 1]), &bx(b"url ", &[&u32s(&[1])])]);
    let stbl = bx(b"stbl", &[&stsd(t), tables]);
    let minf = bx(b"minf", &[&bx(b"vmhd", &[&u32s(&[1, 0, 0])]), &bx(b"dinf", &[&dref]), &stbl]);
    let mdia = bx(b"mdia", &[&bx(b"mdhd", &[&mdhd]), &bx(b"hdlr", &[&hdlr]), &minf]);
    let trak = bx(b"trak", &[&bx(b"tkhd", &[&tkhd]), &mdia]);
    let mvex = if fragmented { bx(b"mvex", &[&bx(b"trex", &[&u32s(&[0, 1, 1, 0, 0, 0])])]) } else { vec![] };
    bx(b"moov", &[&bx(b"mvhd", &[&mvhd]), &trak, &mvex])
}
fn durations(s: &[Sample]) -> Vec<u32> {
    let mut d: Vec<u32> = s.windows(2).map(|w| w[1].at.saturating_sub(w[0].at).max(1) as u32).collect();
    d.push(d.last().copied().unwrap_or(TICKS as u32 / 25));
    d
}
fn clip_moov(t: &Track, s: &[Sample]) -> Vec<u8> {
    let d = durations(s);
    let mut stts: Vec<(u32, u32)> = vec![];
    for &x in &d {
        match stts.last_mut() {
            Some(l) if l.1 == x => l.0 += 1,
            _ => stts.push((1, x)),
        }
    }
    let (mut chunks, mut offs, mut pos) = (Vec::<u32>::new(), Vec::<u64>::new(), HEAD);
    for x in s {
        if x.key || chunks.is_empty() {
            chunks.push(0);
            offs.push(pos);
        }
        *chunks.last_mut().unwrap() += 1;
        pos += x.size as u64;
    }
    let mut stsc = vec![];
    let mut n = 0;
    for (i, c) in chunks.iter().enumerate() {
        if i == 0 || chunks[i - 1] != *c {
            stsc.extend([i as u32 + 1, *c, 1]);
            n += 1;
        }
    }
    let keys: Vec<u32> = s.iter().enumerate().filter(|x| x.1.key).map(|x| x.0 as u32 + 1).collect();
    let tables = [
        bx(b"stts", &[&u32s(&[0, stts.len() as u32]), &u32s(&stts.iter().flat_map(|x| [x.0, x.1]).collect::<Vec<_>>())]),
        bx(b"stss", &[&u32s(&[0, keys.len() as u32]), &u32s(&keys)]),
        bx(b"stsc", &[&u32s(&[0, n]), &u32s(&stsc)]),
        bx(b"stsz", &[&u32s(&[0, 0, s.len() as u32]), &u32s(&s.iter().map(|x| x.size).collect::<Vec<_>>())]),
        bx(b"co64", &[&u32s(&[0, offs.len() as u32]), &offs.iter().flat_map(|x| x.to_be_bytes()).collect::<Vec<_>>()]),
    ]
    .concat();
    moov(t, d.iter().map(|x| *x as u64).sum(), &tables, false)
}

pub struct ClipWriter {
    dir: PathBuf,
    id: String,
    track: Track,
    data: File,
    index: File,
    buf: Vec<u8>,
    ibuf: Vec<u8>,
    samples: Vec<Sample>,
}
impl ClipWriter {
    pub fn create(dir: &Path, id: &str, track: Track) -> io::Result<Self> {
        if track.sps.len() < 4 || track.pps.is_empty() {
            return Err(io::Error::other("no video header yet"));
        }
        let mut index = File::create(dir.join(format!("{id}.idx")))?;
        let mut head = u32s(&[0x5043_4958, track.w, track.h, track.sps.len() as u32, track.pps.len() as u32]);
        head.extend(&track.sps);
        head.extend(&track.pps);
        index.write_all(&head)?;
        let mut data = File::create(dir.join(format!("{id}.part")))?;
        data.write_all(&ftyp())?;
        data.write_all(&[0, 0, 0, 1, b'm', b'd', b'a', b't', 0, 0, 0, 0, 0, 0, 0, 0])?;
        Ok(Self { dir: dir.into(), id: id.into(), track, data, index, buf: vec![], ibuf: vec![], samples: vec![] })
    }
    pub fn add(&mut self, nal: &[u8], key: bool, at: u64) {
        let s = Sample { size: nal.len() as u32 + 4, key, at };
        self.buf.extend((nal.len() as u32).to_be_bytes());
        self.buf.extend(nal);
        self.ibuf.extend((s.size | (key as u32) << 31).to_be_bytes());
        self.ibuf.extend(at.to_be_bytes());
        self.samples.push(s);
    }
    pub fn sync(&mut self) -> io::Result<()> {
        self.data.write_all(&self.buf)?;
        self.buf.clear();
        self.data.sync_data()?;
        self.index.write_all(&self.ibuf)?;
        self.ibuf.clear();
        self.index.sync_data()
    }
    pub fn finish(mut self) -> io::Result<(f64, u64)> {
        self.sync()?;
        close(&self.dir, &self.id, &self.track, &self.samples, &mut self.data)
    }
}
fn close(dir: &Path, id: &str, t: &Track, s: &[Sample], f: &mut File) -> io::Result<(f64, u64)> {
    if s.is_empty() {
        return Err(io::Error::other("empty clip"));
    }
    let end = HEAD + s.iter().map(|x| x.size as u64).sum::<u64>();
    f.set_len(end)?;
    f.seek(SeekFrom::Start(end))?;
    f.write_all(&clip_moov(t, s))?;
    f.seek(SeekFrom::Start(HEAD - 8))?;
    f.write_all(&(end - 28).to_be_bytes())?;
    f.sync_all()?;
    let size = f.metadata()?.len();
    fs::rename(dir.join(format!("{id}.part")), dir.join(format!("{id}.mp4")))?;
    crate::util::sync_dir(dir);
    let _ = fs::remove_file(dir.join(format!("{id}.idx")));
    let secs = durations(s).iter().map(|x| *x as u64).sum::<u64>() as f64 / TICKS as f64;
    Ok((secs, size))
}
fn at_moov(file: &Path) -> Option<File> {
    let mut f = File::open(file).ok()?;
    let mut size = [0u8; 8];
    f.seek(SeekFrom::Start(HEAD - 8)).ok()?;
    f.read_exact(&mut size).ok()?;
    f.seek(SeekFrom::Start(u64::from_be_bytes(size).checked_add(28)?)).ok()?;
    Some(f)
}
pub fn about(file: &Path) -> Option<(u8, u8, u32)> {
    let mut b = vec![];
    at_moov(file)?.take(8 << 20).read_to_end(&mut b).ok()?;
    let after = |name: &[u8]| b.windows(4).position(|x| x == name).and_then(|p| b.get(p + 4..p + 16));
    let (coding, sizes) = (after(b"avcC")?, after(b"stsz")?);
    (&b[4..8] == b"moov").then(|| (coding[1], coding[3], u32::from_be_bytes(sizes[8..].try_into().unwrap())))
}
pub fn length(file: &Path) -> Option<f64> {
    let mut head = [0u8; 36];
    at_moov(file)?.read_exact(&mut head).ok()?;
    (&head[4..8] == b"moov" && &head[12..16] == b"mvhd").then(|| u32::from_be_bytes(head[32..].try_into().unwrap()) as f64 / TICKS as f64)
}
fn there<T>(r: io::Result<T>) -> io::Result<Option<T>> {
    match r {
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        r => r.map(Some),
    }
}
pub fn repair(dir: &Path, id: &str) -> io::Result<Option<(f64, u64, Track)>> {
    let damaged = || io::Error::other("its index is damaged");
    let Some(idx) = there(fs::read(dir.join(format!("{id}.idx"))))? else { return Ok(None) };
    if idx.len() < 20 || idx[..20].iter().all(|b| *b == 0) {
        return Ok(None);
    }
    let word = |o: usize| u32::from_be_bytes(idx[o..o + 4].try_into().unwrap());
    let (w, h, ns, np) = (word(4), word(8), word(12) as usize, word(16) as usize);
    if word(0) != 0x5043_4958 || !(4..=1000).contains(&ns) || !(1..=1000).contains(&np) {
        return Err(damaged());
    }
    if idx.len() < 20 + ns + np {
        return Ok(None);
    }
    let t = Track { w, h, sps: idx[20..20 + ns].to_vec(), pps: idx[20 + ns..20 + ns + np].to_vec() };
    let Some(mut f) = there(OpenOptions::new().read(true).write(true).open(dir.join(format!("{id}.part"))))? else { return Ok(None) };
    let len = f.metadata()?.len();
    let (mut s, mut pos) = (Vec::<Sample>::new(), HEAD);
    for e in idx[20 + ns + np..].as_chunks::<12>().0 {
        let v = u32::from_be_bytes(e[..4].try_into().unwrap());
        let x = Sample { size: v & 0x7fff_ffff, key: v >> 31 == 1, at: u64::from_be_bytes(e[4..].try_into().unwrap()) };
        if x.size < 5 || pos + x.size as u64 > len || s.last().is_some_and(|l| x.at < l.at) {
            break;
        }
        pos += x.size as u64;
        s.push(x);
    }
    if s.is_empty() {
        return Ok(None);
    }
    let (mut end, mut right, mut failed) = (s.len(), 0, 0);
    for i in (0..s.len()).rev() {
        pos -= s[i].size as u64;
        let mut b = [0u8; 4];
        let read = f.seek(SeekFrom::Start(pos)).and_then(|_| f.read_exact(&mut b));
        if read.is_ok() && u32::from_be_bytes(b) == s[i].size - 4 {
            right += 1;
            if right == LOOK {
                break;
            }
            continue;
        }
        (end, right) = (i, 0);
        if let Err(e) = read {
            failed += 1;
            if failed == BAD_READS || i == 0 {
                return Err(e);
            }
        }
    }
    s.truncate(end);
    if s.is_empty() {
        return Err(damaged());
    }
    let (secs, size) = close(dir, id, &t, &s, &mut f)?;
    Ok(Some((secs, size, t)))
}

pub fn live_init(t: &Track) -> Vec<u8> {
    let none = [
        bx(b"stts", &[&u32s(&[0, 0])]),
        bx(b"stsc", &[&u32s(&[0, 0])]),
        bx(b"stsz", &[&u32s(&[0, 0, 0])]),
        bx(b"stco", &[&u32s(&[0, 0])]),
    ]
    .concat();
    [ftyp(), moov(t, 0, &none, true)].concat()
}
pub fn live_segment(seq: u32, frames: &[(&[u8], bool, u64)], end: u64) -> Vec<u8> {
    let start = frames[0].2;
    let mut run = vec![];
    for (i, f) in frames.iter().enumerate() {
        let next = frames.get(i + 1).map_or(end, |n| n.2);
        let flags: u32 = if f.1 { 0x0200_0000 } else { 0x0101_0000 };
        run.extend([next.saturating_sub(f.2).max(1) as u32, f.0.len() as u32 + 4, flags]);
    }
    let build = |off: u32| {
        let trun = bx(b"trun", &[&u32s(&[0x701, frames.len() as u32, off]), &u32s(&run)]);
        let tfdt = bx(b"tfdt", &[&u32s(&[0x0100_0000]), &start.to_be_bytes()]);
        let traf = bx(b"traf", &[&bx(b"tfhd", &[&u32s(&[0x2_0000, 1])]), &tfdt, &trun]);
        bx(b"moof", &[&bx(b"mfhd", &[&u32s(&[0, seq])]), &traf])
    };
    let mut out = build(build(0).len() as u32 + 8);
    out.extend((frames.iter().map(|f| f.0.len() as u32 + 4).sum::<u32>() + 8).to_be_bytes());
    out.extend(b"mdat");
    for f in frames {
        out.extend((f.0.len() as u32).to_be_bytes());
        out.extend(f.0);
    }
    out
}
