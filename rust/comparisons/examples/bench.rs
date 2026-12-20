//! Time this crate on the tile polygons of tiles.bin, by size, next to:
//!   earcut       the `earcut` crate (ear clipping; takes the input to be valid)
//!   libtess      the GLU tessellator in Rust (sweep; handles crossings)
//!   lyon         `lyon_tessellation`'s fill tessellator (sweep; handles crossings; f32 coordinates)
//!   iTriangle    `i_triangle` with its checks on (sweep; handles crossings) and off (takes the input to
//!                be valid)
//! All of them keep their working memory and their output buffers from one polygon to the next, and the
//! input is laid out beforehand the way each one takes it
//!
//!     cargo run --release --manifest-path comparisons/Cargo.toml --example bench [runs] [group]

#[path = "../../examples/common/mod.rs"]
mod common;
use earcut::Earcut;
use i_triangle::float::triangulation::Triangulation;
use i_triangle::float::triangulator::Triangulator as ITriangulator;
use lyon_tessellation::math::point;
use lyon_tessellation::path::Path;
use lyon_tessellation::{BuffersBuilder, FillOptions, FillTessellator, FillVertex, VertexBuffers};
use std::hint::black_box;
use std::time::Instant;
use triangulator::{Rule, Triangulator};

const NAMES: [&str; 7] = ["earcut", "libtess", "lyon", "iTriangle", "iTri unchk", "this crate", "crossing"];

fn main() {
    let polygons = common::read("tiles.bin");
    let points: Vec<Vec<[f64; 2]>> = polygons.iter().map(|p| p.data.chunks_exact(2).map(|c| [c[0], c[1]]).collect()).collect();
    let ring = |i: usize, h: usize| {
        let (all, holes) = (&points[i][..], &polygons[i].holes);
        &all[if h == 0 { 0 } else { holes[h - 1] as usize }..if h == holes.len() { all.len() } else { holes[h] as usize }]
    };
    // the rings of each polygon: as slices for libtess, as vectors for iTriangle, as a path for lyon
    let contours: Vec<Vec<&[[f64; 2]]>> = (0..polygons.len()).map(|i| (0..=polygons[i].holes.len()).map(|h| ring(i, h)).collect()).collect();
    let shapes: Vec<Vec<Vec<[f64; 2]>>> = contours.iter().map(|c| c.iter().map(|r| r.to_vec()).collect()).collect();
    let paths: Vec<Path> = contours
        .iter()
        .map(|c| {
            let mut builder = Path::builder();
            for r in c {
                builder.begin(point(r[0][0] as f32, r[0][1] as f32));
                for p in &r[1..] {
                    builder.line_to(point(p[0] as f32, p[1] as f32));
                }
                builder.end(true);
            }
            builder.build()
        })
        .collect();

    let groups: [(&str, usize, usize, bool); 10] = [
        ("3-4", 3, 4, false), ("5-8", 5, 8, false), ("9-12", 9, 12, false), ("13-16", 13, 16, false), ("17-24", 17, 24, false),
        ("25-40", 25, 40, false), ("41-80", 41, 80, false), ("81+", 81, usize::MAX, false),
        ("holes, up to 80", 3, 80, true), ("holes, 81+", 81, usize::MAX, true),
    ];
    let runs = std::env::args().nth(1).and_then(|a| a.parse().ok()).unwrap_or(15);
    let only = std::env::args().nth(2);

    let mut triangulator = Triangulator::new();
    let mut earcut = Earcut::new();
    let mut glu = libtess::Tessellator::<u32>::new();
    let mut lyon = FillTessellator::new();
    let mut lyon_out: VertexBuffers<[f32; 2], u32> = VertexBuffers::new();
    let lyon_options = FillOptions::default();
    let mut itri = ITriangulator::<u32, i32>::default();
    let mut itri_out: Triangulation<[f64; 2], u32> = Triangulation { points: Vec::new(), indices: Vec::new() };
    let (mut triangles, mut added, mut glu_points) = (Vec::<u32>::new(), Vec::<f64>::new(), Vec::<[f64; 2]>::new());

    let mut totals = [0.0f64; 7];
    print!("{:16} {:>7}", "polygons", "count");
    for name in NAMES {
        print!(" {name:>10}");
    }
    println!(" {:>12}", "next best");
    let row = |name: &str, count: usize, best: &[f64; 7]| {
        print!("{name:16} {count:>7}");
        for b in best {
            print!(" {b:>10.2}");
        }
        // against the fastest of the others (the last column is this crate's own full sweep)
        let (other, other_name) = (0..5).map(|k| (best[k], NAMES[k])).fold((f64::INFINITY, ""), |a, b| if b.0 < a.0 { b } else { a });
        println!(" {:>5.2}x {other_name}", other / best[5]);
    };
    for (name, lo, hi, holes) in groups {
        if only.as_deref().is_some_and(|o| o != name) {
            continue;
        }
        let set: Vec<usize> = (0..polygons.len()).filter(|&i| { let n = polygons[i].data.len() / 2; n >= lo && n <= hi && !polygons[i].holes.is_empty() == holes }).collect();
        let mut best = [f64::INFINITY; 7];
        let mut sink = 0usize;
        macro_rules! time {
            ($slot:expr, $i:ident, $body:expr) => {{
                let start = Instant::now();
                for &$i in &set {
                    sink += $body;
                }
                best[$slot] = best[$slot].min(start.elapsed().as_secs_f64() * 1e3);
            }};
        }
        for _ in 0..runs {
            time!(0, i, { earcut.earcut(points[i].iter().copied(), &polygons[i].holes, &mut triangles); triangles.len() });
            time!(1, i, { let _ = glu.triangulate(&contours[i], &mut glu_points, &mut triangles); triangles.len() });
            time!(2, i, {
                lyon_out.vertices.clear();
                lyon_out.indices.clear();
                let _ = lyon.tessellate_path(&paths[i], &lyon_options, &mut BuffersBuilder::new(&mut lyon_out, |v: FillVertex| v.position().to_array()));
                lyon_out.indices.len()
            });
            time!(3, i, { itri.triangulate_into(&shapes[i], &mut itri_out); itri_out.indices.len() });
            time!(4, i, { itri.uncheck_triangulate_into(&shapes[i], &mut itri_out); itri_out.indices.len() });
            time!(5, i, { triangulator.triangulate(&polygons[i].data, &polygons[i].holes, 2, Rule::EvenOdd, &mut triangles, &mut added); triangles.len() });
            time!(6, i, { triangulator.crossing_only(&polygons[i].data, &polygons[i].holes, 2, Rule::EvenOdd, &mut triangles, &mut added); triangles.len() });
        }
        black_box(sink);
        for (total, b) in totals.iter_mut().zip(best) {
            *total += b;
        }
        row(name, set.len(), &best);
    }
    if only.is_none() {
        row("all", polygons.len(), &totals);
    }
}
