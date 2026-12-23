//! A fan connects one vertex to each nonadjacent edge. Its triangles have
//! disjoint interiors if every turn has the same sign and the rays from
//! the center sweep less than one revolution. Their boundary is then the ring
//!
//! A simple ring with one reflex vertex admits a fan from that vertex.
//! For a convex ring, use the fan to verify simplicity, then cut alternate
//! ears to avoid long, thin triangles. Short rings with more reflex vertices
//! may still admit two fans on opposite sides of a diagonal

#[inline(always)]
pub(crate) fn cross(ax: f64, ay: f64, bx: f64, by: f64) -> f64 {
    ax * by - ay * bx
}

/// Append a triangulation of one ring with at least three vertices. A failed test leaves `out` intact
#[cfg_attr(target_arch = "wasm32", inline(never))]
pub(crate) fn fan(data: &[f64], dim: usize, out: &mut Vec<u32>) -> bool {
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

    single::<true>(data, dim, n, out)
}

// A single fan allows at most one turn against the winding. On long
// rings, stop as soon as both signs have occurred more than once.
#[inline(never)]
pub(crate) fn single<const EARLY: bool>(data: &[f64], dim: usize, n: usize, out: &mut Vec<u32>) -> bool {
    let at = |i: usize| (data[i * dim], data[i * dim + 1]);
    let (mut a, mut b) = (at(n - 2), at(n - 1));
    let (mut left, mut right, mut area) = (0, 0, 0.);
    let (mut last_left, mut last_right) = (0, 0);
    for (i, point) in data.chunks_exact(dim).enumerate() {
        let c = (point[0], point[1]);
        let turn = cross(b.0 - a.0, b.1 - a.1, c.0 - b.0, c.1 - b.1);
        let k = if i == 0 { n - 1 } else { i - 1 };
        if EARLY {
            if !(turn > 0. || turn < 0.) {
                return false;
            }
            if turn > 0. {
                left += 1;
                last_left = k;
            } else {
                right += 1;
                last_right = k;
            }
            if left > 1 && right > 1 {
                return false;
            }
        } else {
            // Short rings count both signs in one pass. A zero or NaN
            // contributes to neither count, so the final sum must equal n.
            left += (turn > 0.) as u32;
            right += (turn < 0.) as u32;
            if turn > 0. { last_left = k; }
            if turn < 0. { last_right = k; }
        }
        area += b.0 * c.1 - c.0 * b.1;
        (a, b) = (b, c);
    }
    if !EARLY && (left + right) as usize != n {
        return false;
    }
    let (count, apex) = if area > 0. { (right, last_right) } else { (left, last_left) };
    count <= 1 && area != 0. && area.is_finite() && finish(&at, n, apex, count, area, out)
}

/// Check the fan from vertex `v` of the contour of `n` vertices that `at` gives, and if it is right add its
/// triangles to `out`: the fan itself if `against` is 1, or ears cut off all around if it is 0 and the
/// contour is convex
#[inline(always)]
fn finish(at: &impl Fn(usize) -> (f64, f64), n: usize, v: usize, against: u32, area: f64, out: &mut Vec<u32>) -> bool {
    // around the contour from the vertex after v to the one before it
    let (vx, vy) = at(v);
    let i = if v + 1 < n { v + 1 } else { 0 };
    let (fx, fy) = (at(i).0 - vx, at(i).1 - vy); // to the first of them
    let (mut px, mut py, mut past_half) = (fx, fy, false);
    for j in 2..n {
        let i = if v + j < n { v + j } else { v + j - n };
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
    // Each round removes every second vertex. The survivors are exactly the
    // multiples of the next stride, so their indices need no scratch buffer
    let mut step = 1;
    while 2 * step < n {
        let mut a = 0;
        while a + step < n {
            let b = a + 2 * step;
            out.extend_from_slice(&[a as u32, (a + step) as u32, if b < n { b as u32 } else { 0 }]);
            a = b;
        }
        step *= 2;
    }
    true
}

/// The most vertices for a fan around a reflex vertex or a split into two fans
pub(crate) const SPLIT: usize = 12;

// A WASM word holds the turn directions for up to 32 vertices. Using the
// same routine across these sizes leaves both sweeps uncompiled on convex input
pub(crate) const SHORT: std::ops::RangeInclusive<usize> =
    if cfg!(target_arch = "wasm32") { 5..=32 } else { 7..=12 };

/// Try a fan on packed xy pairs and consider a split for 7–12 vertices
#[cfg_attr(target_arch = "wasm32", inline(never))]
pub(crate) fn short_ring(data: &[f64], out: &mut Vec<u32>, convex: &mut bool) -> bool {
    let n = data.len() / 2;
    debug_assert!(SHORT.contains(&n));
    let at = |i: usize| (data[2 * i], data[2 * i + 1]);
    let (mut a, mut b) = (at(n - 2), at(n - 1));
    let (mut bits, mut area) = (0usize, 0.);
    for (i, c) in data.chunks_exact(2).enumerate() {
        let turn = cross(b.0 - a.0, b.1 - a.1, c[0] - b.0, c[1] - b.1);
        if turn == 0. || !turn.is_finite() {
            return false;
        }
        bits |= ((turn < 0.) as usize) << i;
        area += b.0 * c[1] - b.1 * c[0];
        (a, b) = (b, (c[0], c[1]));
    }
    if area == 0. || !area.is_finite() {
        return false;
    }

    // The first turn was at the last vertex. Rotate it into place and
    // keep only turns against the winding of the ring
    bits = bits >> 1 | ((bits & 1) << (n - 1));
    if area < 0. {
        bits ^= usize::MAX >> (usize::BITS as usize - n);
    }
    // At most four reflex vertices can participate in this split, one on
    // each open arc and two at the endpoints of the diagonal
    match bits.count_ones() {
        0 => {
            // Consistent turns alone also admit stars. Only a verified fan
            // can use the convex index pattern
            *convex = finish(&at, n, 0, 0, area, out);
            return *convex;
        }
        // Longer rings come here only to be checked for convexity
        _ if n > SPLIT => return false,
        1 => return finish(&at, n, bits.trailing_zeros() as usize, 1, area, out),
        2..=4 if n >= 7 => (),
        _ => return false,
    }

    split(data, bits, area, out)
}

#[cfg_attr(target_arch = "wasm32", inline(never))]
fn split(data: &[f64], bits: usize, area: f64, out: &mut Vec<u32>) -> bool {
    let n = data.len() / 2;
    let at = |i: usize| (data[2 * i], data[2 * i + 1]);
    // Opposite vertices divide the ring as evenly as possible. With even
    // n the second half of the walk would repeat the same diagonals
    let sign = area.signum();
    let span = n / 2;
    let count = if 2 * span == n { span } else { n };
    'diagonals: for i in 0..count {
        let j = if i + span < n { i + span } else { i + span - n };
        let (a, b) = (i.min(j), i.max(j));

        // The diagonal can change the turns at its endpoints. Allow one
        // inward corner on each open arc, which becomes its fan center
        let inner = bits & ((1 << b) - (2 << a));
        let outer = bits & !((2 << b) - (1 << a));
        // Clearing the lowest set bit must leave each mask empty
        if (inner & inner.wrapping_sub(1)) | (outer & outer.wrapping_sub(1)) != 0 {
            continue;
        }
        let (x, y) = at(a);
        let (dx, dy) = ((at(b).0 - x) * sign, (at(b).1 - y) * sign);
        let side = |i| {
            let (u, v) = at(i);
            cross(u - x, v - y, dx, dy)
        };
        // Strict separation keeps the two fans from overlapping
        if !(a + 1..b).all(|i| side(i) > 0.) || !(0..a).all(|i| side(i) < 0.) || !(b + 1..n).all(|i| side(i) < 0.) {
            continue;
        }

        let len = out.len();
        out.reserve(3 * (n - 2));
        for (start, end, corners) in [(a, b, inner), (b, a, outer)] {
            // Without an interior reflex vertex, prefer a reflex endpoint
            let center = if corners != 0 {
                corners.trailing_zeros() as usize
            } else if bits & (1 << start) != 0 || bits & (1 << end) == 0 {
                start
            } else {
                end
            };
            let next = |i| if i == end { start } else if i + 1 == n { 0 } else { i + 1 };
            let (x, y) = at(center);
            let mut i = next(center);
            let (fx, fy) = (at(i).0 - x, at(i).1 - y);
            let (mut px, mut py, mut prev_sq, mut past_half) = (fx, fy, fx * fx + fy * fy, false);
            loop {
                let j = next(i);
                if j == center {
                    break;
                }
                let (qx, qy) = (at(j).0 - x, at(j).1 - y);
                let sq = qx * qx + qy * qy;
                let round = cross(fx, fy, qx, qy) * sign;
                // Compare twice the area with the squared spoke lengths so the
                // cutoff is independent of scale. If either fan is too thin or
                // wraps around its center, discard both before the next diagonal
                if !(cross(px, py, qx, qy) * sign > (prev_sq + sq) / 128.) || (past_half && round >= 0.) {
                    out.truncate(len);
                    continue 'diagonals;
                }
                past_half |= round <= 0.;
                let (u, v) = if sign > 0. { (i, j) } else { (j, i) };
                out.extend_from_slice(&[center as u32, u as u32, v as u32]);
                (px, py, prev_sq, i) = (qx, qy, sq, j);
            }
        }
        return true;
    }
    false
}
