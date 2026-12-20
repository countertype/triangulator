use triangulator::{Rule, Triangulator};

#[test]
fn touching_rings_across_workspaces() {
    let mut t = Triangulator::new();
    let mut triangles = vec![];
    // A sequence of squares touching at opposite corners. Each shared event
    // closes one region and opens another. Alternate sizes on one workspace
    for count in [32, 33, 2, 64, 31, 3, 32] {
        let holes: Vec<_> = (1..count).map(|i| i * 4).collect();
        let mut reference = None;
        for offset in [0., 0.5, 0.1] {
            let mut data = vec![];
            for i in 0..count {
                let a = i as f64 + offset;
                let b = (i + 1) as f64 + offset;
                for [x, y] in [[a, a], [b, a], [b, b], [a, b]] {
                    data.extend_from_slice(&[x, y, 42.]);
                }
            }
            for rule in [Rule::EvenOdd, Rule::NonZero] {
                assert!(t.planar_only(&data, &holes, 3, rule, &mut triangles));
                assert_eq!(triangles.len(), count as usize * 6);
                assert_eq!(&triangles, reference.get_or_insert_with(|| triangles.clone()));
            }
        }
    }
}

#[test]
fn winding_and_crossing_fallback() {
    let mut t = Triangulator::new();
    let (mut triangles, mut added) = (vec![], vec![]);
    let same = [0., 0., 9., 0., 9., 9., 0., 9., 2., 2., 7., 2., 7., 7., 2., 7.];
    let opposite = [0., 0., 9., 0., 9., 9., 0., 9., 2., 2., 2., 7., 7., 7., 7., 2.];
    assert!(t.planar_only(&same, &[4], 2, Rule::EvenOdd, &mut triangles));
    assert!(!t.planar_only(&same, &[4], 2, Rule::NonZero, &mut triangles));
    assert!(triangles.is_empty());
    assert!(t.planar_only(&opposite, &[4], 2, Rule::NonZero, &mut triangles));
    let bow = [0., 0., 4., 4., 0., 4., 4., 0., 2., 0.];
    for rule in [Rule::EvenOdd, Rule::NonZero] {
        assert!(!t.planar_only(&bow, &[], 2, rule, &mut triangles));
        assert!(t.triangulate(&bow, &[], 2, rule, &mut triangles, &mut added));
        assert_eq!(added, [2., 2.]);
        assert!(triangles.contains(&5));
        assert!(t.triangulate(&same, &[4], 2, rule, &mut triangles, &mut added));
        assert!(added.is_empty());
    }
}

#[test]
fn invalid_stride() {
    let mut t = Triangulator::new();
    for dim in [0, 1, 3] {
        let data = [0.; 10];
        let mut out = vec![0];
        assert!(!t.ring_only(&data, &[], dim, Rule::EvenOdd, &mut out));
        assert!(!t.simple_ring_only(&data, dim, &mut out));
        assert!(out.is_empty());
    }
}

#[test]
fn many_edges_at_one_point() {
    let mut t = Triangulator::new();
    let mut triangles = vec![];
    // Disjoint triangular wedges with one common vertex. The shared event
    // opens all regions, then closes all of them when reflected vertically
    for n in [42, 43, 128, 7] {
        let holes: Vec<_> = (1..n).map(|i| i * 3).collect();
        for y in [-1., 1.] {
            let mut data = vec![];
            for i in (0..n).rev() {
                let x = 2. * i as f64;
                data.extend_from_slice(&[0., 0., x, y, x + 1., y]);
            }
            for rule in [Rule::EvenOdd, Rule::NonZero] {
                assert!(t.planar_only(&data, &holes, 2, rule, &mut triangles));
                assert_eq!(triangles.len(), 3 * n as usize);
                assert!(triangles.chunks_exact(3).all(|tri| tri.iter().all(|i| i / 3 == tri[0] / 3)));
            }
        }
    }
}

/// A coordinate that is not finite, anywhere in the input, makes every path decline with no output:
/// each position of rings that are convex, have reflex vertices, or have a hole, under both rules
#[test]
fn reject_nonfinite_anywhere() {
    let mut t = Triangulator::new();
    let (mut tri, mut added) = (vec![], vec![]);
    // a regular ring of n vertices; `dent` pulls every third vertex inwards so that it is reflex
    let ring = |n: usize, radius: f64, dent: bool| {
        let mut data = Vec::new();
        for k in 0..n {
            let a = std::f64::consts::TAU * k as f64 / n as f64;
            let r = if dent && k % 3 == 1 { 0.4 * radius } else { radius };
            data.extend([r * a.cos(), r * a.sin()]);
        }
        data
    };
    let mut shapes: Vec<(Vec<f64>, Vec<u32>)> = Vec::new();
    for n in [3, 4, 5, 6, 8, 9, 12, 40, 128, 129, 300] {
        shapes.push((ring(n, 10.0, false), vec![]));
        if n >= 6 {
            shapes.push((ring(n, 10.0, true), vec![]));
            // the same ring with a small ring inside it as a hole
            let mut data = ring(n, 10.0, false);
            data.extend(ring(5, 1.0, false));
            shapes.push((data, vec![n as u32]));
        }
    }
    for (data, holes) in &shapes {
        for rule in [Rule::EvenOdd, Rule::NonZero] {
            assert!(t.triangulate(data, holes, 2, rule, &mut tri, &mut added), "the shape itself is valid");
            for bad in [f64::INFINITY, f64::NEG_INFINITY, f64::NAN] {
                // every position for short inputs, a spread of positions for long ones
                let step = (data.len() / 24).max(1);
                for at in (0..data.len()).step_by(step) {
                    let mut broken = data.clone();
                    broken[at] = bad;
                    assert!(!t.triangulate(&broken, holes, 2, rule, &mut tri, &mut added), "{bad} at {at} of {} numbers, {} holes", data.len(), holes.len());
                    assert!(tri.is_empty() && added.is_empty());
                }
            }
        }
    }
}

#[test]
fn reject_nonfinite_before_emitting_a_fan() {
    let mut t = Triangulator::new();
    let (mut tri, mut added) = (vec![], vec![]);
    for bad in [f64::INFINITY, f64::NEG_INFINITY, f64::NAN] {
        for n in [3, 4, 5, 8, 9, 128, 129] {
            let mut data = Vec::new();
            for k in 0..n {
                let a = std::f64::consts::TAU * k as f64 / n as f64;
                data.extend([a.cos(), a.sin()]);
            }
            data[0] = bad;
            assert!(!t.triangulate(&data, &[], 2, Rule::EvenOdd, &mut tri, &mut added));
            assert!(tri.is_empty() && added.is_empty());
        }
    }
}

#[test]
fn crossing_order_after_planar_decline() {
    let mut t = Triangulator::new();
    let (mut indices, mut added, mut reference, mut points) = (vec![], vec![], vec![], vec![]);
    // Alternate workspace sizes, then repeat the closing point to force a fresh sort
    for n in [128, 129, 513, 37] {
        let mut data = vec![];
        for i in 0..n {
            let a = std::f64::consts::TAU * i as f64 / n as f64;
            data.extend([a.sin(), (2. * a + 0.25).sin(), 42.]);
        }
        for closed in [false, true] {
            if closed {
                data.extend_from_within(..3);
            }
            for rule in [Rule::EvenOdd, Rule::NonZero] {
                assert!(!t.planar_only(&data, &[], 3, rule, &mut indices));
                assert!(t.triangulate(&data, &[], 3, rule, &mut indices, &mut added));
                assert!(t.crossing_only(&data, &[], 3, rule, &mut reference, &mut points));
                assert_eq!(indices, reference);
                assert_eq!(added, points);
            }
        }
    }
}
