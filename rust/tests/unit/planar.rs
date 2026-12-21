use super::{Planar, SMALL};

#[test]
fn fixed_and_growing_chains_agree() {
    // Feed both compiled loops the same events, including dense ties and
    // fractional points. Reuse the workspace across declines and successes
    let mut sweep = Planar::default();
    let (mut a, mut b) = (Vec::new(), Vec::new());
    let mut seed = 37u32;
    let mut next = || {
        seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
        seed >> 8
    };
    for i in 0..10000 {
        let n = 5 + next() as usize % (SMALL - 4);
        let scale = [1., 0.5, 0.1][i % 3];
        let mut data = Vec::with_capacity(n * 2);
        for j in 0..n {
            if i % 2 == 0 {
                // A simple x-monotone chain closed by a segment underneath
                data.extend([j as f64, if j == 0 || j + 1 == n { 0. } else { (next() % 50 + 1) as f64 * scale }]);
            } else {
                data.extend([(next() % 12) as f64 * scale, (next() % 12) as f64 * scale]);
            }
        }
        let holes: &[u32] = if n >= 6 && i % 4 == 1 { &[3] } else { &[] };
        for nonzero in [false, true] {
            a.clear();
            b.clear();
            let fixed = sweep.sweep::<true>(&data, holes, 2, n, nonzero, &mut a, &mut ()).is_ok();
            let general = sweep.sweep::<false>(&data, holes, 2, n, nonzero, &mut b, &mut ()).is_ok();
            assert_eq!(fixed, general, "case {i}");
            assert_eq!(a, b, "case {i}");
            if i % 2 == 0 {
                assert!(fixed);
            }
        }
    }
}

#[test]
fn convex_walk_matches_general_sweep() {
    let mut sweep = Planar::default();
    for n in 9..=SMALL {
        for scale in [1., -1., 0.0001] {
            let p: Vec<_> = (0..n).map(|i| {
                let angle = std::f64::consts::TAU * ((i + 3) % n) as f64 / n as f64;
                [angle.cos(), scale * angle.sin()]
            }).collect();
            let (mut fast, mut reference) = (vec![], vec![]);
            assert!(super::convex_ring(&p, &mut fast));
            assert!(sweep.sweep::<false>(p.as_flattened(), &[], 2, n, true, &mut reference, &mut ()).is_ok());
            assert_eq!(fast, reference);
        }
    }
}

#[test]
fn convex_walk_rejects_multiple_turns_and_rolls_back() {
    let mut triangles = vec![0, 1, 2];
    let star: Vec<_> = (0..11).map(|i| {
        let angle = std::f64::consts::TAU * (i * 2 % 11) as f64 / 11.;
        [angle.cos(), angle.sin()]
    }).collect();
    assert!(super::convex_prefix(&star));
    assert!(!super::convex_ring(&star, &mut triangles));
    assert_eq!(triangles, [0, 1, 2]);
}

#[test]
fn two_fans_in_both_directions() {
    let mut points = [[0., 0.], [8., 0.], [7., 2.], [8., 4.], [8., 8.], [0., 8.], [1., 6.], [0., 4.]];
    for _ in 0..2 {
        points.reverse();
        for _ in 0..points.len() {
            points.rotate_left(1);
            let data: Vec<_> = points.iter().flatten().copied().collect();
            let mut out = vec![99];
            let mut convex = false;
            assert!(crate::fan::short_ring(&data, &mut out, &mut convex));
            assert!(!convex);
            assert_eq!(out[0], 99);
            assert_eq!(out.len(), 19);
            let mut area = 0.;
            for triangle in out[1..].chunks_exact(3) {
                let [a, b, c] = [0, 1, 2].map(|i| points[triangle[i] as usize]);
                let twice = crate::fan::cross(b[0] - a[0], b[1] - a[1], c[0] - a[0], c[1] - a[1]);
                assert!(twice > 0.);
                area += twice / 2.;
            }
            assert_eq!(area, 60.);
        }
    }
}

#[test]
fn declined_split_preserves_output() {
    let mut out = vec![99];
    for data in [
        [0., 0., 6., 0., 6., 5., 4., 5., 4., 2., 2., 2., 2., 5., 0., 5.],
        [0., 0., 8., 0., 7., 2., 8., 4., 8., 8., 0., 8., 0.001, 7.999, 0., 4.],
    ] {
        let mut convex = false;
        assert!(!crate::fan::short_ring(&data, &mut out, &mut convex));
        assert!(!convex);
        assert_eq!(out, [99]);
    }
}
