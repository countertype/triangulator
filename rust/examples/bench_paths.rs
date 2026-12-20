//! Run the same workloads as benchmarks/bench-paths.mjs
//!
//!     cargo run --release --example bench_paths

#[allow(dead_code)]
mod common;
use common::Polygon;
use std::hint::black_box;
use std::time::Instant;
use triangulator::{Rule, Triangulator};

fn figures(min: usize, range: usize, count: usize) -> Vec<Polygon> {
    (0..count)
        .map(|i| {
            let n = min + i % range;
            let data = (0..n)
                .flat_map(|k| {
                    let t = std::f64::consts::TAU * k as f64 / n as f64;
                    [100. * t.sin(), 80. * (2. * t + i as f64 * 0.025).sin()]
                })
                .collect();
            Polygon { data, holes: vec![], evenodd: 0., nonzero: 0. }
        })
        .collect()
}

fn main() {
    let tiles = common::read("tiles.bin");
    let scaled = tiles
        .iter()
        .filter(|p| p.data.len() > 256)
        .map(|p| Polygon { data: p.data.iter().map(|x| x * 0.123).collect(), holes: p.holes.clone(), evenodd: 0., nonzero: 0. })
        .collect();
    let groups = [
        ("Figure eights 16–128", figures(16, 113, 3000)),
        ("Figure eights 129–368", figures(129, 240, 700)),
        ("Scaled tiles 129+", scaled),
        ("Original tiles", tiles),
    ];
    let mut tri = Triangulator::new();
    let (mut out, mut added) = (vec![], vec![]);
    for (name, polygons) in groups {
        let mut times = Vec::with_capacity(17);
        for round in 0..21 {
            let start = Instant::now();
            for p in &polygons {
                assert!(tri.triangulate(black_box(&p.data), &p.holes, 2, Rule::NonZero, &mut out, &mut added));
                black_box((&out, &added));
            }
            if round >= 4 {
                times.push(start.elapsed());
            }
        }
        times.sort_unstable();
        println!("{name:24} {:>6} polygons  {:>8.3} ms", polygons.len(), times[8].as_secs_f64() * 1000.);
    }
}
