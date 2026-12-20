use super::{common, P};
use std::collections::HashMap;

// Validate integral tiles independently with i128 arithmetic. Both orientations
// are allowed, but interior edges must pair after winding normalization
pub(super) fn check(p: &common::Polygon, pts: &[P], t: &[u32]) -> Result<(), &'static str> {
    let n = p.data.len() / 2;
    if t.len() != 3 * (n + 2 * p.holes.len() - 2) {
        return Err("count");
    }
    let mut m = HashMap::new();
    let mut sum = 0i128;
    let diff = |a: P, b: P| ((a.x - b.x) as i128, (a.y - b.y) as i128);
    let cross = |u: (i128, i128), v: (i128, i128)| u.0 * v.1 - u.1 * v.0;
    let sq = |u: (i128, i128)| u.0 * u.0 + u.1 * u.1;
    let key = |p: P| (p.x, p.y);
    for tri in t.chunks_exact(3) {
        let [mut a, mut b, mut c] = [0, 1, 2].map(|i| pts[tri[i] as usize]);
        let turn = cross(diff(b, a), diff(c, a));
        if turn == 0 {
            return Err("zero area");
        }
        if turn < 0 {
            std::mem::swap(&mut a, &mut b)
        }
        sum += turn.abs();
        for _ in 0..3 {
            if m.insert((key(a), key(b)), c).is_some() {
                return Err("duplicate edge");
            }
            if let Some(&d) = m.get(&(key(b), key(a))) {
                let (x, y, z) = (diff(a, d), diff(b, d), diff(c, d));
                if sq(x) * cross(y, z) + sq(y) * cross(z, x) + sq(z) * cross(x, y) > 0 {
                    return Err("in-circle");
                }
            }
            (a, b, c) = (b, c, a);
        }
    }
    if sum as f64 != 2. * p.evenodd {
        return Err("area");
    }
    let xy = |i: usize| (p.data[i * 2] as i32, p.data[i * 2 + 1] as i32);
    let mut start = 0;
    for end in p.holes.iter().map(|&i| i as usize).chain([n]) {
        for i in start..end {
            let (a, b) = (xy(i), xy(if i + 1 == end { start } else { i + 1 }));
            if m.contains_key(&(a, b)) == m.contains_key(&(b, a)) {
                return Err("boundary");
            }
        }
        start = end;
    }
    if m.keys().filter(|&&(a, b)| !m.contains_key(&(b, a))).count() != n {
        return Err("unpaired edge");
    }
    Ok(())
}
