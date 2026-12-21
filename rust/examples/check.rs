//! Check the port against the areas worked out by the JavaScript version's reference: every polygon in
//! cases.bin and tiles.bin, under both rules, with and without CDT and through `crossing` alone.
//! Run in a debug build as well, where every index is bounds-checked

mod common;
use triangulator::{Mesh, Polygon, Rule, Triangulator};

fn main() {
    let mut triangulator = Triangulator::new();
    let mut mesh = Mesh::default();
    let mut failed = false;
    for file in ["cases.bin", "tiles.bin"] {
        let polygons = common::read(file);
        for (rule, name) in [(Rule::EvenOdd, "even-odd"), (Rule::NonZero, "nonzero")] {
            for method in ["triangulate", "cdt", "crossing"] {
                let (mut right, mut wrong, mut gave_up, mut added_vertices) = (0, 0, 0, 0);
                for (index, p) in polygons.iter().enumerate() {
                    let want = if rule == Rule::EvenOdd { p.evenodd } else { p.nonzero };
                    let polygon = Polygon { data: &p.data, hole_indices: &p.holes, dim: 2, rule };
                    let done = match method {
                        "triangulate" => triangulator.triangulate_into(polygon, &mut mesh),
                        "cdt" => triangulator.cdt_into(polygon, &mut mesh),
                        _ => triangulator.crossing_only(&p.data, &p.holes, 2, rule, &mut mesh.triangles, &mut mesh.added),
                    };
                    if !done {
                        // the JavaScript version says no to the same ones: fewer than three vertices
                        if p.data.len() >= 6 {
                            gave_up += 1;
                            if gave_up <= 3 { println!("  gave up on {file} #{index}: {}", triangulator.reason()); }
                        }
                        continue;
                    }
                    added_vertices += mesh.added.len() / 2;
                    let got = common::area(&p.data, &mesh.added, &mesh.triangles);
                    let size = p.data.iter().fold(0.0f64, |m, v| m.max(v.abs()));
                    if (got - want).abs() <= 1e-7 * want.max(1.0).max(size * size * 1e-2) {
                        right += 1;
                    } else {
                        wrong += 1;
                        if wrong <= 3 { println!("  wrong area on {file} #{index}: {got} instead of {want}"); }
                    }
                }
                failed |= wrong > 0 || gave_up > 0;
                println!("{file:10} {name:8} {:12} {right} right, {wrong} wrong, {gave_up} given up, {added_vertices} vertices added", method);
            }
            // `planar` alone may say no, but what it takes has to come out right: it adds no
            // vertices, so anything with a crossing that it took would have the wrong area
            let (mut right, mut wrong, mut declined) = (0, 0, 0);
            for (index, p) in polygons.iter().enumerate() {
                let want = if rule == Rule::EvenOdd { p.evenodd } else { p.nonzero };
                if !triangulator.planar_only(&p.data, &p.holes, 2, rule, &mut mesh.triangles) {
                    declined += 1;
                    continue;
                }
                let got = common::area(&p.data, &[], &mesh.triangles);
                let size = p.data.iter().fold(0.0f64, |m, v| m.max(v.abs()));
                if (got - want).abs() <= 1e-7 * want.max(1.0).max(size * size * 1e-2) {
                    right += 1;
                } else {
                    wrong += 1;
                    if wrong <= 3 { println!("  planar: wrong area on {file} #{index}: {got} instead of {want}"); }
                }
            }
            failed |= wrong > 0;
            println!("{file:10} {name:8} {:12} {right} right, {wrong} wrong, {declined} not taken", "planar");
        }
    }
    std::process::exit(failed as i32);
}
