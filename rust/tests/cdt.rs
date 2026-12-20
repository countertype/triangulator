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
