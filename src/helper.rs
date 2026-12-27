use crate::util::*;
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Read, Write};
use std::process::Command;

fn run(cmd: &str, args: &[&str]) -> Result<Value, String> {
    let o = Command::new(cmd).args(args).output().map_err(|e| e.to_string())?;
    if o.status.success() { Ok(json!({})) } else { Err(String::from_utf8_lossy(&o.stderr).trim().to_string()) }
}
fn command(q: &Value) -> Result<Value, String> {
    match q["cmd"].as_str().unwrap_or("") {
        "set_clock" => {
            let ms = q["unix_ms"].as_i64().ok_or("no time given")?;
            if !(1_704_000_000_000..4_102_000_000_000).contains(&ms) {
                return Err("that date does not look right".into());
            }
            if std::path::Path::new("/run/systemd/timesync/synchronized").exists() {
                return Ok(json!({"skipped": "internet time is in use"}));
            }
            let ts = libc::timespec { tv_sec: ms / 1000, tv_nsec: (ms % 1000) * 1_000_000 };
            if unsafe { libc::clock_settime(libc::CLOCK_REALTIME, &ts) } != 0 {
                return Err(std::io::Error::last_os_error().to_string());
            }
            Ok(json!({}))
        }
        "reboot" => run("systemctl", &["--no-block", "reboot"]),
        "poweroff" => run("systemctl", &["--no-block", "poweroff"]),
        "network" => crate::network::command(q),
        _ => Err("unknown command".into()),
    }
}
pub fn main() {
    let path = std::env::var("PICAM_HELPER").unwrap_or_else(|_| "/run/picam-helper/helper.sock".into());
    let sock = crate::recorder::listen(path.as_ref());
    notify("READY=1");
    for s in sock.incoming().flatten() {
        let _ = s.set_read_timeout(Some(std::time::Duration::from_secs(5)));
        let mut line = String::new();
        let _ = BufReader::new((&s).take(1 << 16)).read_line(&mut line);
        let v = match serde_json::from_str::<Value>(&line).map_err(|e| e.to_string()).and_then(|q| command(&q)) {
            Ok(v) => json!({"ok": v}),
            Err(e) => json!({"error": e}),
        };
        let _ = (&s).write_all((v.to_string() + "\n").as_bytes());
    }
}
