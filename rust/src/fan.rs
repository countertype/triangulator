//! Triangulate a contour that turns the same way at every vertex, or at all but one, without looking for
//! ears, and in doing so show that it is simple. Says no to any other contour
//!
//! A fan from vertex v is right when its triangles (v, a, b), over the edges a-b that v isn't on, all turn
//! the same way and together turn less than a full circle around v: then they don't overlap, so the contour
//! is their outline. With one vertex that turns against the contour's orientation, a simple contour is such a
//! fan from that vertex, and the triangles are the answer. With none, it is such a fan from any vertex,
//! which shows it to be convex; then every second vertex is cut off as an ear, and again from what is
//! left, which gives rounder triangles than the fan does

#[inline(always)]
pub(crate) fn cross(ax: f64, ay: f64, bx: f64, by: f64) -> f64 {
    ax * by - ay * bx
}

/// How a contour turns: counted over its vertices one at a time, each with the one before it
#[derive(Clone, Copy, Default)]
pub(crate) struct Turns {
    left: u32,
    right: u32,
    straight: u32,
    last_left: usize,
    last_right: usize,
    area: f64,
}

impl Turns {
    /// Take in the corner a, b, c, where b is vertex `k` of the contour
    #[inline(always)]
    pub(crate) fn corner(&mut self, k: usize, (ax, ay): (f64, f64), (bx, by): (f64, f64), (cx, cy): (f64, f64)) {
        let turn = cross(bx - ax, by - ay, cx - bx, cy - by);
        // (written without branches: which way a corner turns can't be guessed)
        let (is_left, is_right) = (turn > 0.0, turn < 0.0);
        self.left += is_left as u32;
        self.right += is_right as u32;
        self.straight += !(is_left | is_right) as u32;
        self.last_left = if is_left { k } else { self.last_left };
        self.last_right = if is_right { k } else { self.last_right };
        self.area += bx * cy - cx * by;
    }

    /// The vertex to fan from and how many vertices turn against the contour's orientation (0 or 1), if it
    /// can be a fan at all
    #[inline(always)]
    pub(crate) fn apex(&self) -> Option<(usize, u32, f64)> {
        if self.straight != 0 || self.area == 0.0 || !self.area.is_finite() {
            return None;
        }
        let (against, v) = if self.area > 0.0 { (self.right, self.last_right) } else { (self.left, self.last_left) };
        match against {
            0 => Some((0, 0, self.area)),
            1 => Some((v, 1, self.area)),
            _ => None,
        }
    }
}

/// Triangulate the contour of at least 3 vertices in `data` into `out`, which is added to only if the answer
/// is yes. `scratch` is working room
pub(crate) fn fan(data: &[f64], dim: usize, out: &mut Vec<u32>, scratch: &mut Vec<u32>) -> bool {
    let n = data.len() / dim;
    let at = |i: usize| (data[i * dim], data[i * dim + 1]);

    // A triangle is its own fan. Four vertices that all turn the same way can't go around twice, and
    // with one that turns the other way the fan from that one is right; two each way is a bow tie
    if n == 3 {
        let ((x0, y0), (x1, y1), (x2, y2)) = (at(0), at(1), at(2));
        let turn = cross(x1 - x0, y1 - y0, x2 - x0, y2 - y0);
        if turn == 0.0 || !turn.is_finite() {
            return false;
        }
        out.extend_from_slice(&[0, 1, 2]);
        return true;
    }
    if n == 4 {
        let ((x0, y0), (x1, y1), (x2, y2), (x3, y3)) = (at(0), at(1), at(2), at(3));
        let turns = [
            cross(x0 - x3, y0 - y3, x1 - x0, y1 - y0),
            cross(x1 - x0, y1 - y0, x2 - x1, y2 - y1),
            cross(x2 - x1, y2 - y1, x3 - x2, y3 - y2),
            cross(x3 - x2, y3 - y2, x0 - x3, y0 - y3),
        ];
        let lefts = turns.iter().filter(|&&t| t > 0.0).count();
        let rights = turns.iter().filter(|&&t| t < 0.0).count();
        if lefts + rights != 4 || lefts == 2 || !turns.iter().all(|t| t.is_finite()) {
            return false;
        }
        // the one that turns the other way, if there is one
        let odd = if lefts == 1 {
            turns.iter().position(|&t| t > 0.0).unwrap_or(0)
        } else if rights == 1 {
            turns.iter().position(|&t| t < 0.0).unwrap_or(0)
        } else {
            0
        };
        let v = odd as u32;
        out.extend_from_slice(&[v, (v + 1) & 3, (v + 2) & 3, v, (v + 2) & 3, (v + 3) & 3]);
        return true;
    }

    let mut turns = Turns::default();
    let (mut a, mut b) = (at(n - 2), at(n - 1));
    let mut k = n - 1;
    for point in data.chunks_exact(dim) {
        let c = (point[0], point[1]);
        turns.corner(k, a, b, c);
        if turns.straight != 0 || (turns.left > 1 && turns.right > 1) {
            return false;
        }
        (a, b) = (b, c);
        k = if k + 1 < n { k + 1 } else { 0 };
    }
    match turns.apex() {
        Some((v, against, area)) => finish(&at, n, v, against, area, out, scratch),
        None => false,
    }
}

/// Check the fan from vertex `v` of the contour of `n` vertices that `at` gives, and if it is right add its
/// triangles to `out`: the fan itself if `against` is 1, or ears cut off all around if it is 0 and the
/// contour is convex
#[inline(always)]
pub(crate) fn finish(at: &impl Fn(usize) -> (f64, f64), n: usize, v: usize, against: u32, area: f64, out: &mut Vec<u32>, scratch: &mut Vec<u32>) -> bool {
    // around the contour from the vertex after v to the one before it
    let (vx, vy) = at(v);
    let mut i = if v + 1 < n { v + 1 } else { 0 };
    let (fx, fy) = (at(i).0 - vx, at(i).1 - vy); // to the first of them
    let (mut px, mut py, mut past_half) = (fx, fy, false);
    for _ in 2..n {
        i = if i + 1 < n { i + 1 } else { 0 };
        let (qx, qy) = (at(i).0 - vx, at(i).1 - vy);
        // each triangle the contour's way...
        if !(cross(px, py, qx, qy) * area > 0.0) {
            return false;
        }
        // ...and no further around than where they started
        let round = cross(fx, fy, qx, qy) * area;
        if !past_half {
            past_half = !(round > 0.0);
        } else if round > 0.0 || (round == 0.0 && fx * qx + fy * qy > 0.0) {
            return false;
        }
        (px, py) = (qx, qy);
    }

    out.reserve(3 * (n - 2));
    if against == 1 {
        let mut a = if v + 1 < n { v + 1 } else { 0 };
        for _ in 2..n {
            let b = if a + 1 < n { a + 1 } else { 0 };
            out.extend_from_slice(&[v as u32, a as u32, b as u32]);
            a = b;
        }
        return true;
    }
    scratch.clear();
    scratch.extend(0..n as u32);
    let mut length = n;
    while length > 2 {
        let mut kept = 0;
        let mut k = 0;
        while k < length {
            if k + 1 < length {
                out.extend_from_slice(&[scratch[k], scratch[k + 1], scratch[if k + 2 < length { k + 2 } else { 0 }]]);
            }
            scratch[kept] = scratch[k];
            kept += 1;
            k += 2;
        }
        length = kept;
    }
    true
}
