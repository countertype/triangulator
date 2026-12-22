//! Time the two Rust implementations on the same groups of tile polygons as bench.rs
//!
//!     cargo run --release --example bench_lean [runs]
//!
//! If tools/bench-earstrip.sh has been run, the times of earstrip (C++, ear clipping with the ear test on
//! several vertices at once) on the same polygons are shown as well: it writes them to
//! target/earstrip/times.tsv

#[allow(dead_code)]
mod common;
use earcut::Earcut;
use std::collections::HashMap;
use std::hint::black_box;
use std::time::Instant;
use triangulator::{Rule, Triangulator};

fn main() {
    let polygons = common::read("tiles.bin");
    let points: Vec<Vec<[f64; 2]>> = polygons.iter().map(|p| p.data.chunks_exact(2).map(|c| [c[0], c[1]]).collect()).collect();
    let groups: [(&str, usize, usize, bool); 10] = [
        ("3-4", 3, 4, false), ("5-8", 5, 8, false), ("9-12", 9, 12, false), ("13-16", 13, 16, false), ("17-24", 17, 24, false),
        ("25-40", 25, 40, false), ("41-80", 41, 80, false), ("81+", 81, usize::MAX, false),
        ("holes, up to 80", 3, 80, true), ("holes, 81+", 81, usize::MAX, true),
    ];
    let runs = std::env::args().nth(1).and_then(|a| a.parse().ok()).unwrap_or(25);
    // earstrip's times by group, if they have been taken
    let earstrip: HashMap<String, f64> = std::fs::read_to_string("target/earstrip/times.tsv")
        .map(|text| text.lines().filter_map(|line| line.split_once('\t')).filter_map(|(name, ms)| Some((name.to_string(), ms.parse().ok()?))).collect())
        .unwrap_or_default();

    let mut triangulator = Triangulator::new();
    let mut earcut = Earcut::new();
    let (mut triangles, mut added) = (Vec::<u32>::new(), Vec::<f64>::new());
    let mut totals = [0.0f64; 3];
    print!("{:16} {:>7} {:>9} {:>10}", "polygons", "count", "vertices", "earcut ms");
    if !earstrip.is_empty() {
        print!(" {:>10}", "earstrip");
    }
    print!(" {:>10} {:>10}", "this crate", "vs earcut");
    if !earstrip.is_empty() {
        print!(" {:>12}", "vs earstrip");
    }
    println!(" {:>12}", "ns a vertex");
    let row = |name: &str, count: usize, vertices: usize, ms: [f64; 3]| {
        print!("{name:16} {count:>7} {:>9} {:>10.2}", if vertices > 0 { vertices.to_string() } else { String::new() }, ms[0]);
        if !earstrip.is_empty() {
            print!(" {:>10.2}", ms[2]);
        }
        print!(" {:>10.2} {:>9.2}x", ms[1], ms[0] / ms[1]);
        if !earstrip.is_empty() {
            print!(" {:>11.2}x", ms[2] / ms[1]);
        }
        if vertices > 0 {
            print!(" {:>12.1}", ms[1] * 1e6 / vertices as f64);
        }
        println!();
    };
    for (name, lo, hi, holes) in groups {
        let set: Vec<usize> = (0..polygons.len()).filter(|&i| { let n = polygons[i].data.len() / 2; n >= lo && n <= hi && !polygons[i].holes.is_empty() == holes }).collect();
        let vertices: usize = set.iter().map(|&i| polygons[i].data.len() / 2).sum();
        let mut best = [f64::INFINITY; 2];
        let mut sink = 0usize;
        for _ in 0..runs {
            let start = Instant::now();
            for &i in &set { earcut.earcut(points[i].iter().copied(), &polygons[i].holes, &mut triangles); sink += triangles.len(); }
            best[0] = best[0].min(start.elapsed().as_secs_f64() * 1e3);
            let start = Instant::now();
            for &i in &set { triangulator.triangulate(&polygons[i].data, &polygons[i].holes, 2, Rule::EvenOdd, &mut triangles, &mut added); sink += triangles.len(); }
            best[1] = best[1].min(start.elapsed().as_secs_f64() * 1e3);
        }
        black_box(sink);
        let ms = [best[0], best[1], earstrip.get(name).copied().unwrap_or(f64::NAN)];
        for (total, t) in totals.iter_mut().zip(ms) {
            *total += t;
        }
        row(name, set.len(), vertices, ms);
    }
    row("all", polygons.len(), 0, totals);
}
