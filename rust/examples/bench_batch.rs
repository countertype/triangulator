//! Compare thread counts using the same polygons and reusable output buffers
//!
//!     cargo run --release --example bench_batch

#[allow(dead_code)]
mod common;
use std::hint::black_box;
use std::time::Instant;
use triangulator::{BatchTriangulator, Polygon};

fn main() {
    let threads = std::thread::available_parallelism().map_or(1, usize::from);
    for file in ["tiles.bin", "cases.bin"] {
        let data = common::read(file);
        let inputs: Vec<_> = data.iter().map(|p| Polygon {
            hole_indices: &p.holes,
            ..Polygon::new(&p.data)
        }).collect();
        let mut serial = BatchTriangulator::with_threads(1);
        let reference = serial.triangulate(&inputs);
        assert!(reference.iter().all(Option::is_some));
        let mut counts = vec![1, 2, 4, 8, threads];
        counts.retain(|&n| n <= threads);
        counts.dedup();
        for count in counts {
            let mut batch = BatchTriangulator::with_threads(count);
            assert_eq!(batch.triangulate(&inputs), reference);
            let mut times = Vec::new();
            for _ in 0..9 {
                let start = Instant::now();
                black_box(batch.triangulate(&inputs));
                times.push(start.elapsed());
            }
            times.sort_unstable();
            println!("{file:10} {count:2} threads {:8} polygons {:8.3} ms", inputs.len(), times[4].as_secs_f64() * 1000.);
        }
    }
}
