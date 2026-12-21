use super::{exact_circle, exact_turn, inside, turn};

#[test]
fn almost_collinear_and_almost_cocircular() {
    for k in 27..=50 {
        let r = 2f64.powi(k);
        // The products in the orientation determinant differ by exactly one
        let (a, b, c) = ([r, r - 1.], [r + 1., r], [0., 0.]);
        assert_eq!(turn(a, b, c), 1);
        assert_eq!(turn(b, a, c), -1);

        // A unit step tangent to this circle adds one to the squared radius
        let (a, b, c) = ([r, 0.], [0., r], [-r, 0.]);
        let outside = [1., -r];
        assert!(!inside::<false>(a, b, c, outside));
        assert!(inside::<false>(b, a, c, outside));
        assert!(!inside::<false>(a, b, c, [0., -r]));
    }
}

#[test]
fn exact_signs_across_exponents() {
    for r in [f64::from_bits(1), 1e-160, 1., 1e160, f64::MAX] {
        let (a, b, c) = ([r, 0.], [0., r], [-r, 0.]);
        assert_eq!(turn(a, b, c), 1);
        assert!(inside::<false>(a, b, c, [0., 0.]));
        assert!(!inside::<false>(a, b, c, [0., -r]));
        assert!(!inside::<false>(a, b, c, [r, -r]));
    }
}

#[test]
fn compare_to_integer_determinants() {
    let mut seed = 71u32;
    let mut draw = || {
        seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
        ((seed >> 12) as i128) - (1 << 19)
    };
    for _ in 0..5000 {
        let points = [(); 4].map(|_| [draw(), draw()]);
        let [a, b, c, d] = points.map(|p| p.map(|x| x as f64));
        let [u, v, w, _] = points.map(|[x, y]| (x - points[3][0], y - points[3][1]));
        let det = |a: (i128, i128), b: (i128, i128)| a.0 * b.1 - a.1 * b.0;
        let norm = |a: (i128, i128)| a.0 * a.0 + a.1 * a.1;
        let value = norm(u) * det(v, w) + norm(v) * det(w, u) + norm(w) * det(u, v);
        assert_eq!(exact_circle([a, b, c, d]), value > 0);
        assert_eq!(inside::<false>(a, b, c, d), value > 0);
        assert_eq!(exact_turn([a, b, d]), det(u, v).signum() as i8);
    }
}

#[test]
fn overflow_before_cancellation() {
    // One negative term overflows in binary64. The exact sum is positive
    let a = [6.333270170046697e76, -1.411733214600064e77];
    let b = [1.5329211936403656e77, -4.4175615969104814e76];
    let c = [1.4026478171066128e77, 2.743192585612104e76];
    let d = [9.420847299414868e76, 7.353385117497295e76];
    assert!(exact_circle([a, b, c, d]));
    assert!(inside::<false>(a, b, c, d));
    assert!(!inside::<false>(b, c, d, a));
}
