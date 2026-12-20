//! Time this crate next to the `libtess` crate (the GLU tessellator) on input that crosses itself:
//! the fixtures and random polygons of cases.bin, under both rules, with the areas of both checked
//! against the reference
//!
//!     cargo run --release --manifest-path comparisons/Cargo.toml --example bench_crossing [runs]

#[path = "../../examples/common/mod.rs"]
mod common;
use std::hint::black_box;
use std::time::Instant;
use triangulator::{Rule, Triangulator};

fn main() {
    let polygons = common::read("cases.bin");
    let points: Vec<Vec<[f64; 2]>> = polygons.iter().map(|p| p.data.chunks_exact(2).map(|c| [c[0], c[1]]).collect()).collect();
    let contours: Vec<Vec<&[[f64; 2]]>> = (0..polygons.len())
        .map(|i| {
            let (all, holes) = (&points[i][..], &polygons[i].holes);
            (0..=holes.len()).map(|h| &all[if h == 0 { 0 } else { holes[h - 1] as usize }..if h == holes.len() { all.len() } else { holes[h] as usize }]).collect()
        })
        .collect();
    let runs = std::env::args().nth(1).and_then(|a| a.parse().ok()).unwrap_or(7);
    let mut triangulator = Triangulator::new();
    let mut glu = libtess::Tessellator::<u32>::new();
    let (mut triangles, mut added, mut glu_points) = (Vec::<u32>::new(), Vec::<f64>::new(), Vec::<[f64; 2]>::new());
    let close = |got: f64, want: f64, data: &[f64]| {
        let size = data.iter().fold(0.0f64, |m, v| m.max(v.abs()));
        (got - want).abs() <= 1e-7 * want.max(1.0).max(size * size * 1e-2)
    };

    // the fixtures come first in the file, then the random ones: small, and a few of hundreds of vertices
    let groups: [(&str, Box<dyn Fn(usize) -> bool>); 3] = [
        ("fixtures", Box::new(|i| i < 61)),
        ("random, up to 12", Box::new(|i| i >= 61 && polygons[i].data.len() <= 24)),
        ("random, 13 and up", Box::new(|i| i >= 61 && polygons[i].data.len() > 24)),
    ];
    println!("{:18} {:8} {:>6} {:>11} {:>11} {:>8} {:>14} {:>14}", "polygons", "rule", "count", "libtess ms", "this crate", "speedup", "libtess wrong", "ours wrong");
    for (name, pick) in &groups {
        let set: Vec<usize> = (0..polygons.len()).filter(|&i| pick(i) && polygons[i].data.len() >= 6).collect();
        for (rule, glu_rule, rule_name) in [(Rule::EvenOdd, libtess::WindingRule::Odd, "even-odd"), (Rule::NonZero, libtess::WindingRule::NonZero, "nonzero")] {
            glu.set_winding_rule(glu_rule);
            let (mut wrong, mut glu_wrong) = (0, 0);
            for &i in &set {
                let p = &polygons[i];
                let want = if rule == Rule::EvenOdd { p.evenodd } else { p.nonzero };
                if !triangulator.triangulate(&p.data, &p.holes, 2, rule, &mut triangles, &mut added) || !close(common::area(&p.data, &added, &triangles), want, &p.data) {
                    wrong += 1;
                }
                let flat: Vec<f64> = if glu.triangulate(&contours[i], &mut glu_points, &mut triangles).is_ok() { glu_points.iter().flatten().copied().collect() } else { Vec::new() };
                if flat.is_empty() && want > 0.0 || !flat.is_empty() && !close(common::area(&flat, &[], &triangles), want, &p.data) {
                    glu_wrong += 1;
                }
            }
            let mut best = [f64::INFINITY; 2];
            let mut sink = 0usize;
            for _ in 0..runs {
                let start = Instant::now();
                for &i in &set { let _ = glu.triangulate(&contours[i], &mut glu_points, &mut triangles); sink += triangles.len(); }
                best[0] = best[0].min(start.elapsed().as_secs_f64() * 1e3);
                let start = Instant::now();
                for &i in &set { triangulator.triangulate(&polygons[i].data, &polygons[i].holes, 2, rule, &mut triangles, &mut added); sink += triangles.len(); }
                best[1] = best[1].min(start.elapsed().as_secs_f64() * 1e3);
            }
            black_box(sink);
            println!("{name:18} {rule_name:8} {:>6} {:>11.2} {:>11.2} {:>7.2}x {:>14} {:>14}", set.len(), best[0], best[1], best[0] / best[1], glu_wrong, wrong);
        }
    }
}
