//! The fan and the ring sweep must only take a ring that is simple, and the triangles must have the ring's
//! area exactly. Random rings on small grids (mostly not simple), rings around a circle with dents, some
//! going around twice, against a test of every pair of edges

use triangulator::Triangulator;

/// No two edges of the ring touch or cross, other than neighbors at the vertex they share
fn is_simple(c: &[f64]) -> bool {
    let n = c.len() / 2;
    let p = |i: usize| (c[2 * (i % n)], c[2 * (i % n) + 1]);
    let orient = |a: (f64, f64), b: (f64, f64), q: (f64, f64)| (b.0 - a.0) * (q.1 - a.1) - (b.1 - a.1) * (q.0 - a.0);
    let on = |a: (f64, f64), b: (f64, f64), q: (f64, f64)| a.0.min(b.0) <= q.0 && q.0 <= a.0.max(b.0) && a.1.min(b.1) <= q.1 && q.1 <= a.1.max(b.1);
    for i in 0..n {
        let (a, b) = (p(i), p(i + 1));
        if a == b {
            return false;
        }
        // the next edge doesn't fold back onto this one
        let c2 = p(i + 2);
        if orient(a, b, c2) == 0.0 && (b.0 - a.0) * (c2.0 - b.0) + (b.1 - a.1) * (c2.1 - b.1) <= 0.0 {
            return false;
        }
        for j in i + 2..n {
            if i == 0 && j == n - 1 {
                continue; // neighbors around the end
            }
            let (c1, d) = (p(j), p(j + 1));
            let (o1, o2, o3, o4) = (orient(a, b, c1), orient(a, b, d), orient(c1, d, a), orient(c1, d, b));
            let crossing = (o1 > 0.0) != (o2 > 0.0) && (o3 > 0.0) != (o4 > 0.0) && o1 != 0.0 && o2 != 0.0 && o3 != 0.0 && o4 != 0.0;
            let touching = (o1 == 0.0 && on(a, b, c1)) || (o2 == 0.0 && on(a, b, d)) || (o3 == 0.0 && on(c1, d, a)) || (o4 == 0.0 && on(c1, d, b));
            if crossing || touching {
                return false;
            }
        }
    }
    true
}

fn main() {
    let mut seed = 17u32;
    let mut random = move || {
        seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
        seed as f64 / 4294967296.0
    };
    let mut triangulator = Triangulator::new();
    let mut triangles = Vec::new();
    let total = 2_000_000;
    let (mut simple, mut taken, mut not_simple, mut bad_area, mut missed) = (0, 0, 0, 0, 0);
    for k in 0..total {
        let mut c = Vec::new();
        if k % 3 == 2 {
            let n = 5 + (random() * 60.0) as usize;
            let turns = if random() < 0.1 { 2.0 } else { 1.0 };
            for i in 0..n {
                let t = 2.0 * std::f64::consts::PI * turns * i as f64 / n as f64;
                let r = 60.0 + 60.0 * random();
                c.push((100.0 * r * t.cos()).round());
                c.push((100.0 * r * t.sin()).round());
            }
        } else {
            let n = 3 + (random() * 9.0) as usize;
            let grid = if k % 2 == 1 { 8.0 } else { 40.0 };
            for _ in 0..2 * n {
                c.push((random() * grid).floor());
            }
        }
        let is = is_simple(&c);
        simple += is as u32;
        if !triangulator.simple_ring_only(&c, 2, &mut triangles) {
            missed += is as u32;
            if is && missed <= 3 {
                println!("simple but not taken: {c:?}");
            }
            continue;
        }
        taken += 1;
        if !is {
            not_simple += 1;
            if not_simple <= 3 {
                println!("took a ring that is not simple: {c:?}");
            }
            continue;
        }
        let n = c.len() / 2;
        let ring_area: f64 = (0..n).map(|i| { let j = (i + 1) % n; c[2 * i] * c[2 * j + 1] - c[2 * j] * c[2 * i + 1] }).sum::<f64>().abs() / 2.0;
        let area: f64 = triangles
            .chunks_exact(3)
            .map(|t| {
                let p = |i: u32| (c[2 * i as usize], c[2 * i as usize + 1]);
                let (a, b, d) = (p(t[0]), p(t[1]), p(t[2]));
                ((b.0 - a.0) * (d.1 - a.1) - (b.1 - a.1) * (d.0 - a.0)).abs() / 2.0
            })
            .sum();
        if area != ring_area || triangles.len() > 3 * (n - 2) {
            bad_area += 1;
            if bad_area <= 3 {
                println!("wrong area {area} for {ring_area}: {c:?}");
            }
        }
    }
    println!("{total} rings, {simple} simple: {taken} taken, {missed} simple ones not taken, {not_simple} taken that aren't simple, {bad_area} with a wrong area");
    std::process::exit((not_simple > 0 || bad_area > 0) as i32);
}
