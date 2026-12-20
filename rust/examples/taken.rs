//! How many of the tile polygons the small sweep takes, by kind: the rest go on to the full sweep, having
//! cost the time it took to find out
//!
//!     cargo run --release --example taken

mod common;
use triangulator::{Rule, Triangulator};

fn main() {
    let polygons = common::read("tiles.bin");
    let mut triangulator = Triangulator::new();
    let mut triangles = Vec::new();
    println!("{:28} {:>8} {:>8} {:>9} {:>9} {:>22}", "polygons of 5 to 128", "count", "taken", "vertices", "taken", "not taken, shared point");
    for (name, holes) in [("one ring", false), ("with holes", true)] {
        let (mut count, mut taken, mut vertices, mut taken_vertices, mut shared) = (0, 0, 0, 0, 0);
        for p in &polygons {
            let n = p.data.len() / 2;
            if n < 5 || n > 128 || p.holes.is_empty() == holes {
                continue;
            }
            count += 1;
            vertices += n;
            if triangulator.ring_only(&p.data, &p.holes, 2, Rule::EvenOdd, &mut triangles) {
                taken += 1;
                taken_vertices += n;
            } else {
                // Count declined inputs with repeated points separately
                let mut points: Vec<(u64, u64)> = p.data.chunks_exact(2).map(|c| (c[0].to_bits(), c[1].to_bits())).collect();
                points.sort_unstable();
                shared += points.windows(2).any(|w| w[0] == w[1]) as usize;
            }
        }
        println!("{name:28} {count:>8} {taken:>8} {vertices:>9} {taken_vertices:>9} {shared:>22}");
    }
}
