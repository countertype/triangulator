//! Native CDT benchmark on tile polygons with distinct vertices.
//! Run from rust/ after generating tiles.bin with npm run fixtures

#[path = "../../examples/common/mod.rs"]
#[allow(dead_code)]
mod common;
use i_triangle::{
    i_overlay::i_float::int::point::IntPoint,
    int::{triangulation::IntTriangulation, triangulator::IntTriangulator},
};
use std::{collections::HashSet, hint::black_box, time::Instant};
use triangulator::{Mesh, Polygon, Rule, Triangulator};

const METHODS: [&str; 6] = [
    "earcut + refine",
    "triangulator + earcut refine",
    "iTriangle prepared",
    "iTriangle prepared with earcut",
    "iTriangle checked",
    "triangulator CDT",
];

type P = IntPoint<i32>;
type Shape = Vec<Vec<P>>;

#[path = "support/check.rs"]
mod verify;
use verify::check;

fn main() {
    let data: Vec<_> = common::read("tiles.bin")
        .into_iter()
        .filter(|p| {
            let mut seen = HashSet::new();
            p.data.chunks_exact(2).all(|v| {
                assert!(v.iter().all(|x| x.fract() == 0. && x.abs() <= 1e7));
                seen.insert((v[0] as i32, v[1] as i32))
            })
        })
        .collect();
    let points: Vec<Vec<[f64; 2]>> = data
        .iter()
        .map(|p| p.data.chunks_exact(2).map(|v| [v[0], v[1]]).collect())
        .collect();
    let ints: Vec<Vec<P>> = points
        .iter()
        .map(|s| s.iter().map(|&[x, y]| P::new(x as i32, y as i32)).collect())
        .collect();
    let shapes: Vec<Shape> = data
        .iter()
        .zip(&ints)
        .map(|(p, v)| {
            let mut start = 0;
            let mut result = vec![];
            for end in p.holes.iter().map(|&i| i as usize).chain([v.len()]) {
                let mut r = v[start..end].to_vec();
                let sum = r
                    .iter()
                    .zip(r.iter().cycle().skip(1))
                    .map(|(a, b)| a.x as i64 * b.y as i64 - a.y as i64 * b.x as i64)
                    .sum::<i64>();
                if (sum > 0) != (start == 0) {
                    r.reverse()
                }
                result.push(r);
                start = end
            }
            result
        })
        .collect();
    let mut ear = earcut::Earcut::new();
    let mut refinement = earcut::Refiner::new();
    let mut our = Triangulator::new();
    let mut cdt = Triangulator::new();
    let mut output = Mesh::default();
    let mut it = IntTriangulator::<i32, u32>::default();
    it.delaunay = true;
    let mut mesh = IntTriangulation::default();
    let (mut t, mut added) = (vec![], vec![]);
    let mut run = |i: usize, j: usize, verify: bool| {
        let p = &data[i];
        let (vs, tr) = if j == 5 {
            let polygon = Polygon {
                data: &p.data,
                hole_indices: &p.holes,
                dim: 2,
                rule: Rule::EvenOdd,
            };
            assert!(cdt.cdt_into(polygon, &mut output));
            assert!(output.added.is_empty());
            (&ints[i], &output.triangles)
        } else if j < 2 {
            if j == 0 {
                ear.earcut(points[i].iter().copied(), &p.holes, &mut t)
            } else {
                assert!(our.triangulate(&p.data, &p.holes, 2, triangulator::Rule::EvenOdd, &mut t, &mut added));
                assert!(added.is_empty())
            }
            refinement.refine(&mut t, &points[i]);
            (&ints[i], &t)
        } else {
            it.earcut = j == 3;
            if j == 4 {
                it.triangulate_shape_into(&shapes[i], &mut mesh)
            } else {
                it.uncheck_triangulate_shape_into(&shapes[i], &mut mesh)
            }
            (&mesh.points, &mesh.indices)
        };
        black_box((vs, tr));
        if verify {
            check(p, vs, tr)
        } else {
            Ok(())
        }
    };
    let mut pass = vec![true; data.len()];
    for (j, name) in METHODS.iter().enumerate() {
        let mut rejected = std::collections::BTreeMap::new();
        for (i, ok) in pass.iter_mut().enumerate() {
            if let Err(reason) = run(i, j, true) {
                *ok = false;
                *rejected.entry(reason).or_insert(0) += 1;
            }
        }
        println!("{name} exclusions {rejected:?}");
        if j == 5 {
            assert!(rejected.is_empty());
        }
    }
    let set: Vec<_> = (0..data.len()).filter(|&i| pass[i]).collect();
    println!("{} of {} polygons", set.len(), data.len());
    let mut times = [[0.; 9]; METHODS.len()];
    for round in 0..13 {
        for j in 0..METHODS.len() {
            let k = (j + round) % METHODS.len();
            let start = Instant::now();
            for &i in &set {
                run(i, k, false).unwrap();
            }
            if round >= 4 {
                times[k][round - 4] = start.elapsed().as_secs_f64() * 1000.;
            }
        }
    }
    for (name, mut row) in METHODS.iter().zip(times) {
        row.sort_by(f64::total_cmp);
        println!("{name}: {:.3} ms", row[4]);
    }
}
