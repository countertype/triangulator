//! The fast path uses translated coordinates. Near cancellation, evaluate
//! the determinant on the original binary64 inputs without rounding

type Point = [f64; 2];

// Allow for rounding in the coordinate differences, products and sums.
// This deliberately exceeds the first-stage error bounds for both signs
// in Shewchuk (1997). Subnormal results go straight to the exact test
const FILTER: f64 = 1e-14;

// A rounded sign near a tie could flip the same diagonal back and forth.
// The caller supplies a positively oriented triangle so a positive sign
// means the fourth vertex is strictly inside its circumcircle
#[inline(always)]
pub(super) fn inside<const GRID: bool>(a: Point, b: Point, c: Point, d: Point) -> bool {
    let (ax, ay) = (a[0] - d[0], a[1] - d[1]);
    let (bx, by) = (b[0] - d[0], b[1] - d[1]);
    let (cx, cy) = (c[0] - d[0], c[1] - d[1]);
    let aa = ax * ax + ay * ay;
    let bb = bx * bx + by * by;
    let cc = cx * cx + cy * cy;
    let det = aa * (bx * cy - by * cx) + bb * (cx * ay - cy * ax) + cc * (ax * by - ay * bx);
    // For integer differences bounded by R = 4096, even the sum of the
    // absolute terms is at most 12 R^4 < 2^53
    if GRID {
        return det > 0.;
    }
    // The squared sum of lifts bounds the sum of absolute determinant
    // terms. It also avoids a second evaluation of the cross products
    let sum = aa + bb + cc;
    // A product may overflow before cancellation even if the scaled
    // error bound remains finite
    if det.is_finite() && det.abs() > FILTER * sum * sum && det.abs() >= f64::MIN_POSITIVE {
        det > 0.
    } else {
        exact_circle([a, b, c, d])
    }
}

#[inline]
pub(super) fn turn(a: Point, b: Point, c: Point) -> i8 {
    let l = (b[0] - a[0]) * (c[1] - a[1]);
    let r = (b[1] - a[1]) * (c[0] - a[0]);
    let det = l - r;
    if det.abs() > FILTER * (l.abs() + r.abs()) && det.abs() >= f64::MIN_POSITIVE {
        if det > 0. {
            1
        } else {
            -1
        }
    } else {
        exact_turn([a, b, c])
    }
}

// In units of 2^-1074 a finite double occupies at most 2098 bits.
// 132 base-2^64 digits hold a sum of 48 products of four such integers.
// Wide signed digits let us defer all carries until the final sign test
struct Sum([i128; 132]);

impl Sum {
    fn add<const N: usize>(&mut self, factors: [f64; N], mut negative: bool) {
        let mut words = [1u64, 0, 0, 0];
        let mut shift = 0;
        for (k, x) in factors.into_iter().enumerate() {
            let bits = x.to_bits();
            let exponent = ((bits >> 52) & 2047) as usize;
            let fraction = bits & ((1 << 52) - 1);
            let mantissa = fraction | (((exponent != 0) as u64) << 52);
            if mantissa == 0 {
                return;
            }
            negative ^= bits >> 63 != 0;
            shift += exponent.saturating_sub(1);
            let mut carry = 0;
            for word in &mut words[..=k] {
                let product = (*word as u128) * (mantissa as u128) + carry;
                *word = product as u64;
                carry = product >> 64;
            }
        }
        let sign = if negative { -1 } else { 1 };
        for (k, word) in words[..N].iter().enumerate() {
            let value = (*word as u128) << (shift % 64);
            let i = shift / 64 + k;
            self.0[i] += sign * value as u64 as i128;
            self.0[i + 1] += sign * (value >> 64) as i128;
        }
    }

    fn sign(&self) -> i8 {
        let mut carry = 0;
        let mut nonzero = false;
        for &digit in &self.0 {
            let value = digit + carry;
            nonzero |= value as u64 != 0;
            carry = value >> 64;
        }
        if carry < 0 {
            -1
        } else {
            i8::from(nonzero)
        }
    }
}

#[cold]
fn exact_turn(points: [Point; 3]) -> i8 {
    let mut sum = Sum([0; 132]);
    for [a, b] in [[0, 1], [1, 2], [2, 0]] {
        sum.add([points[a][0], points[b][1]], false);
        sum.add([points[a][1], points[b][0]], true);
    }
    sum.sign()
}

// Expand the last column of the determinant with rows (x, y, x²+y², 1).
// Cyclic permutations of the remaining three rows preserve their sign
#[cold]
fn exact_circle(points: [Point; 4]) -> bool {
    let mut sum = Sum([0; 132]);
    for start in 0..4 {
        let mut rows = [points[start], points[(start + 1) % 4], points[(start + 2) % 4]];
        for _ in 0..3 {
            let [a, b, c] = rows;
            for z in c {
                sum.add([a[0], b[1], z, z], start % 2 != 0);
                sum.add([a[1], b[0], z, z], start % 2 == 0);
            }
            rows.rotate_left(1);
        }
    }
    sum.sign() > 0
}

#[cfg(test)]
#[path = "../../tests/unit/predicates.rs"]
mod tests;
