use std::collections::HashMap;
use triangulator::{BatchTriangulator, Mesh, Polygon, Rule, Triangulator};

fn area(p: Polygon<'_>, mesh: &Mesh) -> f64 {
    let point = |i: u32| {
        let i = i as usize;
        let n = p.data.len() / p.dim;
        let xy = if i < n {
            &p.data[i * p.dim..]
        } else {
            &mesh.added[2 * (i - n)..]
        };
        (xy[0], xy[1])
    };
    let mut sum = 0.;
    for f in mesh.triangles.chunks_exact(3) {
        let [(x, y), (u, v), (r, s)] = [0, 1, 2].map(|i| point(f[i]));
        sum += ((u - x) * (s - y) - (v - y) * (r - x)).abs();
    }
    sum / 2.
}

// Independent integral oracle. The first contour surrounds disjoint holes
fn check(p: Polygon<'_>, mesh: &Mesh) {
    let n = (p.data.len() / p.dim) as u32;
    assert!(mesh.added.is_empty());
    assert_eq!(mesh.triangles.len(), 3 * (n as usize + 2 * p.hole_indices.len() - 2));
    let diff = |a: u32, b: u32| {
        let coord = |v: u32, i: usize| p.data[v as usize * p.dim + i] as i128;
        (coord(a, 0) - coord(b, 0), coord(a, 1) - coord(b, 1))
    };
    let cross = |a: (i128, i128), b: (i128, i128)| a.0 * b.1 - a.1 * b.0;
    let norm = |a: (i128, i128)| a.0 * a.0 + a.1 * a.1;
    let mut edges = HashMap::new();
    for face in mesh.triangles.chunks_exact(3) {
        for i in 0..3 {
            let (a, b, c) = (face[i], face[(i + 1) % 3], face[(i + 2) % 3]);
            assert!(cross(diff(b, a), diff(c, a)) > 0);
            assert!(edges.insert((a, b), c).is_none());
            if let Some(&d) = edges.get(&(b, a)) {
                let (x, y, z) = (diff(a, d), diff(b, d), diff(c, d));
                assert!(norm(x) * cross(y, z) + norm(y) * cross(z, x) + norm(z) * cross(x, y) <= 0);
            }
        }
    }
    // A T-junction or a crossing can hide behind the right total area.
    // Check the embedding directly on small cases, including the grid sweep
    if n <= 128 {
        let side = |a, b, c| cross(diff(b, a), diff(c, a)).signum();
        let dot = |u: (i128, i128), v: (i128, i128)| u.0 * v.0 + u.1 * v.1;
        for &(a, b) in edges.keys() {
            for v in 0..n {
                assert!(
                    side(a, b, v) != 0 || dot(diff(v, a), diff(v, b)) >= 0,
                    "vertex {v} inside {a}-{b}"
                );
            }
            for &(c, d) in edges.keys() {
                assert!(
                    side(a, b, c) * side(a, b, d) >= 0 || side(c, d, a) * side(c, d, b) >= 0,
                    "edges {a}-{b} and {c}-{d} cross"
                );
            }
        }
    }
    let mut start = 0;
    for end in p.hole_indices.iter().copied().chain([n]) {
        for a in start..end {
            let b = if a + 1 == end { start } else { a + 1 };
            assert_ne!(edges.remove(&(a, b)).is_some(), edges.remove(&(b, a)).is_some());
        }
        start = end;
    }
    assert!(edges.keys().all(|&(a, b)| edges.contains_key(&(b, a))));
}

#[test]
fn aligned_holes_and_long_chains() {
    let mut tr = Triangulator::new();
    let mut out = Mesh::default();
    for n in [0, 1, 116, 117, 500, 0] {
        let mut data = vec![0., 0.];
        for x in 1..=n {
            data.extend([x as f64, 0.]);
        }
        data.extend([512., 0., 512., 80., 0., 80.]);
        for x in [20., 120.] {
            data.extend([x, 20., x, 60., x + 40., 60., x + 40., 20.]);
        }
        for rule in [Rule::EvenOdd, Rule::NonZero] {
            let p = Polygon {
                hole_indices: &[n + 4, n + 8],
                rule,
                ..Polygon::new(&data)
            };
            assert!(tr.cdt_into(p, &mut out));
            check(p, &out);
            assert_eq!(area(p, &out), 512. * 80. - 3200.);
        }
    }
}

#[test]
fn legalizes_both_windings_and_reuses_buffers() {
    let mut tr = Triangulator::new();
    let mut out = Mesh::default();
    let mut seed = 17u32;
    for n in [4, 7, 12, 32, 63, 128, 129, 257, 1000] {
        let mut points: Vec<_> = (0..n)
            .map(|i| {
                seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
                [
                    i as f64,
                    if i == 0 || i == n - 1 {
                        0.
                    } else {
                        1. + (seed % 100) as f64
                    },
                ]
            })
            .collect();
        for _ in 0..2 {
            let p = Polygon::new(points.as_flattened());
            assert!(tr.cdt_into(p, &mut out));
            check(p, &out);
            let expected = area(p, &out);
            assert!(tr.triangulate_into(p, &mut out));
            assert_eq!(area(p, &out), expected);
            points.reverse();
        }
    }
}

#[test]
fn crossing_fill_and_batch() {
    let bow = Polygon {
        dim: 3,
        ..Polygon::new(&[0., 0., 9., 8., 8., 9., 4., 8., 9., 0., 8., 9., 8., 0., 9., 4., 0., 9.])
    };
    let nested = Polygon {
        hole_indices: &[4],
        ..Polygon::new(&[0., 0., 8., 0., 8., 8., 0., 8., 2., 2., 6., 2., 6., 6., 2., 6.])
    };
    let hole = Polygon {
        rule: Rule::EvenOdd,
        ..nested
    };
    let invalid = Polygon::new(&[0., 1.]);
    let mesh = bow.cdt().unwrap();
    assert_eq!(mesh.added, [4., 4.]);
    assert_eq!(area(bow, &mesh), 32.);
    assert_eq!(area(nested, &nested.cdt().unwrap()), 64.);
    assert_eq!(area(hole, &hole.cdt().unwrap()), 48.);
    let mut batch = BatchTriangulator::with_threads(3);
    let inputs = [bow, nested, invalid, hole, bow];
    assert_eq!(batch.cdt(&inputs), inputs.map(Polygon::cdt));
    assert_eq!(batch.triangulate(&inputs), inputs.map(Polygon::triangulate));
    let mut tr = Triangulator::new();
    let mut out = mesh;
    for p in [
        invalid,
        Polygon { dim: 0, ..bow },
        Polygon::new(&[0., 0., 1., 0., 0., f64::NAN]),
        Polygon {
            hole_indices: &[42],
            ..hole
        },
    ] {
        assert!(!tr.cdt_into(p, &mut out));
        assert_eq!(out, Mesh::default());
    }
}

#[test]
fn nearly_coincident_edges_at_shared_extrema() {
    let p = Polygon {
        hole_indices: &[3],
        ..Polygon::new(&[-1., 2., 0., 0., 2., -1., 2., -1., 0., 1e-28, -1., 2.])
    };
    for mesh in [p.triangulate().unwrap(), p.cdt().unwrap()] {
        assert_eq!(mesh.triangles.len(), 6);
        assert!((area(p, &mesh) - 1.5e-28).abs() < 1e-42);
    }
}

#[test]
fn clipper2_regressions() {
    macro_rules! cases {
        ($($name:literal),*) => {
            [$(($name, include_str!(concat!("fixtures/clipper2/", $name, ".txt")))),*]
        };
    }
    let mut worker = Triangulator::new();
    let mut mesh = Mesh::default();
    for (name, input) in cases!(
        "blocked-bridges",
        "self-touch",
        "spike-at-minimum",
        "collinear-bridge",
        "horizontal",
        "1055",
        "1056",
        "1058"
    ) {
        let mut lines = input.lines();
        let numbers = |line: &str| {
            line.split_whitespace()
                .map(|v| v.parse::<f64>().unwrap())
                .collect::<Vec<_>>()
        };
        let expected = numbers(lines.next().unwrap());
        let mut rings: Vec<Vec<[f64; 2]>> = lines
            .map(|line| numbers(line).chunks_exact(2).map(|v| [v[0], v[1]]).collect())
            .collect();
        for round in 0..4 {
            if round == 1 {
                rings.reverse();
            }
            let mut data = Vec::new();
            let mut offsets = Vec::new();
            for ring in &mut rings {
                if round == 2 {
                    ring.reverse();
                }
                if round == 3 {
                    ring.rotate_left(1);
                }
                offsets.push((data.len() / 2) as u32);
                data.extend_from_slice(ring.as_flattened());
            }
            for (rule, want) in [(Rule::EvenOdd, expected[0]), (Rule::NonZero, expected[1])] {
                let p = Polygon {
                    rule,
                    hole_indices: &offsets[1..],
                    ..Polygon::new(&data)
                };
                for method in [Triangulator::triangulate_into, Triangulator::cdt_into] {
                    assert!(method(&mut worker, p, &mut mesh), "{name} {rule:?} round {round}");
                    let got = area(p, &mesh);
                    assert!(
                        (got - want).abs() <= 1e-12 * want.max(1.),
                        "{name} {rule:?} round {round}: {got} vs {want}"
                    );
                }
            }
        }
    }
}

// Earcut issue 205. A rounded determinant can mark both diagonals illegal
// and make the same two triangles flip forever. For this convex input the
// seven empty circles were enumerated with exact rational input values
#[test]
fn almost_cocircular_edges_have_a_unique_legal_diagonal() {
    let coords: Vec<f64> = include_str!("fixtures/earcut/near-circle.txt")
        .split_whitespace()
        .map(|v| v.parse().unwrap())
        .collect();
    let expected = [
        [0, 1, 2],
        [0, 2, 7],
        [0, 7, 8],
        [2, 3, 4],
        [2, 4, 6],
        [2, 6, 7],
        [4, 5, 6],
    ];
    for direction in [1, 8] {
        for start in 0..9 {
            let original = |i: usize| (start + i * direction) % 9;
            let points: Vec<_> = (0..9)
                .flat_map(|i| [coords[2 * original(i)], coords[2 * original(i) + 1]])
                .collect();
            let mesh = Polygon::new(&points).cdt().unwrap();
            let mut faces: Vec<_> = mesh
                .triangles
                .chunks_exact(3)
                .map(|f| {
                    let mut triangle = [0, 1, 2].map(|i| original(f[i] as usize));
                    triangle.sort_unstable();
                    triangle
                })
                .collect();
            faces.sort_unstable();
            assert_eq!(faces, expected);
        }
    }
}

#[test]
fn noncollinear_quads_on_a_three_by_three_grid() {
    let mut tr = Triangulator::new();
    let mut mesh = Mesh::default();
    let mut seen = [0; 3];
    for mut code in 0..9usize.pow(4) {
        let points = [(); 4].map(|_| {
            let i = code % 9;
            code /= 9;
            [(i % 3) as f64, (i / 3) as f64]
        });
        let p = Polygon::new(points.as_flattened());
        let turn = |a: usize, b: usize, c: usize| {
            let ([x, y], [u, v], [r, s]) = (points[a], points[b], points[c]);
            (u - x) * (s - y) - (v - y) * (r - x)
        };
        let turns = [0, 1, 2, 3].map(|i| turn(i, (i + 1) % 4, (i + 2) % 4));
        if turns.contains(&0.) {
            continue;
        }
        let positive = turns.iter().filter(|&&t| t > 0.).count();
        assert!(tr.cdt_into(p, &mut mesh));
        match positive {
            2 => {
                // Two turns each way require a split at the crossing
                seen[0] += 1;
                assert_eq!(mesh.added.len(), 2);
                assert_eq!(mesh.triangles.len(), 6);
                assert!(mesh.triangles.chunks_exact(3).all(|face| face.contains(&4)));
            }
            _ => {
                seen[if positive % 2 == 1 { 1 } else { 2 }] += 1;
                check(p, &mesh);
                assert_eq!(area(p, &mesh), (turns[0] + turns[2]).abs() / 2.);
            }
        }
    }
    assert!(seen.into_iter().all(|count| count > 0));
}

#[test]
fn zero_width_excursions_and_repeated_closures() {
    let mut worker = Triangulator::new();
    let mut mesh = Mesh::default();
    for rule in [Rule::EvenOdd, Rule::NonZero] {
        for (data, expected) in [
            (&[0., 0., 6., 0., 6., 6., 3., 6., 3., 12., 3., 6., 0., 6.][..], 36.),
            (&[0., 0., 2., 2., 0., 0., -2., 2.], 0.),
            (&[1., 0., 1., 1., 1., 2., 1., 3.], 0.),
            (&[1., 1., 2., 2., 3., 3., 4., 4.], 0.),
            (&[0., 0., 0., 0., 6., 0., 6., 6., 0., 6., 0., 0., 0., 0.], 36.),
        ] {
            let p = Polygon {
                rule,
                ..Polygon::new(data)
            };
            assert!(worker.cdt_into(p, &mut mesh));
            assert_eq!(area(p, &mesh), expected);
            if expected == 0. {
                assert!(mesh.triangles.is_empty());
            }
        }
    }
}

// Only original endpoints can split a collinear edge in a simple ring.
// Subdivide every edge into thirds to exercise that invariant at arbitrary slopes
#[test]
fn subdivided_concave_rings_keep_their_segments() {
    let mut seed = 0x5eedu32;
    let mut worker = Triangulator::new();
    let mut mesh = Mesh::default();
    for sample in 0..128 {
        let n = 5 + sample % 23;
        let corners: Vec<_> = (0..n)
            .map(|i| {
                seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
                let angle = std::f64::consts::TAU * i as f64 / n as f64;
                let radius = 100. + (seed % 300) as f64;
                [angle.cos(), angle.sin()].map(|x| (radius * x).round())
            })
            .collect();
        let mut points = Vec::new();
        for (a, b) in corners.iter().zip(corners.iter().cycle().skip(1)) {
            for k in [0., 1., 2.] {
                points.push([0, 1].map(|i| (3. - k) * a[i] + k * b[i]));
            }
        }
        for _ in 0..2 {
            let poly = Polygon::new(points.as_flattened());
            assert!(worker.cdt_into(poly, &mut mesh));
            check(poly, &mesh);
            points.reverse();
        }
    }
}

// The two contours coincide along part of their boundaries. A mesh that
// simply keeps every input segment would give the wrong fill in the overlap
#[test]
fn overlap_cancellation_and_workspace_recovery() {
    let mut tr = Triangulator::new();
    let mut out = Mesh::default();
    let mut data = [0., 0., 8., 0., 8., 8., 0., 8., 4., 0., 12., 0., 12., 8., 4., 8.];
    for reversed in [false, true] {
        if reversed {
            for y in data[9..].iter_mut().step_by(2) {
                *y = 8. - *y;
            }
        }
        for rule in [Rule::NonZero, Rule::EvenOdd] {
            let p = Polygon {
                hole_indices: &[4],
                rule,
                ..Polygon::new(&data)
            };
            assert!(tr.cdt_into(p, &mut out));
            assert_eq!(area(p, &out), if reversed || rule == Rule::EvenOdd { 64. } else { 96. });
            let same = Polygon {
                hole_indices: &[4],
                rule: Rule::EvenOdd,
                ..Polygon::new(&[0., 0., 8., 0., 8., 8., 0., 8., 0., 0., 8., 0., 8., 8., 0., 8.])
            };
            assert!(tr.cdt_into(same, &mut out));
            assert_eq!(out, Mesh::default());
        }
    }
}

#[path = "cdt/datasets.rs"]
mod datasets;

#[test]
fn touching_squares_share_one_index_at_each_join() {
    let mut worker = Triangulator::new();
    let mut mesh = Mesh::default();
    for count in [2, 28, 32, 33, 256, 4] {
        let holes: Vec<u32> = (1..count).map(|i| 4 * i).collect();
        let mut points = Vec::new();
        for i in 0..count {
            let x = i as f64 - count as f64 / 2.;
            let y = i as f64;
            points.extend([[x, y], [x + 1., y], [x + 1., y + 1.], [x, y + 1.]]);
        }
        // Reverse both the contour order and the direction of each ring
        for _ in 0..2 {
            points.reverse();
            for rule in [Rule::EvenOdd, Rule::NonZero] {
                let p = Polygon { rule, hole_indices: &holes, ..Polygon::new(points.as_flattened()) };
                assert!(worker.cdt_into(p, &mut mesh));
                assert!(mesh.added.is_empty());
                assert_eq!(mesh.triangles.len(), 6 * count as usize);
                assert_eq!(area(p, &mesh), count as f64);
                let mut used = mesh.triangles.clone();
                used.sort_unstable();
                used.dedup();
                assert_eq!(used.len(), 3 * count as usize + 1);
            }
        }
    }
}

#[test]
fn crossing_after_filtering_ranks() {
    let mut worker = Triangulator::new();
    let mut mesh = Mesh::default();
    for n in [128, 129, 257, 64] {
        // Duplicate a point and the closing vertex. Short contours at the
        // crossing must not take the place of the new intersection vertex
        let mut data = vec![-4., -4., -4., -4., 4., 4., -4., 4., 4., -4., -4., -4.];
        let holes = [6, n - 1];
        data.resize(2 * n as usize, 0.);
        for rule in [Rule::EvenOdd, Rule::NonZero] {
            let p = Polygon { rule, hole_indices: &holes, ..Polygon::new(&data) };
            for cdt in [false, true] {
                assert!(if cdt { worker.cdt_into(p, &mut mesh) } else { worker.triangulate_into(p, &mut mesh) });
                assert_eq!(mesh.added, [0., 0.]);
                assert_eq!(mesh.triangles.len(), 6);
                assert_eq!(mesh.triangles.iter().filter(|&&i| i == n).count(), 2);
                assert_eq!(area(p, &mesh), 32.);
            }
        }
    }
}

#[path = "fixtures/split_chain.rs"]
mod split_chain;

#[test]
fn repeated_chain_splits_in_both_directions() {
    let mut tr = Triangulator::new();
    let mut mesh = Mesh::default();
    for count in [25, 26, 400, 24] {
        for sign in [1., -1.] {
            let (data, holes) = split_chain::split_chain(count, sign);
            let p = Polygon { hole_indices: &holes, ..Polygon::new(&data) };
            let n = count as f64;
            let expected = 736. * n * n - 4. * n;
            assert!(tr.planar_only(&data, &holes, 2, p.rule, &mut mesh.triangles));
            assert_eq!(area(p, &mesh), expected);
            assert!(tr.crossing_only(&data, &holes, 2, p.rule, &mut mesh.triangles, &mut mesh.added));
            assert!(mesh.added.is_empty());
            assert_eq!(area(p, &mesh), expected);
            assert!(tr.cdt_into(p, &mut mesh));
            check(p, &mesh);
            assert_eq!(area(p, &mesh), expected);
        }
    }
}
