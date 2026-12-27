use crate::settings::Recording;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Trigger {
    Motion,
    Manual,
    Continuous,
}
impl Trigger {
    pub fn name(self) -> &'static str {
        match self {
            Trigger::Motion => "motion",
            Trigger::Manual => "manual",
            Trigger::Continuous => "continuous",
        }
    }
}
#[derive(Clone, Debug, PartialEq)]
pub enum Act {
    Start { trigger: Trigger, pre: f64 },
    Stop,
    Photo,
}
pub struct Engine {
    pub paused: bool,
    pub off_since: f64,
    pub off_until: f64,
    pub armed_at: f64,
    pub manual: bool,
    pub test_until: f64,
    pub moving: bool,
    last_move: f64,
    episode: bool,
    last_photo: f64,
    fixed_until: f64,
    rec: Option<(f64, Trigger)>,
}
impl Engine {
    pub fn new(armed_at: f64) -> Self {
        Self {
            paused: false,
            off_since: 0.0,
            off_until: 0.0,
            armed_at,
            manual: false,
            test_until: 0.0,
            moving: false,
            last_move: f64::MIN,
            episode: false,
            last_photo: f64::MIN,
            fixed_until: f64::MIN,
            rec: None,
        }
    }
    pub fn recording(&self) -> Option<(f64, Trigger)> {
        self.rec
    }
    pub fn armed(&self, t: f64) -> bool {
        !self.paused && t >= self.armed_at && t >= self.test_until
    }
    pub fn guard(&mut self, on: bool, t: f64, secs: f64) {
        self.paused = !on;
        if on {
            self.armed_at = self.armed_at.min(t);
            (self.off_since, self.off_until) = (0.0, 0.0);
        } else {
            self.off_since = t;
            self.off_until = if secs > 0.0 { t + secs } else { 0.0 };
        }
    }
    pub fn guard_due(&mut self, t: f64) -> bool {
        let due = self.paused && self.off_until > 0.0 && t >= self.off_until;
        if due {
            self.guard(true, t, 0.0);
        }
        due
    }
    pub fn test(&mut self, on: bool, t: f64) {
        self.test_until = if on { t + 600.0 } else { self.test_until.min(t) };
    }
    pub fn motion(&mut self, on: bool, t: f64) {
        if on || self.moving {
            self.last_move = t;
        }
        self.moving = on;
    }
    pub fn camera_gone(&mut self) -> bool {
        self.moving = false;
        self.rec.take().is_some()
    }
    pub fn frame(&mut self, t: f64, key: bool, r: &Recording) -> Vec<Act> {
        let mut acts = vec![];
        if self.moving {
            self.last_move = t;
        }
        let armed = self.armed(t);
        let active = armed && (self.moving || t - self.last_move < r.still_secs as f64) && self.last_move >= self.armed_at.max(self.test_until);
        if active && (r.mode != "video") {
            let every = r.photo_every_secs as f64;
            if !self.episode || (every > 0.0 && self.moving && t - self.last_photo >= every) {
                acts.push(Act::Photo);
                self.last_photo = t;
            }
        }
        if active && !self.episode && r.stop_mode == "fixed" {
            self.fixed_until = t + r.fixed_secs as f64;
        }
        self.episode = active;
        let by_motion = r.mode != "photo"
            && armed
            && if r.stop_mode == "fixed" {
                let running = self.rec.is_some_and(|x| x.1 == Trigger::Motion);
                if self.moving && active && t >= self.fixed_until && (key || !running) {
                    self.fixed_until = t + r.fixed_secs as f64;
                    if running {
                        self.rec = None;
                        acts.push(Act::Stop);
                    }
                }
                t < self.fixed_until || (running && self.moving && active)
            } else {
                active
            };
        let want = if self.manual {
            Some(Trigger::Manual)
        } else if by_motion {
            Some(Trigger::Motion)
        } else if r.continuous && armed {
            Some(Trigger::Continuous)
        } else {
            None
        };
        match (self.rec, want) {
            (None, Some(trigger)) => {
                acts.push(Act::Start { trigger, pre: if trigger == Trigger::Motion { r.pre_secs as f64 } else { 0.0 } });
                self.rec = Some((t, trigger));
            }
            (Some(_), None) => {
                acts.push(Act::Stop);
                self.rec = None;
            }
            (Some((since, old)), Some(new))
                if key && (t - since >= r.max_clip_secs as f64 || (old == Trigger::Continuous && new != old) || (new == Trigger::Continuous && old != new)) =>
            {
                acts.push(Act::Stop);
                acts.push(Act::Start { trigger: new, pre: 0.0 });
                self.rec = Some((t, new));
            }
            _ => {}
        }
        acts
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn run(e: &mut Engine, r: &Recording, from: f64, to: f64, motion: &[(f64, bool)]) -> Vec<(f64, Act)> {
        let mut out = vec![];
        let mut m = motion.iter().peekable();
        for i in (from * 10.0) as i64..(to * 10.0) as i64 {
            let t = i as f64 / 10.0;
            while m.peek().is_some_and(|x| x.0 <= t) {
                let x = m.next().unwrap();
                e.motion(x.1, t);
            }
            out.extend(e.frame(t, i % 10 == 0, r).into_iter().map(|a| (t, a)));
        }
        out
    }
    const M: Act = Act::Start { trigger: Trigger::Motion, pre: 5.0 };
    #[test]
    fn flickering_motion_gives_one_clip() {
        let mut e = Engine::new(0.0);
        let m = [(10.0, true), (12.0, false), (12.5, true), (13.0, false), (20.0, true), (21.0, false)];
        assert_eq!(run(&mut e, &Recording::default(), 0.0, 60.0, &m), [(10.0, M), (31.0, Act::Stop)]);
    }
    #[test]
    fn long_motion_is_split_without_gap() {
        let r = Recording { max_clip_secs: 30, ..Default::default() };
        let a = run(&mut Engine::new(0.0), &r, 0.0, 100.0, &[(5.0, true), (70.0, false)]);
        let next = Act::Start { trigger: Trigger::Motion, pre: 0.0 };
        assert_eq!(a, [(5.0, M), (35.0, Act::Stop), (35.0, next.clone()), (65.0, Act::Stop), (65.0, next), (80.0, Act::Stop)]);
    }
    #[test]
    fn fixed_time() {
        let r = Recording { stop_mode: "fixed".into(), fixed_secs: 20, ..Default::default() };
        let a = run(&mut Engine::new(0.0), &r, 0.0, 100.0, &[(5.0, true), (6.0, false)]);
        assert_eq!(a, [(5.0, M), (25.0, Act::Stop)]);
        let a = run(&mut Engine::new(0.0), &r, 0.0, 100.0, &[(5.0, true), (30.0, false)]);
        assert_eq!(a.iter().filter(|x| matches!(x.1, Act::Start { .. })).count(), 2);
        assert_eq!(a.last().unwrap(), &(45.0, Act::Stop));
    }
    #[test]
    fn fixed_time_sees_a_short_movement() {
        let r = Recording { stop_mode: "fixed".into(), fixed_secs: 10, ..Default::default() };
        let starts = |m: &[(f64, bool)]| run(&mut Engine::new(0.0), &r, 0.0, 60.0, m).iter().filter(|x| matches!(x.1, Act::Start { .. })).map(|x| x.0).collect::<Vec<_>>();
        assert_eq!(starts(&[(5.0, true), (6.0, false), (15.2, true), (15.8, false)]), [5.0, 15.2]);
        let a = run(&mut Engine::new(0.0), &r, 0.0, 60.0, &[(5.3, true), (6.0, false), (14.5, true), (15.6, false)]);
        assert_eq!(a, [(5.3, M), (15.6, Act::Stop)], "goes on until the movement ends");
    }
    #[test]
    fn waits_before_arming_and_respects_pause() {
        let mut e = Engine::new(30.0);
        assert_eq!(run(&mut e, &Recording::default(), 0.0, 45.0, &[(5.0, true), (28.0, false)]), []);
        e.paused = true;
        assert_eq!(run(&mut e, &Recording::default(), 45.0, 70.0, &[(50.0, true)]), []);
        e.paused = false;
        assert_eq!(run(&mut e, &Recording::default(), 70.0, 71.0, &[]), [(70.0, M)]);
    }
    #[test]
    fn photos() {
        let r = Recording { mode: "photo".into(), ..Default::default() };
        let m = [(5.0, true), (6.0, false), (8.0, true), (9.0, false), (40.0, true), (41.0, false)];
        assert_eq!(run(&mut Engine::new(0.0), &r, 0.0, 60.0, &m), [(5.0, Act::Photo), (40.0, Act::Photo)]);
        let r = Recording { mode: "photo".into(), photo_every_secs: 2, ..Default::default() };
        assert_eq!(run(&mut Engine::new(0.0), &r, 0.0, 60.0, &[(5.0, true), (10.5, false)]).len(), 3);
        let r = Recording { mode: "both".into(), ..Default::default() };
        assert_eq!(run(&mut Engine::new(0.0), &r, 0.0, 60.0, &m[..2]), [(5.0, Act::Photo), (5.0, M), (16.0, Act::Stop)]);
    }
    #[test]
    fn manual_and_continuous() {
        let mut e = Engine::new(0.0);
        e.paused = true;
        e.manual = true;
        let man = Act::Start { trigger: Trigger::Manual, pre: 0.0 };
        assert_eq!(run(&mut e, &Recording::default(), 0.0, 5.0, &[]), [(0.0, man)]);
        e.manual = false;
        assert_eq!(run(&mut e, &Recording::default(), 5.0, 6.0, &[]), [(5.0, Act::Stop)]);
        let r = Recording { continuous: true, ..Default::default() };
        let a = run(&mut Engine::new(0.0), &r, 0.0, 40.0, &[(5.5, true), (7.0, false)]);
        let trig: Vec<_> = a.iter().filter_map(|x| if let Act::Start { trigger, .. } = x.1 { Some(trigger) } else { None }).collect();
        assert_eq!(trig, [Trigger::Continuous, Trigger::Motion, Trigger::Continuous]);
    }
    #[test]
    fn movement_during_the_test_is_not_recorded_afterwards() {
        let r = Recording::default();
        let mut e = Engine::new(0.0);
        e.test(true, 0.0);
        assert_eq!(run(&mut e, &r, 0.0, 20.0, &[(5.0, true), (18.0, false)]), []);
        e.test(false, 20.0);
        assert_eq!(run(&mut e, &r, 20.0, 40.0, &[]), []);
        assert_eq!(run(&mut e, &r, 40.0, 45.0, &[(42.0, true)]).len(), 1);
        e.test(true, 45.0);
        assert_eq!(run(&mut e, &r, 45.0, 47.0, &[(46.0, true)]), [(45.0, Act::Stop)]);
        e.test(false, 47.0);
        assert!(e.frame(47.1, true, &r).iter().any(|a| matches!(a, Act::Start { .. })), "still moving when the test ends");
    }
    #[test]
    fn test_mode_saves_nothing() {
        let mut e = Engine::new(0.0);
        e.test_until = 100.0;
        assert_eq!(run(&mut e, &Recording::default(), 0.0, 60.0, &[(5.0, true), (9.0, false)]), []);
    }
    #[test]
    fn guard_comes_back() {
        let mut e = Engine::new(0.0);
        e.guard(false, 10.0, 60.0);
        assert!(!e.armed(20.0) && !e.guard_due(69.0));
        assert!(e.guard_due(70.0) && e.armed(70.0) && !e.guard_due(71.0));
        e.guard(false, 80.0, 0.0);
        assert!(!e.guard_due(1e9) && !e.armed(1e9));
    }
}
