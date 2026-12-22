//! Signed integers on the cold crossing path. Little endian base 2^32
//! keeps a limb product plus carry and accumulator within u64. Zero has
//! no limbs and never carries a sign.

use std::cmp::Ordering;
use std::ops::{Mul, Sub};

#[derive(Clone, Default)]
pub(super) struct Int {
    neg: bool,
    words: Vec<u32>,
}

impl Int {
    pub fn one() -> Self {
        Self {
            neg: false,
            words: vec![1],
        }
    }

    pub fn power(x: f64) -> i32 {
        (((x.to_bits() >> 52) & 2047) as i32).max(1) - 1075
    }

    // The common exponent is at most the power of every nonzero input.
    pub fn coordinate(x: f64, scale: i32) -> Self {
        if x == 0. {
            return Self::default();
        }
        let bits = x.to_bits();
        let m = (bits & ((1 << 52) - 1)) | (((x.abs() >= f64::MIN_POSITIVE) as u64) << 52);
        let mut a = Self {
            neg: x < 0.,
            words: vec![m as u32, (m >> 32) as u32],
        };
        a.trim();
        a.shift((Self::power(x) - scale) as usize);
        a
    }

    fn trim(&mut self) {
        while self.words.last() == Some(&0) {
            self.words.pop();
        }
        self.neg &= !self.words.is_empty();
    }

    pub fn sign(&self) -> Ordering {
        if self.neg {
            Ordering::Less
        } else {
            self.words.len().cmp(&0)
        }
    }

    pub fn plus(self, mut other: Self) -> Self {
        if !other.words.is_empty() {
            other.neg = !other.neg;
        }
        &self - &other
    }

    fn magnitude(&self, other: &Self) -> Ordering {
        self.words
            .len()
            .cmp(&other.words.len())
            .then_with(|| self.words.iter().rev().cmp(other.words.iter().rev()))
    }

    fn bits(&self) -> i32 {
        self.words.len() as i32 * 32 - self.words.last().unwrap().leading_zeros() as i32
    }

    fn shift(&mut self, bits: usize) {
        let mut carry = 0;
        for w in &mut self.words {
            let t = ((*w as u64) << (bits % 32)) | carry;
            *w = t as u32;
            carry = t >> 32;
        }
        if carry != 0 {
            self.words.push(carry as u32);
        }
        if bits >= 32 {
            self.words.resize(self.words.len() + bits / 32, 0);
            self.words.rotate_right(bits / 32);
        }
    }

    fn subtract_magnitude(&mut self, other: &Self) {
        let mut borrow = 0;
        for (i, w) in self.words.iter_mut().enumerate() {
            let t = *w as i64 - other.words.get(i).copied().unwrap_or(0) as i64 + borrow;
            *w = t as u32;
            borrow = t >> 32;
        }
        debug_assert_eq!(borrow, 0);
        self.trim();
    }

    // Round self / denominator * 2^scale once, directly onto the binary64
    // grid. With other, choose the opposite bracket if inexact. Shift the dividend or divisor so the quotient fits in 53 bits.
    pub fn rounded(&self, denominator: &Self, scale: i32, other: bool) -> f64 {
        if self.words.is_empty() {
            return 0.;
        }
        let mut a = self.clone();
        let mut b = denominator.clone();
        let mut exp = a.bits() - b.bits();
        if exp >= 0 {
            b.shift(exp as usize);
        } else {
            a.shift((-exp) as usize);
        }
        if a.magnitude(&b).is_lt() {
            exp -= 1;
            a.shift(1);
        }
        // 1 <= a/b < 2. Subnormals have fewer significant bits.
        exp += scale;
        let digits = 53.min(exp + 1075);
        if digits < 0 {
            return f64::from_bits(((self.neg as u64) << 63) | other as u64);
        }
        let mut q = 0u64;
        for _ in 0..digits {
            q <<= 1;
            if !a.magnitude(&b).is_lt() {
                a.subtract_magnitude(&b);
                q |= 1;
            }
            a.shift(1);
        }
        let tail = a.magnitude(&b);
        let up = tail.is_gt() || (tail.is_eq() && q & 1 != 0);
        if !a.words.is_empty() && up != other {
            q += 1;
        }
        let bits = ((self.neg as u64) << 63) | ((((exp + 1022).max(0) as u64) << 52) + q);
        f64::from_bits(bits)
    }
}

impl Sub for &Int {
    type Output = Int;
    fn sub(self, other: Self) -> Int {
        if self.neg != other.neg {
            let mut out = self.clone();
            out.words.resize(self.words.len().max(other.words.len()), 0);
            let mut carry = 0;
            for (i, w) in out.words.iter_mut().enumerate() {
                let t = *w as u64 + other.words.get(i).copied().unwrap_or(0) as u64 + carry;
                *w = t as u32;
                carry = t >> 32;
            }
            if carry != 0 {
                out.words.push(carry as u32);
            }
            out
        } else if self.magnitude(other).is_lt() {
            let mut out = other.clone();
            out.subtract_magnitude(self);
            out.neg = !out.neg;
            out
        } else {
            let mut out = self.clone();
            out.subtract_magnitude(other);
            out
        }
    }
}

impl Mul for &Int {
    type Output = Int;
    fn mul(self, other: Self) -> Int {
        if self.words.is_empty() || other.words.is_empty() {
            return Int::default();
        }
        let mut words = vec![0; self.words.len() + other.words.len()];
        for (i, &a) in self.words.iter().enumerate() {
            let mut carry = 0;
            for (j, &b) in other.words.iter().enumerate() {
                let t = a as u64 * b as u64 + words[i + j] as u64 + carry;
                words[i + j] = t as u32;
                carry = t >> 32;
            }
            words[i + other.words.len()] = carry as u32;
        }
        let mut out = Int {
            neg: self.neg != other.neg,
            words,
        };
        out.trim();
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn coordinate_round_trip() {
        for x in [f64::from_bits(1), f64::MIN_POSITIVE, 0.125, 1., 1e45, f64::MAX] {
            for scale in [-1074, Int::power(x)] {
                for value in [x, -x] {
                    let a = Int::coordinate(value, scale);
                    assert_eq!(a.rounded(&Int::one(), scale, false), value);
                    assert_eq!(a.rounded(&Int::one(), scale, true), value);
                    let square = &a * &a;
                    assert_eq!(square.rounded(&Int::coordinate(x, scale), scale, false), x);
                }
            }
        }
    }

    #[test]
    fn bracketing_and_ties() {
        let one = Int::one();
        let two = one.clone().plus(one.clone());
        let three = two.clone().plus(one.clone());
        assert_eq!(one.rounded(&three, 0, false), 1. / 3.);
        assert_eq!(one.rounded(&three, 0, true), f64::from_bits((1f64 / 3.).to_bits() + 1));
        assert_eq!(one.rounded(&two, -1074, false), 0.);
        assert_eq!(one.rounded(&two, -1074, true), f64::from_bits(1));
        assert_eq!(three.rounded(&two, -1074, false), f64::from_bits(2));
        let high = Int::coordinate(2f64.powi(53), 0);
        assert_eq!(high.clone().plus(one.clone()).rounded(&one, -53, false), 1.);
        assert_eq!(high.plus(three).rounded(&one, -53, false), 1. + 2. * f64::EPSILON);
    }

    #[test]
    fn signed_products_and_differences() {
        let mut state = 42_u32;
        for _ in 0..2000 {
            let mut next = || {
                state = state.wrapping_mul(1664525).wrapping_add(1013904223);
                (state as i32) as i128
            };
            let [a, b, c, d] = [next(), next(), next(), next()];
            let [x, y, u, v] = [a, b, c, d].map(|n| Int::coordinate(n as f64, -52));
            let det = &(&x * &y) - &(&u * &v);
            assert_eq!(det.rounded(&Int::one(), -104, false), (a * b - c * d) as f64);
        }
    }
}
