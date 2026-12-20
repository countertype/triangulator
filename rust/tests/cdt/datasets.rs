//! Polygon adaptations of the upstream datasets listed in tests/fixtures/README.md

use std::collections::HashSet;
use triangulator::{Mesh, Polygon, Rule, Triangulator};

fn read(text: &str) -> Vec<[f64; 2]> {
    text.lines()
        .filter(|line| !line.trim().is_empty())
        .map(|line| {
            let mut values = line.split_whitespace().map(|s| s.parse().unwrap());
            let point = [values.next().unwrap(), values.next().unwrap()];
            assert!(values.next().is_none());
            point
        })
        .collect()
}

// Compensation matters for the long, thin outlines where many tiny areas
// contribute to a much larger running sum
fn sum(terms: impl Iterator<Item = f64>) -> f64 {
    let (mut total, mut error) = (0.0_f64, 0.0);
    for x in terms {
        let next = total + x;
        error += if total.abs() >= x.abs() {
            (total - next) + x
        } else {
            (x - next) + total
        };
        total = next;
    }
    total + error
}

fn area(points: &[[f64; 2]], mesh: &Mesh) -> f64 {
    let point = |i: u32| {
        let i = i as usize;
        if i < points.len() {
            return points[i];
        }
        let k = 2 * (i - points.len());
        [mesh.added[k], mesh.added[k + 1]]
    };
    sum(mesh.triangles.chunks_exact(3).map(|f| {
        let [[x, y], [u, v], [r, s]] = [0, 1, 2].map(|i| point(f[i]));
        ((u - x) * (s - y) - (v - y) * (r - x)).abs()
    })) / 2.
}

// On disjoint simple contours, a missing boundary edge can be invisible
// to the area test. Match directed edges after normalizing triangle winding
fn boundary(points: &[[f64; 2]], holes: &[u32], mesh: &Mesh) {
    assert!(mesh.added.is_empty());
    assert_eq!(mesh.triangles.len(), 3 * (points.len() + 2 * holes.len() - 2));
    let mut edges = HashSet::new();
    for tri in mesh.triangles.chunks_exact(3) {
        let [a, mut b, mut c] = [0, 1, 2].map(|i| tri[i] as usize);
        let [[x, y], [u, v], [r, s]] = [points[a], points[b], points[c]];
        let turn = (u - x) * (s - y) - (v - y) * (r - x);
        assert_ne!(turn, 0.);
        if turn < 0. {
            std::mem::swap(&mut b, &mut c);
        }
        for side in [(a, b), (b, c), (c, a)] {
            assert!(edges.insert(side), "repeated side {side:?}");
        }
    }
    let mut start = 0;
    for end in holes.iter().map(|&h| h as usize).chain([points.len()]) {
        for a in start..end {
            let b = if a + 1 == end { start } else { a + 1 };
            assert_ne!(edges.remove(&(a, b)), edges.remove(&(b, a)), "boundary {a}-{b}");
        }
        start = end;
    }
    assert!(edges.iter().all(|&(a, b)| edges.contains(&(b, a))));
}

#[test]
fn poly2tri_contours() {
    macro_rules! case {
        ($name:literal,$area:expr) => {
            (
                $name,
                include_str!(concat!("../fixtures/poly2tri/", $name, ".dat")),
                $area,
            )
        };
    }
    let mut tr = Triangulator::new();
    let mut mesh = Mesh::default();
    for (name, text, want) in [
        case!("2", 11675406.35116841),
        case!("bird", 143.40897476549),
        case!("diamond", 40.),
        case!("dude", 14902.851101123295),
        case!("funny", 70683.7884490837),
        case!("kzer-za", 883485.418581195),
        case!("nazca_heron", 586.266015177405),
        case!("nazca_monkey", 3467.3151007331394),
        case!("stalactite", 409125.),
        case!("star", 18055.),
        case!("strange", 76480.),
        case!("tank", 97786.39506126825),
    ] {
        let mut rings: Vec<_> = text.split("HOLE").map(read).collect();
        for _ in 0..2 {
            let mut points = vec![];
            let mut starts = vec![];
            for ring in &mut rings {
                starts.push(points.len() as u32);
                points.extend_from_slice(ring);
                ring.reverse();
            }
            for rule in [Rule::NonZero, Rule::EvenOdd] {
                let p = Polygon {
                    hole_indices: &starts[1..],
                    rule,
                    ..Polygon::new(points.as_flattened())
                };
                for method in [Triangulator::triangulate_into, Triangulator::cdt_into] {
                    assert!(method(&mut tr, p, &mut mesh), "{name} {rule:?}");
                    boundary(&points, p.hole_indices, &mesh);
                    assert!((area(&points, &mesh) - want).abs() < 1e-12 * want, "{name} {rule:?}");
                }
            }
        }
    }
}

#[test]
fn poly2tri_sketchup() {
    // The file contains triples from a mesh. Exercise them both as separate
    // triangles and as a single self-intersecting walk with repeated points
    let mut points = read(include_str!("../fixtures/poly2tri/sketchup.dat"));
    assert_eq!(points.len(), 318);
    for _ in 0..2 {
        for (rule, want) in [(Rule::EvenOdd, 10395.828033622547), (Rule::NonZero, 10573.928591535941)] {
            let p = Polygon {
                rule,
                ..Polygon::new(points.as_flattened())
            };
            for mesh in [p.triangulate().unwrap(), p.cdt().unwrap()] {
                assert!((area(&points, &mesh) - want).abs() < 1e-12 * want);
            }
        }
        for triangle in points.chunks_exact(3) {
            let mesh = Polygon::new(triangle.as_flattened()).cdt().unwrap();
            assert_eq!(mesh.triangles.len(), 3);
        }
        points.reverse();
    }
}

#[test]
fn delaunator_aligned_points_and_rescaling() {
    let mut tr = Triangulator::new();
    let mut mesh = Mesh::default();
    for text in [
        include_str!("../fixtures/delaunator/11.txt"),
        include_str!("../fixtures/delaunator/24.txt"),
    ] {
        let mut points = read(text);
        let expected = sum(points
            .iter()
            .zip(points.iter().cycle().skip(1))
            .map(|(a, b)| a[0] * b[1] - b[0] * a[1]))
        .abs()
            / 2.;
        for scale in [1., 1e-9, 0.01, 100., 1e9, 1.] {
            let scaled: Vec<_> = points.iter().map(|&p| p.map(|x| x * scale)).collect();
            assert!(tr.cdt_into(Polygon::new(scaled.as_flattened()), &mut mesh));
            boundary(&scaled, &[], &mesh);
            let want = expected * scale * scale;
            assert!((area(&scaled, &mesh) - want).abs() < 1e-12 * want);
            points.rotate_left(1);
        }
    }
}

#[test]
fn delaunator_near_duplicates() {
    // Issue 98 has three distinct points separated by one representable
    // step. Their hole is too small to detect by subtracting its area
    let mut points: Vec<_> = (0..30)
        .map(|i| {
            let a = i as f64 * std::f64::consts::TAU / 30.;
            [(610. + 100. * a.cos()).round(), (516. + 100. * a.sin()).round()]
        })
        .collect();
    let (x, y) = (610.2154021314515_f64, 515.6888378254126_f64);
    points.extend([[x, y], [x, y.next_up()], [x.next_up(), y.next_up()]]);
    let mut tr = Triangulator::new();
    let mut mesh = Mesh::default();
    for _ in 0..2 {
        let p = Polygon {
            hole_indices: &[30],
            ..Polygon::new(points.as_flattened())
        };
        assert!(tr.cdt_into(p, &mut mesh));
        boundary(&points, &[30], &mesh);
        points.push(points[30]);
        let closed = Polygon {
            hole_indices: &[30],
            ..Polygon::new(points.as_flattened())
        };
        assert!(tr.cdt_into(closed, &mut mesh));
        points.pop();
        boundary(&points, &[30], &mesh);
        points[..30].reverse();
        points[30..].reverse();
    }
}

// A point grid does not define a polygon. Constrain its perimeter, retaining
// the intermediate points so no triangle can skip a boundary subdivision
#[test]
fn cdt2d_grids() {
    let mut worker = Triangulator::new();
    let mut mesh = Mesh::default();
    for (width, height) in [
        (1, 1),
        (1, 10),
        (10, 1),
        (2, 2),
        (3, 3),
        (5, 5),
        (10, 10),
        (2, 10),
        (10, 2),
        (3, 10),
        (10, 3),
    ] {
        let (x, y) = (width - 1, height - 1);
        let mut points = vec![];
        if x == 0 || y == 0 {
            for i in 0..width {
                for j in 0..height {
                    points.push([i, j]);
                }
            }
        } else {
            points.extend((0..x).map(|i| [i, 0]));
            points.extend((0..y).map(|j| [x, j]));
            points.extend((1..=x).rev().map(|i| [i, y]));
            points.extend((1..=y).rev().map(|j| [0, j]));
        }
        for scale in [1., 0.1] {
            let pts: Vec<_> = points.iter().map(|p| p.map(|v| v as f64 * scale)).collect();
            let p = Polygon::new(pts.as_flattened());
            let ok = worker.cdt_into(p, &mut mesh);
            assert_eq!(ok, pts.len() >= 3);
            if x == 0 || y == 0 {
                assert!(mesh.triangles.is_empty());
                continue;
            }
            boundary(&pts, &[], &mesh);
            assert!((area(&pts, &mesh) - (x * y) as f64 * scale * scale).abs() < 1e-12);
            if scale == 1. {
                super::check(p, &mesh);
            }
        }
    }
}

// These fixtures have no cocircular ties. Sorting removes differences in
// traversal order without accepting a different diagonal
fn canonical(mesh: &Mesh) -> Vec<[u32; 3]> {
    assert_eq!(mesh.triangles.len() % 3, 0);
    let mut faces: Vec<_> = mesh
        .triangles
        .chunks_exact(3)
        .map(|t| {
            let mut face = [t[0], t[1], t[2]];
            face.sort_unstable();
            face
        })
        .collect();
    faces.sort_unstable();
    faces
}

#[test]
fn cdt2d_uniform_and_gaussian_rings() {
    let mut lines = include_str!("../fixtures/cdt2d/random.txt").lines();
    let mut worker = Triangulator::new();
    let mut mesh = Mesh::default();
    for i in 0..20 {
        let data: Vec<f64> = lines
            .next()
            .unwrap()
            .split_whitespace()
            .map(|s| s.parse().unwrap())
            .collect();
        let expected: Vec<u32> = lines
            .next()
            .unwrap()
            .split_whitespace()
            .map(|s| s.parse().unwrap())
            .collect();
        assert_eq!(data.len(), 200);
        let p = Polygon::new(&data);
        assert!(worker.cdt_into(p, &mut mesh));
        super::check(p, &mesh);
        assert_eq!(canonical(&mesh).as_flattened(), expected, "ring {i}");
    }
    assert!(lines.next().is_none());
}

#[test]
fn delaunator_and_cdt2d_agree_on_a_parabola() {
    // Every point is on the hull, so the polygon and point-set problems
    // have the same solution. No four distinct nonnegative x values sum to
    // zero, as they would if all four lay on one circle and y = x²
    let points: Vec<_> = (0..64).map(|x| [x as f64, (x * x) as f64]).collect();
    let p = Polygon::new(points.as_flattened());
    let mesh = p.cdt().unwrap();
    super::check(p, &mesh);
    let expected: Vec<_> = (1..63).map(|i| [0, i, i + 1]).collect();
    assert_eq!(canonical(&mesh), expected);
}
