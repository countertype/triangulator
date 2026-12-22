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

#[test]
fn alternating_prepared_and_direct_crossings() {
    use triangulator::{Mesh, Polygon};
    let mut t = Triangulator::new();
    let mut mesh = Mesh::default();
    // A closing copy forces a decline after ranking. Ordinary triangulation
    // of a four-point bow tie must ignore the preceding call's prepared data.
    for (n, shift) in [(5, 0.), (4, 10.), (5, -2.), (4, 3.)] {
        let data = [0., 0., 4., 4., 0., 4., 4., 0., 0., 0.].map(|x| x + shift);
        let p = Polygon::new(&data[..2 * n]);
        for run in [Triangulator::triangulate_into, Triangulator::cdt_into] {
            assert!(run(&mut t, p, &mut mesh));
            assert_eq!(mesh.added, [2. + shift; 2]);
            assert_eq!(mesh.triangles.len(), 6);
        }
    }
}

#[test]
fn repeated_splits_on_the_same_edges() {
    let mut t = Triangulator::new();
    let (mut triangles, mut added) = (vec![], vec![]);
    // Two sets of disjoint unit-width strips. Each horizontal strip crosses
    // every vertical strip four times, forming one unit square of double coverage
    for n in [32usize, 1, 9, 2] {
        let mut data = vec![];
        let length = (2 * n + 1) as f64;
        for i in 0..n {
            let a = (2 * i + 1) as f64;
            let b = a + 1.;
            data.extend([0., a, length, a, length, b, 0., b]);
            data.extend([a, 0., b, 0., b, length, a, length]);
        }
        let holes: Vec<_> = (1..2 * n as u32).map(|i| 4 * i).collect();
        for (rule, subtract) in [(Rule::EvenOdd, 2.), (Rule::NonZero, 1.)] {
            assert!(t.triangulate(&data, &holes, 2, rule, &mut triangles, &mut added));
            assert_eq!(added.len(), 8 * n * n);
            let coords = [data.as_slice(), added.as_slice()].concat();
            let p = |i: u32| (coords[2 * i as usize], coords[2 * i as usize + 1]);
            let mut area = 0.;
            for tri in triangles.chunks_exact(3) {
                let ((ax, ay), (bx, by), (cx, cy)) = (p(tri[0]), p(tri[1]), p(tri[2]));
                area += ((bx - ax) * (cy - ay) - (by - ay) * (cx - ax)).abs() / 2.;
            }
            assert_eq!(area, 2. * length * n as f64 - subtract * (n * n) as f64);
        }
    }
}

#[test]
fn convex_stride_matches_repeated_ear_removal() {
    let mut t = Triangulator::new();
    let (mut triangles, mut added) = (vec![], vec![]);
    for n in [5u32, 6, 7, 8, 129, 255, 256, 257] {
        let data: Vec<_> = (0..n).flat_map(|i| {
            let a = std::f64::consts::TAU * i as f64 / n as f64;
            [a.cos(), a.sin()]
        }).collect();
        assert!(t.triangulate(&data, &[], 2, Rule::NonZero, &mut triangles, &mut added));
        let mut ring: Vec<_> = (0..n).collect();
        let mut expected = vec![];
        while ring.len() > 2 {
            for i in (1..ring.len()).step_by(2) {
                expected.extend([ring[i - 1], ring[i], ring[(i + 1) % ring.len()]]);
            }
            ring = ring.into_iter().step_by(2).collect();
        }
        assert_eq!(triangles, expected);
        assert!(added.is_empty());
    }
}

#[test]
fn nearly_collinear_crossings() {
    // Rounding both intersections to nearest would invert a face.
    let mut data = [9., 9.000000000014, 20., 20.000000000021, 10., 10.000000000022,
                3., 3.000000000022, 18., 18.00000000001, 8., 8.000000000018];
    let (faces, added) = triangulator::triangulate(&data, &[], 2, Rule::EvenOdd).unwrap();
    assert_eq!(faces, [5, 0, 6, 2, 3, 7, 7, 6, 4, 2, 7, 1]);
    assert_eq!(added, [11.228247304453413, 11.228247304468832, 11.228526457802428, 11.228526457817846]);
    data[11] -= 2f64.powi(-49);
    let (_, added) = triangulator::triangulate(&data, &[], 2, Rule::EvenOdd).unwrap();
    assert_eq!(added.len(), 4);
}

#[test]
fn aligned_holes_keep_shared_edge_endpoints() {
    use std::collections::HashMap;
    let mut t = Triangulator::new();
    let (mut triangles, mut added) = (vec![], vec![]);
    let edge = |a: u32, b: u32| (a.min(b), a.max(b));
    for n in [12u32, 127, 128, 129, 257, 12] {
        let mut data = vec![0., 0.];
        for i in 1..=n - 12 {
            data.extend([i as f64, 0.]);
        }
        data.extend([256., 0., 256., 20., 0., 20.]);
        for x in [2., 6.] {
            data.extend([x, 2., x, 5., x + 3., 5., x + 3., 2.]);
        }
        let holes = [n - 8, n - 4];
        for rule in [Rule::NonZero, Rule::EvenOdd] {
            for full in [false, true] {
                if full {
                    assert!(t.crossing_only(&data, &holes, 2, rule, &mut triangles, &mut added));
                    assert!(added.is_empty());
                } else {
                    assert!(t.planar_only(&data, &holes, 2, rule, &mut triangles));
                }
                assert_eq!(triangles.len(), 3 * (n as usize + 2));
                let mut counts = HashMap::new();
                for tri in triangles.chunks_exact(3) {
                    for i in 0..3 {
                        *counts.entry(edge(tri[i], tri[(i + 1) % 3])).or_insert(0) += 1;
                    }
                }
                let mut start = 0;
                for end in [holes[0], holes[1], n] {
                    for i in start..end {
                        let j = if i + 1 == end { start } else { i + 1 };
                        assert_eq!(counts.remove(&edge(i, j)), Some(1), "boundary {i}-{j}");
                    }
                    start = end;
                }
                assert!(counts.values().all(|&count| count == 2));
            }
        }
    }
}

#[test]
fn thin_diagonal_survives_interleaved_regions() {
    // The wide diamond emits its first triangle before the narrow
    // diamonds do. All their first triangles precede its second one
    let mut worker = Triangulator::new();
    let (mut triangles, mut added) = (Vec::new(), Vec::new());
    for sign in [1., -1.] {
        let mut data = vec![0., 0., 144., sign, 0., 3. * sign, -144., 2. * sign];
        let mut holes = Vec::new();
        for i in 0..32 {
            let x = 160. + 4. * i as f64;
            holes.push((data.len() / 2) as u32);
            data.extend([x, 0., x + 1., sign, x, 3. * sign, x - 1., 2. * sign]);
        }
        for rule in [Rule::EvenOdd, Rule::NonZero] {
            assert!(worker.triangulate(&data, &holes, 2, rule, &mut triangles, &mut added));
            assert!(added.is_empty());
            assert_eq!(triangles.len(), 33 * 6);
            let mut wide = 0;
            for face in triangles.chunks_exact(3).filter(|t| t.iter().any(|&v| v < 4)) {
                assert!(face.contains(&0) && face.contains(&2));
                assert!(face.contains(&1) || face.contains(&3));
                wide += 1;
            }
            assert_eq!(wide, 2);
        }
    }
}

#[test]
fn repeated_vertices_preserve_input_indices() {
    // A collapsed contour, a duplicate in a bow tie and two closing points.
    let data = [9., 9., 9., 9., 9., 9., 0., 0., 0., 0., 2., 2., 0., 2., 2., 0., 0., 0., 0., 0.];
    let mut t = Triangulator::new();
    let (mut triangles, mut added) = (vec![], vec![]);
    assert!(t.crossing_only(&[0., 0., 2., 2., 0., 2., 2., 0.], &[], 2, Rule::NonZero, &mut triangles, &mut added));
    let expected: Vec<_> = triangles.iter().map(|&i| [3, 5, 6, 7, 10][i as usize]).collect();
    for run in [Triangulator::crossing_only, Triangulator::triangulate] {
        assert!(run(&mut t, &data, &[3], 2, Rule::NonZero, &mut triangles, &mut added));
        assert_eq!(triangles, expected);
        assert_eq!(added, [1., 1.]);
    }
}

#[test]
fn replay_ambiguous_events() {
    use triangulator::{Mesh, Polygon};
    let decimal = [1., 0., 2., 1., 0., 3., 3., 2.].map(|x| x * 0.1);
    let touch = [5., 4., 5. - 2f64.powi(-50), 1., 5., 1., 5., 5., 4., 3.];
    let thin = [5., 5. - 2f64.powi(-50), 3., 1., 5., 5., 2., 5.];
    let shifted = [48., 1., 35., 33., 46., 6., 18., 19., 18., 22., 46., 36., 17., 21.]
        .map(|x| x + 2f64.powi(45));
    let star: Vec<_> = (0..127).flat_map(|i| {
        let angle = std::f64::consts::TAU * (i * 61 % 127) as f64 / 127.;
        [100. * angle.sin(), 80. * angle.cos()]
    }).collect();
    let mut t = Triangulator::new();
    let mut mesh = Mesh::default();
    for rule in [Rule::NonZero, Rule::EvenOdd] {
        for run in [Triangulator::triangulate_into, Triangulator::cdt_into] {
            for data in [&thin[..], &shifted[..]] {
                assert!(!run(&mut t, Polygon { rule, ..Polygon::new(data) }, &mut mesh));
                assert!(mesh.triangles.is_empty() && mesh.added.is_empty());
            }
            let a = std::f64::consts::PI / 127.;
            let star_area = 127. * 8000. * a.sin() * (61. * a).cos() / (60. * a).cos();
            for (data, area) in [(&decimal[..], 0.02), (&touch[..], 0.5), (&star[..], star_area)] {
                assert!(run(&mut t, Polygon { rule, ..Polygon::new(data) }, &mut mesh));
                assert_eq!(mesh.added.len(), if data.len() == star.len() { 15240 } else { 0 });
                let xy = [data, &mesh.added].concat();
                let sum: f64 = mesh.triangles.chunks_exact(3).map(|f| {
                    let [a, b, c] = [0, 1, 2].map(|i| 2 * f[i] as usize);
                    ((xy[b] - xy[a]) * (xy[c+1] - xy[a+1]) - (xy[c] - xy[a]) * (xy[b+1] - xy[a+1])).abs() * 0.5
                }).sum();
                if data.len() != star.len() || rule == Rule::NonZero {
                    assert!((sum - area).abs() < 1e-11 * area.max(1.));
                }
            }
        }
    }
}
