use serde::{Deserialize, Serialize};

pub struct Preset {
    pub id: &'static str,
    pub w: u32,
    pub h: u32,
    pub fps: u32,
    pub bitrate: u32,
}
pub const PRESETS: &[Preset] = &[
    Preset { id: "whole", w: 1640, h: 1232, fps: 30, bitrate: 4_500_000 },
    Preset { id: "wide", w: 1296, h: 972, fps: 25, bitrate: 2_500_000 },
    Preset { id: "wide_light", w: 1296, h: 972, fps: 15, bitrate: 1_500_000 },
    Preset { id: "wide_smooth", w: 1296, h: 972, fps: 30, bitrate: 3_000_000 },
    Preset { id: "full_hd", w: 1920, h: 1080, fps: 30, bitrate: 5_000_000 },
    Preset { id: "hd", w: 1280, h: 720, fps: 40, bitrate: 3_000_000 },
    Preset { id: "fast", w: 640, h: 480, fps: 60, bitrate: 1_500_000 },
];

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Recording {
    pub mode: String,
    pub stop_mode: String,
    pub still_secs: u32,
    pub fixed_secs: u32,
    pub max_clip_secs: u32,
    pub pre_secs: u32,
    pub photo_every_secs: u32,
    pub continuous: bool,
    pub arm_delay_secs: u32,
}
impl Default for Recording {
    fn default() -> Self {
        Self {
            mode: "video".into(),
            stop_mode: "still".into(),
            still_secs: 10,
            fixed_secs: 60,
            max_clip_secs: 300,
            pre_secs: 5,
            photo_every_secs: 0,
            continuous: false,
            arm_delay_secs: 30,
        }
    }
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Camera {
    pub preset: String,
    pub quality: String,
    pub brightness: f64,
    pub contrast: f64,
    pub saturation: f64,
    pub sharpness: f64,
    pub ev: f64,
    pub exposure: String,
    pub metering: String,
    pub awb: String,
    pub denoise: String,
    pub flicker: String,
    pub dark: bool,
    pub text: bool,
    pub hflip: bool,
    pub vflip: bool,
    pub zoom: f64,
    pub zoom_x: f64,
    pub zoom_y: f64,
}
impl Default for Camera {
    fn default() -> Self {
        Self {
            preset: "whole".into(),
            dark: true,
            text: true,
            quality: "medium".into(),
            brightness: 0.0,
            contrast: 1.0,
            saturation: 1.0,
            sharpness: 1.0,
            ev: 0.0,
            exposure: "normal".into(),
            metering: "centre".into(),
            awb: "auto".into(),
            denoise: "auto".into(),
            flicker: "50hz".into(),
            hflip: false,
            vflip: false,
            zoom: 1.0,
            zoom_x: 0.5,
            zoom_y: 0.5,
        }
    }
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Motion {
    pub level: String,
    pub difference_m: f64,
    pub difference_c: f64,
    pub region_threshold: f64,
    pub frame_period: u32,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}
impl Default for Motion {
    fn default() -> Self {
        Self {
            level: "medium".into(),
            difference_m: 0.1,
            difference_c: 10.0,
            region_threshold: 0.005,
            frame_period: 5,
            x: 0.0,
            y: 0.0,
            w: 1.0,
            h: 1.0,
        }
    }
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct System {
    pub led: bool,
    pub min_free_mb: u64,
}
impl Default for System {
    fn default() -> Self {
        Self { led: true, min_free_mb: 1500 }
    }
}
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Settings {
    pub recording: Recording,
    pub camera: Camera,
    pub motion: Motion,
    pub system: System,
}

fn one_of(name: &str, v: &str, allowed: &[&str]) -> Result<(), String> {
    if allowed.contains(&v) { Ok(()) } else { Err(format!("{name}: \"{v}\" is not a valid choice")) }
}
fn range(name: &str, v: f64, lo: f64, hi: f64) -> Result<(), String> {
    if v.is_finite() && v >= lo && v <= hi { Ok(()) } else { Err(format!("{name} must be between {lo} and {hi}")) }
}

impl Settings {
    pub fn check(&self) -> Result<(), String> {
        let (r, c, m, s) = (&self.recording, &self.camera, &self.motion, &self.system);
        one_of("mode", &r.mode, &["video", "photo", "both"])?;
        one_of("stop_mode", &r.stop_mode, &["still", "fixed"])?;
        range("still_secs", r.still_secs as f64, 2.0, 120.0)?;
        range("fixed_secs", r.fixed_secs as f64, 5.0, 1800.0)?;
        range("max_clip_secs", r.max_clip_secs as f64, 30.0, 1800.0)?;
        range("pre_secs", r.pre_secs as f64, 0.0, 10.0)?;
        range("photo_every_secs", r.photo_every_secs as f64, 0.0, 600.0)?;
        range("arm_delay_secs", r.arm_delay_secs as f64, 0.0, 600.0)?;
        one_of("preset", &c.preset, &PRESETS.iter().map(|p| p.id).collect::<Vec<_>>())?;
        one_of("quality", &c.quality, &["low", "medium", "high"])?;
        range("brightness", c.brightness, -1.0, 1.0)?;
        range("contrast", c.contrast, 0.0, 4.0)?;
        range("saturation", c.saturation, 0.0, 4.0)?;
        range("sharpness", c.sharpness, 0.0, 4.0)?;
        range("ev", c.ev, -3.0, 3.0)?;
        one_of("exposure", &c.exposure, &["normal", "sport"])?;
        one_of("metering", &c.metering, &["centre", "spot", "average"])?;
        one_of("awb", &c.awb, &["auto", "incandescent", "tungsten", "fluorescent", "indoor", "daylight", "cloudy"])?;
        one_of("denoise", &c.denoise, &["auto", "off", "cdn_off", "cdn_fast"])?;
        one_of("flicker", &c.flicker, &["off", "50hz", "60hz"])?;
        range("zoom", c.zoom, 1.0, 4.0)?;
        range("zoom_x", c.zoom_x, 0.0, 1.0)?;
        range("zoom_y", c.zoom_y, 0.0, 1.0)?;
        one_of("level", &m.level, &["low", "medium", "high", "custom"])?;
        range("difference_m", m.difference_m, 0.0, 1.0)?;
        range("difference_c", m.difference_c, 1.0, 100.0)?;
        range("region_threshold", m.region_threshold, 0.0005, 0.5)?;
        range("frame_period", m.frame_period as f64, 1.0, 30.0)?;
        range("x", m.x, 0.0, 0.95)?;
        range("y", m.y, 0.0, 0.95)?;
        range("w", m.w, 0.05, 1.0)?;
        range("h", m.h, 0.05, 1.0)?;
        if m.x + m.w > 1.001 || m.y + m.h > 1.001 {
            return Err("the motion area is outside the picture".into());
        }
        range("min_free_mb", s.min_free_mb as f64, 300.0, 10000.0)
    }
    pub fn preset(&self) -> &'static Preset {
        PRESETS.iter().find(|p| p.id == self.camera.preset).unwrap_or(&PRESETS[0])
    }
    pub fn bitrate(&self) -> u32 {
        let b = self.preset().bitrate;
        match self.camera.quality.as_str() {
            "low" => b * 6 / 10,
            "high" => b * 18 / 10,
            _ => b,
        }
    }
    fn picture_args(&self) -> Vec<String> {
        let c = &self.camera;
        let mut a: Vec<String> = Vec::new();
        for (k, v) in [
            ("--brightness", c.brightness),
            ("--contrast", c.contrast),
            ("--saturation", c.saturation),
            ("--sharpness", c.sharpness),
            ("--ev", c.ev),
        ] {
            a.push(k.into());
            a.push(format!("{v:.3}"));
        }
        for (k, v) in [("--exposure", &c.exposure), ("--metering", &c.metering), ("--awb", &c.awb), ("--denoise", &c.denoise)] {
            a.push(k.into());
            a.push(v.clone());
        }
        match c.flicker.as_str() {
            "50hz" => a.extend(["--flicker-period".into(), "10000us".into()]),
            "60hz" => a.extend(["--flicker-period".into(), "8333us".into()]),
            _ => {}
        }
        if c.hflip {
            a.push("--hflip".into());
        }
        if c.vflip {
            a.push("--vflip".into());
        }
        if c.zoom > 1.001 {
            let s = 1.0 / c.zoom;
            let x = (c.zoom_x - s / 2.0).clamp(0.0, 1.0 - s);
            let y = (c.zoom_y - s / 2.0).clamp(0.0, 1.0 - s);
            a.extend(["--roi".into(), format!("{x:.4},{y:.4},{s:.4},{s:.4}")]);
        }
        a
    }
    pub fn slows(&self) -> bool {
        self.camera.dark && self.preset().fps == 30 && self.camera.exposure == "normal"
    }
    pub fn video_args(&self, motion_file: &str, tuning: Option<&str>, libs: Option<&str>) -> Vec<String> {
        let p = self.preset();
        let (rate, key) = if self.slows() { (0, 15) } else { (p.fps, p.fps) };
        let mut a: Vec<String> = ["-v", "2", "-n", "-t", "0", "--codec", "h264", "--profile", "high", "--level", "4.2", "--inline", "--flush"]
            .iter()
            .map(|s| s.to_string())
            .collect();
        for (k, v) in [
            ("--width", p.w.to_string()),
            ("--height", p.h.to_string()),
            ("--framerate", rate.to_string()),
            ("--intra", key.to_string()),
            ("--bitrate", self.bitrate().to_string()),
            ("--lores-width", "128".into()),
            ("--lores-height", "96".into()),
            ("--post-process-file", motion_file.into()),
        ] {
            a.push(k.into());
            a.push(v);
        }
        a.extend(self.picture_args());
        a.extend(tuning.into_iter().flat_map(|t| ["--tuning-file".to_string(), t.into()]));
        a.extend(libs.into_iter().flat_map(|l| ["--post-process-libs".to_string(), l.into()]));
        a.extend(["-o".into(), "-".into()]);
        a
    }
    pub fn photo_args(&self, out: &str, tuning: Option<&str>, text: Option<(&str, &str)>) -> Vec<String> {
        let (look, rate) = if self.camera.dark { ("1500", "0") } else { ("800", "30") };
        let mut a: Vec<String> = ["-n", "-t", look, "--framerate", rate, "-q", "92", "-o", out].iter().map(|s| s.to_string()).collect();
        a.extend(self.picture_args());
        a.extend(tuning.into_iter().flat_map(|t| ["--tuning-file".to_string(), t.into()]));
        a.extend(text.into_iter().flat_map(|(f, l)| ["--post-process-file".to_string(), f.into(), "--post-process-libs".into(), l.into()]));
        a
    }
    fn motion_values(&self) -> (f64, f64, f64, u32) {
        let m = &self.motion;
        match m.level.as_str() {
            "low" => (0.15, 16.0, 0.02, 5),
            "medium" => (0.1, 10.0, 0.005, 5),
            "high" => (0.07, 7.0, 0.002, 4),
            _ => (m.difference_m, m.difference_c, m.region_threshold, m.frame_period),
        }
    }
    pub fn looks_every(&self) -> u32 {
        self.motion_values().3
    }
    pub fn motion_json(&self, clock: Option<&str>) -> String {
        let m = &self.motion;
        let (dm, dc, rt, fp) = self.motion_values();
        let mut v = serde_json::json!({ "motion_detect": {
            "roi_x": m.x, "roi_y": m.y, "roi_width": m.w.min(1.0 - m.x), "roi_height": m.h.min(1.0 - m.y),
            "difference_m": dm, "difference_c": dc, "region_threshold": rt, "frame_period": fp,
            "hskip": 1, "vskip": 1, "verbose": 1 } });
        if let Some(c) = clock {
            v["picam_text"] = text_json(c, self.slows(), true);
        }
        v.to_string()
    }
    pub fn camera_differs(&self, new: &Settings) -> bool {
        self.camera != new.camera || self.motion != new.motion
    }
}

pub fn text_json(clock: &str, night: bool, video: bool) -> serde_json::Value {
    serde_json::json!({ "clock": clock, "night": night, "video": video })
}
pub fn tuning(original: &str, photo: bool) -> Option<String> {
    let mut s = original.to_string();
    let mut put = |after: &[&str], open: char, close: char, new: &str| -> Option<()> {
        let mut at = 0;
        for a in after {
            at += s[at..].find(a)? + a.len();
        }
        let from = at + s[at..].find(open)?;
        let to = from + s[from..].find(close)?;
        s.replace_range(from..=to, new);
        Some(())
    };
    let normal = ["\"exposure_modes\"", "\"normal\""];
    put(&[normal[0], normal[1], "\"shutter\":"], '[', ']', if photo { "[ 100, 10000, 33333, 100000, 300000 ]" } else { "[ 100, 10000, 33333, 33333, 100000 ]" })?;
    put(&[normal[0], normal[1], "\"gain\":"], '[', ']', "[ 1.0, 2.0, 4.0, 10.66, 10.66 ]")?;
    if !photo {
        put(&["\"constraint_modes\"", "\"normal\"", "\"y_target\":"], '[', ']', "[ 0, 0.5, 7, 0.5, 10, 0.094, 13, 0.088, 17, 0.086, 22, 0.08, 150, 0.5, 1000, 0.5 ]")?;
        put(&["\"constraint_modes\"", "\"shadows\"", "\"y_target\":", "\"y_target\":"], '[', ']', "[ 0, 0.16, 7, 0.16, 10, 0.06, 13, 0.056, 17, 0.055, 22, 0.045, 70, 0.145, 1000, 0.165, 10000, 0.17 ]")?;
    }
    put(&["\"rpi.sdn\":"], '{', '}', "{ \"deviation\": 4.0, \"strength\": 0.85 }")?;
    serde_json::from_str::<serde_json::Value>(&s).ok()?;
    Some(s)
}

#[cfg(test)]
mod tests {
    #[test]
    fn tuning_changes_only_what_it_should() {
        let old = r#"{ "a": [ { "rpi.sdn": { } }, { "rpi.agc": { "channels": [ { "exposure_modes": { "normal": { "shutter": [ 1, 2 ], "gain": [ 1.0, 2.0 ] }, "short": { "shutter": [ 7 ], "gain": [ 1.0 ] } }, "constraint_modes": { "normal": [ { "y_target": [ 0, 0.5 ] } ], "shadows": [ { "y_target": [ 0, 0.3 ] } ] }, "y_target": [ 0, 0.16 ] }, { "exposure_modes": { "normal": { "shutter": [ 8 ], "gain": [ 9.0 ] } } } ] } } ] }"#;
        let v: serde_json::Value = serde_json::from_str(&tuning(old, false).unwrap()).unwrap();
        let c = &v["a"][1]["rpi.agc"]["channels"];
        assert_eq!(c[0]["exposure_modes"]["normal"]["shutter"][4], 100000);
        assert_eq!(c[0]["exposure_modes"]["short"]["shutter"][0], 7);
        assert_eq!(c[1]["exposure_modes"]["normal"]["shutter"][0], 8);
        assert_eq!((&c[0]["constraint_modes"]["normal"][0]["y_target"][2], &c[0]["y_target"][2], c[0]["constraint_modes"]["shadows"][0]["y_target"].as_array().unwrap().len()), (&7.into(), &7.into(), 2));
        let goal = |t: &serde_json::Value, lux: f64| {
            let v: Vec<f64> = t.as_array().unwrap().iter().map(|x| x.as_f64().unwrap()).collect();
            let i = (0..v.len() - 2).step_by(2).find(|i| lux <= v[i + 2]).unwrap();
            v[i + 1] + (v[i + 3] - v[i + 1]) * (lux - v[i]) / (v[i + 2] - v[i])
        };
        let needs = |lux: f64| goal(&c[0]["y_target"], lux) / 0.16 * 22.7e6 / lux;
        assert!((22..900).all(|l| needs(l as f64) < 320e3), "30 a second down to 22 lux");
        assert!((1..=7).all(|l| needs(l as f64) > 1066e3), "10 a second from 7 lux");
        assert!((7..22).all(|l| needs(l as f64) > needs(l as f64 + 1.0)), "less light, longer pictures");
        assert_eq!(v["a"][0]["rpi.sdn"]["strength"], 0.85);
        assert!(tuning("{}", true).is_none());
    }
    #[test]
    fn slows_only_where_the_library_can() {
        let mut s = Settings::default();
        let rate = |s: &Settings| { let a = s.video_args("m", None, None); a[a.iter().position(|x| x == "--framerate").unwrap() + 1].clone() };
        assert_eq!(rate(&s), "0");
        s.camera.exposure = "sport".into();
        assert_eq!(rate(&s), "30");
        s = Settings::default();
        s.camera.preset = "hd".into();
        assert_eq!(rate(&s), "40");
        s = Settings::default();
        s.camera.dark = false;
        assert_eq!(rate(&s), "30");
    }
    #[test]
    fn text_comes_after_movement() {
        let s = Settings::default();
        let j = s.motion_json(Some("/run/picam/clock"));
        assert!(j.find("motion_detect").unwrap() < j.find("picam_text").unwrap());
        assert!(!s.motion_json(None).contains("picam_text"));
        assert!(s.video_args("m", None, Some("/l")).windows(2).any(|w| w == ["--post-process-libs", "/l"]));
        assert!(!s.video_args("m", None, None).contains(&"--post-process-libs".to_string()));
    }
    use super::*;
    #[test]
    fn defaults_are_valid_and_old_files_still_load() {
        Settings::default().check().unwrap();
        let s: Settings = serde_json::from_str(r#"{"recording":{"still_secs":20},"unknown":1}"#).unwrap();
        assert_eq!(s.recording.still_secs, 20);
        assert_eq!(s.camera, Camera::default());
    }
    #[test]
    fn bad_values_are_refused() {
        let mut s = Settings::default();
        s.camera.preset = "8k".into();
        assert!(s.check().is_err());
        let mut s = Settings::default();
        s.camera.brightness = f64::NAN;
        assert!(s.check().is_err());
        let mut s = Settings::default();
        s.motion.x = 0.8;
        assert!(s.check().is_err());
        let mut s = Settings::default();
        s.camera.awb = "auto; reboot".into();
        assert!(s.check().is_err());
    }
}
