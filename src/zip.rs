use std::io::{Read, Seek};
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering::SeqCst};
use tokio::io::{AsyncReadExt, AsyncWrite, AsyncWriteExt};

pub struct Entry {
    pub name: String,
    pub stamp: u32,
    pub path: PathBuf,
    pub size: u64,
}
pub const MOST: u64 = u32::MAX as u64;
const GONE: &str = "This recording was deleted before it could be sent. The others in this zip file are complete. ";

pub fn total(all: &[Entry]) -> u64 {
    22 + all.iter().map(|e| 76 + 2 * e.name.len() as u64 + e.size).sum::<u64>()
}
fn about(e: &Entry, packed: bool, sum: u32, size: u32) -> Vec<u8> {
    let mut v = vec![20, 0, 0, 8, if packed { 8 } else { 0 }, 0];
    v.extend(e.stamp.to_le_bytes());
    for x in [sum, e.size as u32, size, e.name.len() as u32] {
        v.extend(x.to_le_bytes());
    }
    v
}
type Opened = std::io::Result<(std::fs::File, u32)>;
fn read(e: &Entry) -> tokio::task::JoinHandle<Opened> {
    let (path, size) = (e.path.clone(), e.size);
    tokio::task::spawn_blocking(move || {
        let (mut f, mut h, mut b, mut n) = (std::fs::File::open(path)?, crc32fast::Hasher::new(), vec![0; 256 << 10], 0u64);
        loop {
            match f.read(&mut b)? {
                0 => break,
                k => {
                    h.update(&b[..k]);
                    n += k as u64;
                }
            }
        }
        f.rewind()?;
        if n == size { Ok((f, h.finalize())) } else { Err(std::io::Error::other("another size")) }
    })
}
fn gone(e: &Entry) -> (String, bool, Vec<u8>) {
    let name = match e.name.rsplit_once('.') {
        Some((n, x)) if x.len() == 3 => format!("{n}.txt"),
        _ => e.name.clone(),
    };
    let room = e.size as usize;
    if room < GONE.len() + 14 {
        return (name, false, GONE.bytes().cycle().take(room).collect());
    }
    let text = GONE.len() + (room - GONE.len()) % 5;
    (name, true, format!("{GONE:text$}").into())
}
async fn fill<W: AsyncWrite + Unpin>(w: &mut W, text: &[u8], room: u64) -> std::io::Result<()> {
    let n = text.len() as u16;
    w.write_all(&[&[0], &n.to_le_bytes()[..], &(!n).to_le_bytes(), text].concat()).await?;
    let (empty, mut left) = ([0, 0, 0, 255, 255].repeat(8 << 10), room as usize - text.len() - 10);
    while left > 0 {
        let k = left.min(empty.len());
        w.write_all(&empty[..k]).await?;
        left -= k;
    }
    w.write_all(&[1, 0, 0, 255, 255]).await
}
pub async fn write<W: AsyncWrite + Unpin>(w: &mut W, all: &[Entry], at_file: &AtomicUsize) -> std::io::Result<()> {
    let (mut at, mut list, mut next) = (0u32, vec![], all.first().map(read));
    for (i, e) in all.iter().enumerate() {
        at_file.store(i, SeqCst);
        let got = next.take().unwrap().await?;
        next = all.get(i + 1).map(read);
        let (name, about) = match got {
            Ok((f, sum)) => {
                let about = about(e, false, sum, e.size as u32);
                w.write_all(&[b"PK\x03\x04", &about[..], e.name.as_bytes()].concat()).await?;
                if tokio::io::copy(&mut tokio::fs::File::from_std(f).take(e.size), w).await? != e.size {
                    return Err(std::io::Error::other(format!("{} changed", e.name)));
                }
                (e.name.clone(), about)
            }
            Err(why) => {
                eprintln!("zip: {}: {why}", e.name);
                let (name, packed, text) = gone(e);
                let about = about(e, packed, crc32fast::hash(&text), text.len() as u32);
                w.write_all(&[b"PK\x03\x04", &about[..], name.as_bytes()].concat()).await?;
                if packed { fill(w, &text, e.size).await? } else { w.write_all(&text).await? }
                (name, about)
            }
        };
        list.extend([b"PK\x01\x02\x14\x00", &about[..], &[0; 10], &at.to_le_bytes(), name.as_bytes()].concat());
        at += 30 + name.len() as u32 + e.size as u32;
    }
    let n = (all.len() as u16).to_le_bytes();
    w.write_all(&[&list[..], b"PK\x05\x06\0\0\0\0", &n, &n, &(list.len() as u32).to_le_bytes(), &at.to_le_bytes(), &[0, 0]].concat()).await?;
    w.shutdown().await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn size_is_known_before_even_when_a_file_is_gone() {
        let dir = std::env::temp_dir().join(format!("picam-zip-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let sizes = [("a.jpg", 5usize), ("long name å.mp4", 300_000), ("empty", 0), ("b.mp4", 70), ("c.mp4", 81), ("d.mp4", 82), ("e.mp4", 83), ("f.mp4", 84), ("g.mp4", 85)];
        let all: Vec<Entry> = sizes
            .iter()
            .map(|(n, size)| {
                let path = dir.join(size.to_string());
                std::fs::write(&path, vec![7u8; *size]).unwrap();
                Entry { name: n.to_string(), stamp: 0x5b9b_a000, path, size: *size as u64 }
            })
            .collect();
        let made = || async {
            let mut out = vec![];
            write(&mut out, &all, &AtomicUsize::new(0)).await.unwrap();
            assert_eq!(out.len() as u64, total(&all));
            out
        };
        assert!(!made().await.windows(GONE.len()).any(|x| x == GONE.as_bytes()));
        std::fs::write(&all[1].path, b"shorter").unwrap();
        assert_eq!(made().await.windows(GONE.len()).filter(|x| *x == GONE.as_bytes()).count(), 1);
        std::fs::remove_dir_all(dir).unwrap();
        assert!(made().await.windows(15).any(|x| x == "long name å.txt".as_bytes().split_at(15).0));
    }
}
