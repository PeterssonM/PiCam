use crate::library::Session;
use crate::util::*;
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

fn vc(args: &[&str]) -> Option<String> {
    let o = Command::new("vcgencmd").args(args).output().ok()?;
    Some(String::from_utf8_lossy(&o.stdout).trim().split_once('=')?.1.to_string())
}
#[derive(Default)]
pub struct Meter {
    cpu: Option<(u64, u64)>,
    low: bool,
    seen: bool,
    looked: bool,
    pub dips: u32,
    last_dip: Option<f64>,
}
impl Meter {
    pub fn read(&mut self) -> (Value, bool) {
        let t = uptime();
        let temp = fs::read_to_string("/sys/class/thermal/thermal_zone0/temp").ok().and_then(|s| s.trim().parse::<f64>().ok()).map(|x| x / 1000.0);
        let thr = vc(&["get_throttled"]).and_then(|s| u32::from_str_radix(s.strip_prefix("0x")?, 16).ok());
        let mhz = vc(&["measure_clock", "arm"]).and_then(|s| s.parse::<f64>().ok()).map(|x| (x / 1e6).round());
        let volt = vc(&["measure_volts", "core"]).and_then(|s| s.trim_end_matches('V').parse::<f64>().ok());
        let cpu = fs::read_to_string("/proc/stat").ok().and_then(|s| {
            let v: Vec<u64> = s.lines().next()?.split_whitespace().skip(1).take(8).filter_map(|x| x.parse().ok()).collect();
            let all: u64 = v.iter().sum();
            Some((all - v.get(3)? - v.get(4)?, all))
        });
        let load = self.cpu.zip(cpu).filter(|(a, b)| b.1 > a.1).map(|(a, b)| (1000.0 * (b.0.saturating_sub(a.0)) as f64 / (b.1 - a.1) as f64).round() / 10.0);
        self.cpu = cpu;
        let mem = fs::read_to_string("/proc/meminfo").unwrap_or_default();
        let mb = |k: &str| mem.lines().find_map(|l| l.strip_prefix(k)?.split_whitespace().next()?.parse::<u64>().ok()).map(|x| x / 1024);
        let bits = thr.unwrap_or(0);
        let (low, remembered) = (bits & 1 != 0, bits & 0x10000 != 0);
        let new = (low && !self.low) || (remembered && !self.seen && !low);
        let earlier = new && !low && !self.looked && t > 120.0;
        self.looked = true;
        self.low = low;
        self.seen = remembered;
        if new {
            self.dips += 1;
            self.last_dip = (!earlier).then_some(t);
        }
        (json!({"up": t, "temp": temp, "throttled": thr, "mhz": mhz, "core": volt, "load": load, "mem": mb("MemAvailable:"), "mem_all": mb("MemTotal:"), "dips": self.dips, "dip_up": self.last_dip}), new && !earlier)
    }
}

pub fn history(hours: u64, sessions: &[Session], now: i64) -> Value {
    history_of(&PathBuf::from(std::env::var("PICAM_HEALTH").unwrap_or_else(|_| "/var/lib/picam-health/health.csv".into())), hours, sessions, now)
}
fn history_of(f: &Path, hours: u64, sessions: &[Session], now: i64) -> Value {
    let old = f.with_extension("csv.old");
    let from = now - hours as i64 * 3_600_000;
    let step = (hours as i64 * 3_600_000 / 288).max(300_000);
    let mut out: std::collections::BTreeMap<i64, (i64, f64, u64, u32)> = Default::default();
    let mut last = (String::new(), 0u32);
    for text in [old.as_path(), f].into_iter().filter_map(|p| fs::read_to_string(p).ok()) {
        for l in text.lines().skip(1) {
            let c: Vec<&str> = l.split(',').collect();
            if c.len() < 13 {
                continue;
            }
            let (Ok(up), Ok(temp), Ok(free)) = (c[2].parse::<f64>(), c[3].parse::<f64>(), c[12].parse::<u64>()) else { continue };
            let bits = u32::from_str_radix(c[4].trim_start_matches("0x"), 16).unwrap_or(0);
            let before = if last.0 == c[1] { last.1 } else { 0 };
            last = (c[1].into(), bits);
            let new = bits & !before;
            let power = if bits & 1 != 0 || new & 0x10000 != 0 { 2 } else if bits & 6 != 0 || new & 0x60000 != 0 { 1 } else { 0 };
            let Some(at) = sessions.iter().find(|s| c[1].len() == 8 && s.boot.starts_with(c[1])).and_then(|s| s.offset_ms).map(|o| o + (up * 1000.0) as i64) else { continue };
            if at < from || at > now + 60_000 {
                continue;
            }
            let e = out.entry(at / step).or_insert((at, temp, free, power));
            *e = (at, e.1.max(temp), free, e.3.max(power));
        }
    }
    json!({"from": from, "to": now, "step": step, "rows": out.values().collect::<Vec<_>>()})
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn history_uses_session_times() {
        let f = std::env::temp_dir().join(format!("picam-h-{}.csv", random_hex(4)));
        fs::write(&f, "head\nx,aaaaaaaa,120,64.5,0x70000,7,6,1,0,0,0,8,26979,0\nx,aaaaaaaa,420,61.0,0x70000,7,6,1,0,0,0,8,26900,0\nx,bbbbbbbb,120,60,0x0,7,6,1,0,0,0,8,100,0\nx,aaaa").unwrap();
        let s = [Session { seq: 1, boot: "aaaaaaaa-1".into(), offset_ms: Some(1_800_000_000_000), ..Default::default() }];
        let v = history_of(&f, 24, &s, 1_800_000_600_000);
        assert_eq!(v["rows"], json!([[1_800_000_120_000i64, 64.5, 26979, 2], [1_800_000_420_000i64, 61.0, 26900, 0]]));
        fs::remove_file(f).unwrap();
    }
    #[test]
    fn the_log_script_keeps_a_month_and_stays_small() {
        use std::os::unix::fs::PermissionsExt;
        let d = std::env::temp_dir().join(format!("picam-h-{}", random_hex(4)));
        fs::create_dir_all(&d).unwrap();
        for (n, t) in [("vcgencmd", "case $1 in measure_temp) echo \"temp=50.5'C\";; *) echo throttled=0x0;; esac"), ("systemctl", "case $1 in show) echo 0;; esac"), ("journalctl", "true")] {
            fs::write(d.join(n), format!("#!/bin/sh\n{t}\n")).unwrap();
            fs::set_permissions(d.join(n), fs::Permissions::from_mode(0o755)).unwrap();
        }
        let run = || {
            let path = format!("{}:{}", d.display(), std::env::var("PATH").unwrap());
            let o = Command::new("sh").arg(concat!(env!("CARGO_MANIFEST_DIR"), "/deploy/picam-health.sh")).env("PATH", path).env("PICAM_HEALTH_DIR", &d).env("PICAM_HEALTH_RUN", &d).output().unwrap();
            assert!(o.status.success(), "{o:?}");
        };
        let (f, old) = (d.join("health.csv"), d.join("health.csv.old"));
        let row = |n: u64| format!("2026-12-28T00:19:52Z,aaaaaaaa,{},67.7,0x20000,699,19244,20500,0,0,0,68,25737,0\n", n * 300);
        let mut text = "time\n".to_string();
        let mut n = 0;
        while text.len() <= 2_000_000 {
            text += &row(n);
            n += 1;
        }
        assert!(n * 300 > 80 * 86_400, "{} days", n * 300 / 86_400);
        fs::write(&f, &text).unwrap();
        fs::write(&old, "older\n").unwrap();
        run();
        assert_eq!(fs::read_to_string(&old).unwrap(), text);
        let new = fs::read_to_string(&f).unwrap();
        assert!(new.starts_with("time,") && new.lines().count() == 2 && new.lines().nth(1).unwrap().split(',').count() == 14, "{new}");
        let s = [Session { seq: 1, boot: "aaaaaaaa-1".into(), offset_ms: Some(1_800_000_000_000), ..Default::default() }];
        let v = history_of(&f, 24 * 30, &s, 1_800_000_000_000 + n as i64 * 300_000);
        assert!(v["rows"].as_array().unwrap().len() >= 287, "{}", v["rows"].as_array().unwrap().len());
        fs::write(&f, format!("{new}2026-12-28T00:2")).unwrap();
        run();
        let t = fs::read_to_string(&f).unwrap();
        assert_eq!(t.lines().filter(|l| l.split(',').count() == 14).count(), 3, "{t}");
        fs::remove_dir_all(d).unwrap();
    }
}
