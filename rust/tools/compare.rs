//! Compare complete dispatchers on identical input, including retries.
//! Run through compare.sh with the original lib.rs as its argument
#[allow(dead_code)]
#[path = "../examples/common/mod.rs"]
mod common;

use common::Polygon;
use std::hint::black_box;
use std::time::Instant;

fn shared(p: &Polygon) -> bool {
    let mut points: Vec<_> = p.data.chunks_exact(2).map(|xy| (xy[0].to_bits(), xy[1].to_bits())).collect();
    points.sort_unstable();
    points.windows(2).any(|w| w[0] == w[1])
}

fn main() {
    let tiles = common::read("tiles.bin");
    let cases = common::read("cases.bin");
    let mut all = Vec::new();
    let mut rings = Vec::new();
    let mut holes = Vec::new();
    let mut touching = Vec::new();
    let mut large = Vec::new();
    for p in &tiles {
        all.push(p);
        match p.data.len() / 2 {
            0..=4 => {}
            5..=128 if p.holes.is_empty() => rings.push(p),
            5..=128 => {
                holes.push(p);
                if shared(p) {
                    touching.push(p);
                }
            }
            _ => large.push(p),
        }
    }

    let (mut a, mut b) = (previous::Triangulator::new(), current::Triangulator::new());
    let (mut ta, mut va, mut tb, mut vb) = (vec![], vec![], vec![], vec![]);
    for (ra, rb) in [(previous::Rule::EvenOdd, current::Rule::EvenOdd), (previous::Rule::NonZero, current::Rule::NonZero)] {
        for (name, set) in [("tiles", &tiles), ("cases", &cases)] {
            for (i, p) in set.iter().enumerate() {
                let ok = a.triangulate(&p.data, &p.holes, 2, ra, &mut ta, &mut va);
                let done = b.triangulate(&p.data, &p.holes, 2, rb, &mut tb, &mut vb);
                assert!(ok == done && ta == tb && va == vb, "{name} #{i} {rb:?} changed");
            }
            println!("{} {name} {rb:?} results matched", set.len());
        }
        println!("{:<19} {:>8} {:>12} {:>12} {:>9}", "median ms", "polygons", "previous", "current", "change");
        for (name, set) in
            [("rings 5-128", &rings), ("holes 5-128", &holes), ("  shared subset", &touching), ("129+", &large), ("all tiles", &all)]
        {
            let mut times = [[0.; 13]; 2];
            for round in 0..15 {
                for k in [round % 2, 1 - round % 2] {
                    let start = Instant::now();
                    if k == 0 {
                        for p in set {
                            black_box(a.triangulate(&p.data, &p.holes, 2, ra, &mut ta, &mut va));
                            black_box((&ta, &va));
                        }
                    } else {
                        for p in set {
                            black_box(b.triangulate(&p.data, &p.holes, 2, rb, &mut tb, &mut vb));
                            black_box((&tb, &vb));
                        }
                    }
                    if round >= 2 {
                        times[k][round - 2] = start.elapsed().as_secs_f64() * 1000.;
                    }
                }
            }
            let [old, new] = times.map(|mut v| {
                v.sort_by(f64::total_cmp);
                v[6]
            });
            println!("{name:<19} {:>8} {old:>12.3} {new:>12.3} {:+8.1}%", set.len(), 100. * (new / old - 1.));
        }
    }
}
