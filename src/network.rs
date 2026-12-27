use crate::util::*;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::fs;
use std::io::Write;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

pub const ADDRESS: &str = "10.42.0.1";

#[derive(Clone, Debug, Serialize, Deserialize)]
struct Wifi {
    name: String,
    password: String,
    #[serde(default = "six")]
    channel: u32,
}
fn six() -> u32 {
    6
}
fn file() -> PathBuf {
    std::env::var("PICAM_WIFI").unwrap_or_else(|_| "/var/lib/picam-net/wifi.json".into()).into()
}
fn secret(n: usize) -> String {
    const SET: &[u8; 32] = b"abcdefghjkmnpqrstuvwxyz23456789A";
    let mut b = vec![0u8; n];
    getrandom::fill(&mut b).expect("no random source");
    b.iter().map(|x| SET[(x & 31) as usize] as char).collect()
}
fn check(name: &str, password: &str) -> Result<(), String> {
    let plain = |s: &str| s.bytes().all(|b| (0x20..0x7f).contains(&b)) && s.trim() == s;
    if name.is_empty() || name.len() > 32 || !plain(name) {
        return Err("The Wi-Fi name needs 1 to 32 ordinary letters, digits or signs.".into());
    }
    if password.len() < 16 || password.len() > 63 || !plain(password) {
        return Err("The Wi-Fi password needs 16 to 63 ordinary letters, digits or signs.".into());
    }
    Ok(())
}
fn save(w: &Wifi) -> Result<(), String> {
    let f = file();
    let dir = f.parent().unwrap();
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let _ = fs::set_permissions(dir, fs::Permissions::from_mode(0o700));
    write_with_backup(&f, &serde_json::to_vec(w).unwrap()).map_err(|e| e.to_string())
}
fn load() -> Result<Wifi, String> {
    if let Some(w) = read_json::<Wifi>(&file()).filter(|w| check(&w.name, &w.password).is_ok()) {
        return Ok(w);
    }
    let w = Wifi { name: format!("LN-{}", secret(5).to_uppercase()), password: [secret(5), secret(5), secret(5), secret(5), secret(5)].join("-"), channel: six() };
    save(&w)?;
    Ok(w)
}
fn hostapd(w: &Wifi) -> String {
    format!(
        "interface=wlan0\ndriver=nl80211\nssid={}\ncountry_code=SE\nieee80211d=1\nhw_mode=g\nchannel={}\nieee80211n=1\nht_capab=[SHORT-GI-20]\nwmm_enabled=1\n\
         auth_algs=1\nwpa=2\nrsn_pairwise=CCMP\nwpa_key_mgmt=WPA-PSK\nwpa_passphrase={}\nwps_state=0\nap_isolate=1\nmax_num_sta=4\nwpa_group_rekey=3600\nlogger_syslog=-1\nlogger_stdout=-1\nlogger_stdout_level=2\n",
        w.name, w.channel, w.password
    )
}
const DHCP: &str = "interface=wlan0\nbind-dynamic\nexcept-interface=lo\nport=0\ndhcp-range=10.42.0.10,10.42.0.50,255.255.255.0,12h\ndhcp-option=3\ndhcp-option=6\ndhcp-leasefile=/run/picam-wifi/leases\nno-ping\n";
const FIREWALL: &str = "table inet picam\ndelete table inet picam\ntable inet picam {
  set open { type inet_service; flags timeout; }
  set home { type inet_service; flags timeout; }
  chain input { type filter hook input priority -10; policy accept;
    iifname \"lo\" accept
    iifname != \"wlan0\" tcp dport { 80, 443 } tcp dport != @home drop
    iifname != \"wlan0\" accept
    meta nfproto ipv6 drop
    ct state established,related accept
    udp sport 68 udp dport 67 accept
    ip daddr != 10.42.0.1 drop
    tcp dport { 80, 443 } accept
    tcp dport @open accept
    icmp type echo-request limit rate 5/second accept
    drop
  }
  chain forward { type filter hook forward priority -10; policy drop; }
}\n";
fn run(cmd: &str, args: &[&str], input: &str) -> Result<String, String> {
    let mut c = Command::new(cmd).args(args).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(|e| format!("{cmd}: {e}"))?;
    let _ = c.stdin.take().unwrap().write_all(input.as_bytes());
    let o = c.wait_with_output().map_err(|e| e.to_string())?;
    if o.status.success() { Ok(String::from_utf8_lossy(&o.stdout).into()) } else { Err(format!("{cmd}: {}", String::from_utf8_lossy(&o.stderr).trim())) }
}
pub fn prepare() -> Result<(), String> {
    let _ = fs::write("/proc/sys/net/ipv4/ip_forward", "0");
    let open: Vec<_> = ["open", "home"].into_iter().filter(|s| is_open(s)).collect();
    run("nft", &["-f", "-"], FIREWALL)?;
    open.into_iter().for_each(|s| drop(switch(s, true)));
    let w = load()?;
    let dir = Path::new("/run/picam-wifi");
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    for (n, text) in [("hostapd.conf", hostapd(&w)), ("dhcp.conf", DHCP.into())] {
        let p = dir.join(n);
        fs::write(&p, "").and_then(|_| fs::set_permissions(&p, fs::Permissions::from_mode(0o600))).and_then(|_| fs::write(&p, text)).map_err(|e| e.to_string())?;
    }
    let _ = fs::write("/proc/sys/net/ipv6/conf/wlan0/disable_ipv6", "1");
    let _ = run("iw", &["reg", "set", "SE"], "");
    run("ip", &["addr", "replace", &format!("{ADDRESS}/24"), "dev", "wlan0"], "")?;
    let _ = run("iw", &["dev", "wlan0", "set", "power_save", "off"], "");
    Ok(())
}
pub fn firewall() -> Result<(), String> {
    if run("nft", &["list", "table", "inet", "picam"], "").is_ok() {
        return Ok(());
    }
    run("nft", &["-f", "-"], FIREWALL).map(|_| ())
}
fn restart_soon(secs: u64) {
    std::thread::sleep(std::time::Duration::from_secs(secs));
    let _ = run("systemctl", &["restart", "picam-wifi"], "");
}
fn phones() -> usize {
    run("iw", &["dev", "wlan0", "station", "dump"], "").map_or(0, |s| s.matches("Station ").count())
}
fn is_open(set: &str) -> bool {
    run("nft", &["list", "set", "inet", "picam", set], "").is_ok_and(|s| s.contains("expires"))
}
fn switch(set: &str, on: bool) -> Result<(), String> {
    run("nft", &["flush", "set", "inet", "picam", set], "")?;
    if on {
        let ports = if set == "open" { "{ 22 timeout 3h }" } else { "{ 80 timeout 1h, 443 timeout 1h }" };
        run("nft", &["add", "element", "inet", "picam", set, ports], "")?;
    }
    Ok(())
}
fn escape(s: &str) -> String {
    s.chars().flat_map(|c| if "\\;,\":".contains(c) { vec!['\\', c] } else { vec![c] }).collect()
}
fn qr(w: &Wifi) -> Vec<String> {
    let t = format!("WIFI:T:WPA;S:{};P:{};;", escape(&w.name), escape(&w.password));
    let Ok(q) = qrcodegen::QrCode::encode_text(&t, qrcodegen::QrCodeEcc::Medium) else { return vec![] };
    (0..q.size()).map(|y| (0..q.size()).map(|x| if q.get_module(x, y) { '1' } else { '0' }).collect()).collect()
}
pub fn command(q: &Value) -> Result<Value, String> {
    match q["action"].as_str().unwrap_or("") {
        "get" => {
            let w = load()?;
            let on = run("systemctl", &["is-active", "picam-wifi"], "").is_ok();
            let cable = fs::read_to_string("/sys/class/net/eth0/carrier").is_ok_and(|s| s.trim() == "1");
            Ok(json!({"on": on, "name": w.name, "password": w.password, "address": ADDRESS, "channel": w.channel, "phones": phones(), "ssh": is_open("open"), "home": is_open("home"), "cable": cable, "qr": qr(&w)}))
        }
        "set" => {
            let (n, p) = (q["name"].as_str().unwrap_or("").to_string(), q["password"].as_str().unwrap_or("").to_string());
            check(&n, &p)?;
            let old = load()?;
            let channel = q["channel"].as_u64().map_or(old.channel, |c| c as u32);
            if ![1, 6, 11].contains(&channel) {
                return Err("Choose channel 1, 6 or 11.".into());
            }
            save(&Wifi { name: n, password: p, channel })?;
            std::thread::spawn(|| restart_soon(2));
            Ok(json!({}))
        }
        "ssh" => switch("open", q["on"] == true).map(|_| json!({})),
        "home" => switch("home", q["on"] == true).map(|_| json!({})),
        _ => Err("unknown action".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn wifi_values_cannot_add_settings() {
        assert!(check("LN-ABCDE", "abcde-fghjk-mnpqr").is_ok());
        assert!(check("LN\nwpa=0", "abcde-fghjk-mnpqr").is_err());
        assert!(check("LN", "abcde-fghjk-mnpqr\nwpa=0").is_err());
        assert!(check("LN", "short").is_err());
        assert!(secret(25).len() == 25 && secret(25) != secret(25));
        assert_eq!(escape("a;b\\c"), "a\\;b\\\\c");
    }
}
