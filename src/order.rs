const WORDS: [&str; 4] = ["Viewfinder frame", "Motion ", "detected", "stopped"];

pub struct Order {
    next: u64,
    open: bool,
    every: u64,
    votes: Vec<u32>,
}
impl Order {
    pub fn new(every: u32) -> Self {
        Self { next: 0, open: false, every: every.max(1) as u64, votes: vec![0; every.max(1) as usize] }
    }
    pub fn line(&mut self, mut l: &str) -> Vec<(u64, bool)> {
        let mut out = vec![];
        while let Some((at, i)) = WORDS.iter().enumerate().filter_map(|(i, w)| l.find(w).map(|at| (at, i))).min() {
            l = &l[at + WORDS[i].len()..];
            match i {
                0 => self.next += 1,
                1 => self.open = true,
                _ if self.open => {
                    self.open = false;
                    out.push((self.settle(), i == 2));
                }
                _ => {}
            }
        }
        out
    }
    fn settle(&mut self) -> u64 {
        let (n, e) = (self.next, self.every);
        self.votes[(n % e) as usize] += 1;
        let best = (0..e).max_by_key(|r| self.votes[*r as usize]).unwrap_or(0);
        if self.votes[best as usize] < 3 {
            return n;
        }
        let up = (best + e - n % e) % e;
        if up <= e / 2 { n + up } else { n.saturating_sub(e - up) }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn run(every: u32, log: &str) -> Vec<(u64, bool)> {
        let mut o = Order::new(every);
        log.lines().flat_map(|l| o.line(l)).collect()
    }
    #[test]
    fn belongs_to_the_picture_named_next() {
        let log = "ERROR: Device timeout detected\nViewfinder frame 0\nMotion detected\nViewfinder frame 1\nViewfinder frame 2\nMotion stopped\nViewfinder frame 3\n";
        assert_eq!(run(5, log), [(1, true), (3, false)]);
    }
    #[test]
    fn lines_cut_in_two() {
        let log = "Viewfinder frame 0\nFileOutput: output buffer Viewfinder frame 0x1\n0x7f8e size 13148\nMotion FileOutput: output buffer 0x7f size 2\ndetected\nViewfinder frame 2\n";
        assert_eq!(run(5, log), [(2, true)]);
    }
    #[test]
    fn a_late_line_is_put_right() {
        let mut log = String::new();
        for n in 0..60 {
            let say = match n { 4 | 24 | 43 => "Motion detected\n", 14 | 34 | 50 => "Motion stopped\n", _ => "" };
            log += &format!("{say}Viewfinder frame {n}\n");
        }
        assert_eq!(run(5, &log), [(4, true), (14, false), (24, true), (34, false), (44, true), (49, false)]);
    }
}
