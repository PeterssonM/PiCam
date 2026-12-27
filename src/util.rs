use std::fs::{self, File};
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};

fn clock(id: libc::clockid_t) -> f64 {
    let mut ts = libc::timespec { tv_sec: 0, tv_nsec: 0 };
    unsafe { libc::clock_gettime(id, &mut ts) };
    ts.tv_sec as f64 + ts.tv_nsec as f64 / 1e9
}
pub fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}
pub fn uptime() -> f64 {
    clock(libc::CLOCK_BOOTTIME)
}
pub fn unix_ms() -> i64 {
    (clock(libc::CLOCK_REALTIME) * 1000.0) as i64
}
pub fn data_dir() -> PathBuf {
    std::env::var("PICAM_DATA").unwrap_or_else(|_| "/var/lib/picam".into()).into()
}
pub fn run_dir() -> PathBuf {
    std::env::var("PICAM_RUN").unwrap_or_else(|_| "/run/picam".into()).into()
}
pub fn sync_dir(dir: &Path) {
    if let Ok(d) = File::open(dir) {
        let _ = d.sync_all();
    }
}
pub fn write_atomic(path: &Path, bytes: &[u8]) -> io::Result<()> {
    replace(path, bytes)?;
    sync_dir(path.parent().unwrap_or(Path::new(".")));
    Ok(())
}
pub fn replace(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let mut name = path.file_name().unwrap_or_default().to_os_string();
    name.push(".new");
    let tmp = path.with_file_name(name);
    let mut f = File::create(&tmp)?;
    f.write_all(bytes)?;
    f.sync_all()?;
    fs::rename(&tmp, path)
}
pub fn append_limited(path: &Path, old: &Path, limit: u64, line: &str) -> io::Result<()> {
    if fs::metadata(path).is_ok_and(|m| m.len() > limit) {
        File::open(path)?.sync_all()?;
        fs::rename(path, old)?;
        sync_dir(path.parent().unwrap_or(Path::new(".")));
    }
    let mut f = fs::OpenOptions::new().create(true).read(true).append(true).open(path)?;
    let mut last = *b"\n";
    if f.seek(SeekFrom::End(-1)).is_ok() {
        f.read_exact(&mut last)?;
    }
    let start = if last[0] == b'\n' { "" } else { "\n" };
    f.write_all(format!("{start}{line}\n").as_bytes())?;
    f.sync_data()
}
pub fn write_with_backup(path: &Path, bytes: &[u8]) -> io::Result<()> {
    if let Ok(old) = fs::read(path) {
        if serde_json::from_slice::<serde_json::Value>(&old).is_ok() {
            write_atomic(&backup_path(path), &old)?;
        }
    }
    write_atomic(path, bytes)
}
pub fn backup_path(path: &Path) -> PathBuf {
    let mut n = path.file_name().unwrap_or_default().to_os_string();
    n.push(".bak");
    path.with_file_name(n)
}
pub fn read_json<T: serde::de::DeserializeOwned>(path: &Path) -> Option<T> {
    for p in [path.to_path_buf(), backup_path(path)] {
        if let Ok(b) = fs::read(&p) {
            if let Ok(v) = serde_json::from_slice(&b) {
                return Some(v);
            }
        }
    }
    None
}
pub fn disk(path: &Path) -> Option<(u64, u64)> {
    use std::os::unix::ffi::OsStrExt;
    let c = std::ffi::CString::new(path.as_os_str().as_bytes()).ok()?;
    let mut s: libc::statvfs = unsafe { std::mem::zeroed() };
    let known = unsafe { libc::statvfs(c.as_ptr(), &mut s) } == 0 && s.f_blocks > 0;
    known.then(|| (s.f_bavail as u64 * s.f_frsize as u64, s.f_blocks as u64 * s.f_frsize as u64))
}
pub const OLD_ID: usize = 18;
pub fn random_hex(bytes: usize) -> String {
    let mut b = vec![0u8; bytes];
    getrandom::fill(&mut b).expect("no random source");
    b.iter().map(|x| format!("{x:02x}")).collect()
}
pub fn valid_id(id: &str) -> bool {
    let b = id.as_bytes();
    matches!(b.len(), OLD_ID | 20)
        && b[6] == b'-'
        && matches!(b[b.len() - 1], b'v' | b'p')
        && b[..6].iter().chain(&b[7..b.len() - 1]).all(u8::is_ascii_digit)
}
pub fn notify(msg: &str) {
    if let Ok(p) = std::env::var("NOTIFY_SOCKET") {
        if let Ok(s) = std::os::unix::net::UnixDatagram::unbound() {
            if let Some(name) = p.strip_prefix('@') {
                use std::os::linux::net::SocketAddrExt;
                if let Ok(a) = std::os::unix::net::SocketAddr::from_abstract_name(name) {
                    let _ = s.send_to_addr(msg.as_bytes(), &a);
                }
            } else {
                let _ = s.send_to(msg.as_bytes(), p);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ids() {
        assert!(valid_id("000001-0000012345v") && valid_id("000001-000000012345p"));
        for bad in ["", "000001-00000012345v", "000001-0000000012345v", "000001-00000001234vv", "../../etc/passwd", "000001-0000012345x", "000001/0000012345v", "000001-000001234\u{e9}"] {
            assert!(!valid_id(bad), "{bad}");
        }
    }
    #[test]
    fn free_space_is_known_or_not() {
        assert!(disk(&std::env::temp_dir()).is_some_and(|d| d.1 > 0));
        assert_eq!(disk(Path::new("/not/there")), None);
    }
    #[test]
    fn a_log_stays_small_and_loses_nothing_new() {
        let d = std::env::temp_dir().join(format!("picam-u-{}", random_hex(4)));
        fs::create_dir_all(&d).unwrap();
        let (p, old) = (d.join("e.jsonl"), d.join("e.old.jsonl"));
        for n in 0..5000 {
            append_limited(&p, &old, 4000, &format!("{{\"n\":{n}}}")).unwrap();
            let size = |f: &Path| fs::metadata(f).map_or(0, |m| m.len());
            assert!(size(&p) < 4020 && size(&old) < 4020);
        }
        let all: Vec<i64> = [&old, &p].iter().flat_map(|f| fs::read_to_string(f).unwrap().lines().map(|l| serde_json::from_str::<serde_json::Value>(l).unwrap()["n"].as_i64().unwrap()).collect::<Vec<_>>()).collect();
        assert!(all.len() > 300 && all.windows(2).all(|w| w[1] == w[0] + 1) && all.last() == Some(&4999));
        fs::write(&p, "{\"n\":1}\n{\"n\":").unwrap();
        append_limited(&p, &old, 4000, "{\"n\":2}").unwrap();
        assert_eq!(fs::read_to_string(&p).unwrap(), "{\"n\":1}\n{\"n\":\n{\"n\":2}\n");
        fs::remove_dir_all(d).unwrap();
    }
    #[test]
    fn broken_json_falls_back() {
        let d = std::env::temp_dir().join(format!("picam-u-{}", random_hex(4)));
        fs::create_dir_all(&d).unwrap();
        let p = d.join("a.json");
        write_with_backup(&p, b"1").unwrap();
        write_with_backup(&p, b"2").unwrap();
        assert_eq!(read_json::<i32>(&p), Some(2));
        fs::write(&p, b"{\"half").unwrap();
        assert_eq!(read_json::<i32>(&p), Some(1));
        write_with_backup(&p, b"3").unwrap();
        fs::write(&p, b"").unwrap();
        assert_eq!(read_json::<i32>(&p), Some(1));
        fs::remove_dir_all(d).unwrap();
    }
}
