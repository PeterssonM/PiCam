#[derive(Clone, Debug, PartialEq)]
pub struct Frame {
    pub key: bool,
    pub data: Vec<u8>,
}
#[derive(Default)]
pub struct Splitter {
    buf: Vec<u8>,
    scan: usize,
    synced: bool,
    pub sps: Vec<u8>,
    pub pps: Vec<u8>,
}
impl Splitter {
    pub fn push(&mut self, bytes: &[u8], out: &mut Vec<Frame>) {
        self.buf.extend_from_slice(bytes);
        let mut start = 0;
        while self.scan + 3 <= self.buf.len() {
            let b = &self.buf[self.scan..];
            if b[2] > 1 {
                self.scan += 3;
            } else if b[0] == 0 && b[1] == 0 && b[2] == 1 {
                if self.synced {
                    let mut end = self.scan;
                    while end > start && self.buf[end - 1] == 0 {
                        end -= 1;
                    }
                    let nal = self.buf[start..end].to_vec();
                    self.nal(nal, out);
                }
                self.synced = true;
                self.scan += 3;
                start = self.scan;
            } else {
                self.scan += 1;
            }
        }
        if self.synced {
            self.buf.drain(..start);
            self.scan -= start;
        } else {
            let keep = self.buf.len().min(2);
            self.buf.drain(..self.buf.len() - keep);
            self.scan = 0;
        }
        if self.buf.len() > 8 << 20 {
            *self = Splitter::default();
        }
    }
    fn nal(&mut self, nal: Vec<u8>, out: &mut Vec<Frame>) {
        match nal.first().map(|b| b & 0x1f) {
            Some(7) if nal.len() >= 4 => self.sps = nal,
            Some(8) => self.pps = nal,
            Some(t @ (1 | 5)) => out.push(Frame { key: t == 5, data: nal }),
            _ => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn splits_in_any_chunk_size() {
        let mut s = Vec::new();
        s.extend([9, 9, 0, 0, 0, 1, 0x27, 0x64, 0, 0x28, 0, 0, 0, 1, 0x28, 0xee]);
        s.extend([0, 0, 0, 1, 0x25, 1, 2, 3, 0, 0, 0, 1, 0x21, 4, 0, 0, 3, 5, 0, 0, 1, 0x21, 6, 0, 0, 0, 1]);
        for n in 1..s.len() {
            let mut p = Splitter::default();
            let mut out = vec![];
            for c in s.chunks(n) {
                p.push(c, &mut out);
            }
            assert_eq!(p.sps, [0x27, 0x64, 0, 0x28], "chunk {n}");
            assert_eq!(p.pps, [0x28, 0xee]);
            assert_eq!(out.len(), 3, "chunk {n}");
            assert_eq!(out[0], Frame { key: true, data: vec![0x25, 1, 2, 3] });
            assert_eq!(out[1].data, [0x21, 4, 0, 0, 3, 5]);
            assert_eq!(out[2].data, [0x21, 6]);
        }
    }
}
