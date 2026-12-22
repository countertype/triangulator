//! Compare sweep workloads, including shared corners and explicit closing vertices
//!
//!     cargo run --release --example bench_paths
//!     cargo run --release --example bench_paths -- --cdt

#[allow(dead_code)]
mod common;
use common::Polygon;
use std::hint::black_box;
use std::time::Instant;
use triangulator::{Mesh, Polygon as Input, Triangulator};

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

fn regular(sizes: impl Iterator<Item = usize>, step: usize) -> Vec<Polygon> {
    sizes.enumerate()
        .map(|(i, n)| {
            let data = (0..n)
                .flat_map(|k| {
                    let t = std::f64::consts::TAU * (k * step % n) as f64 / n as f64;
                    [100. * t.cos() + i as f64, 80. * t.sin()]
                })
                .collect();
            Polygon { data, holes: vec![], evenodd: 0., nonzero: 0. }
        })
        .collect()
}

fn touching(n: u32, count: usize) -> Vec<Polygon> {
    let mut data = Vec::new();
    for i in 0..n {
        let y = i as f64;
        let x = y - n as f64 / 2.;
        data.extend([x, y, x + 1., y, x + 1., y + 1., x, y + 1.]);
    }
    let holes: Vec<_> = (1..n).map(|i| 4 * i).collect();
    (0..count)
        .map(|_| Polygon { data: data.clone(), holes: holes.clone(), evenodd: n as f64, nonzero: n as f64 })
        .collect()
}

fn closed(n: usize, count: usize) -> Vec<Polygon> {
    let mut polygons = figures(n, 1, count);
    for p in &mut polygons {
        p.data.extend_from_within(..2);
    }
    polygons
}

#[path = "../tests/fixtures/split_chain.rs"]
mod split_chain;

fn chain(count: usize, sign: f64) -> Vec<Polygon> {
    let (data, holes) = split_chain::split_chain(count, sign);
    let n = count as f64;
    let area = 736. * n * n - 4. * n;
    vec![Polygon { data, holes, evenodd: area, nonzero: area }]
}

fn main() {
    let tiles = common::read("tiles.bin");
    let tile_group = |sizes: std::ops::RangeInclusive<usize>, scale: f64| {
        tiles.iter()
            .filter(|p| sizes.contains(&(p.data.len() / 2)))
            .map(|p| Polygon { data: p.data.iter().map(|x| x * scale).collect(), holes: p.holes.clone(), evenodd: 0., nonzero: 0. })
            .collect()
    };
    let dense = common::read("cases.bin")
        .into_iter()
        .filter(|p| p.holes.is_empty() && (100..=300).contains(&(p.data.len() / 2)))
        .take(35)
        .collect();
    let groups = [
        ("Figure eights 16–128", figures(16, 113, 3000)),
        ("Figure eights 129–368", figures(129, 240, 700)),
        ("Fractional tiles 129+", tile_group(129..=usize::MAX, 0.123)),
        ("Fractional tiles 17–128", tile_group(17..=128, 0.123)),
        ("Touching squares 112", touching(28, 1000)),
        ("Touching squares 1024", touching(256, 100)),
        ("Closed figure eights 101", closed(100, 1000)),
        ("Closed figure eights 501", closed(500, 200)),
        ("Chain 400", chain(400, 1.)),
        ("Chain 800", chain(800, 1.)),
        ("Chain 1600", chain(1600, 1.)),
        ("Chain 1600 mirrored", chain(1600, -1.)),
        ("Integer tiles 5–6", tile_group(5..=6, 1.)),
        ("Integer tiles, all sizes", tiles),
        ("Convex rings 9–128", regular((9..=128).cycle().take(5000), 1)),
        ("Convex rings 140–421", regular((140..=421).cycle().take(2000), 1)),
        ("Convex octagons", regular(std::iter::repeat_n(8, 45000), 1)),
        ("Single rings 100–300", dense),
        ("Stars 127, step 61", regular(std::iter::repeat_n(127, 10), 61)),
    ];
    let mut tri = Triangulator::new();
    let mut mesh = Mesh::default();
    let cdt = std::env::args().any(|arg| arg == "--cdt");
    for (name, mut polygons) in groups {
        // Near a crossing, a rounded vertex can leave a degenerate face.
        // Report declines separately so early exits cannot lower the timings
        if cdt {
            let total = polygons.len();
            polygons.retain(|p| {
                let input = Input { hole_indices: &p.holes, ..Input::new(&p.data) };
                tri.cdt_into(input, &mut mesh)
            });
            if polygons.len() < total {
                println!("{name}: {} of {total} declined before timing", total - polygons.len());
            }
            if polygons.is_empty() {
                continue;
            }
        }
        let mut times = Vec::with_capacity(17);
        for round in 0..21 {
            let start = Instant::now();
            for p in &polygons {
                let input = Input { hole_indices: &p.holes, ..Input::new(black_box(&p.data)) };
                let ok = if cdt { tri.cdt_into(input, &mut mesh) } else { tri.triangulate_into(input, &mut mesh) };
                assert!(ok, "{name}");
                black_box(&mesh);
            }
            if round >= 4 {
                times.push(start.elapsed());
            }
        }
        times.sort_unstable();
        println!("{name:24} {:>6} polygons  {:>8.3} ms", polygons.len(), times[8].as_secs_f64() * 1000.);
    }
}
