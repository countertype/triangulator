//! Single-threaded CPU comparison against Skia m124's Ganesh triangulator

#[path = "../../examples/common/mod.rs"]
#[allow(dead_code)]
mod common;
use common::Polygon;
use std::{ffi::c_void, hint::black_box, time::Instant};
use triangulator::{Rule, Triangulator};

extern "C" {
    fn make_path(xy: *const f64, n: usize, holes: *const u32, h: usize, even_odd: bool) -> *mut c_void;
    fn drop_path(path: *mut c_void);
    fn make_buffer() -> *mut c_void;
    fn drop_buffer(buffer: *mut c_void);
    fn skia_triangles(path: *const c_void, buffer: *mut c_void, points: *mut *const [f32; 2]) -> i32;
    fn buffer_bytes(buffer: *const c_void) -> usize;
}

struct Path(*mut c_void);
impl Path {
    fn new(p: &Polygon, rule: Rule) -> Self {
        assert!(p.data.iter().all(|&v| (v as f32) as f64 == v), "use the --f32 fixtures");
        // The constructor copies all coordinates into a closed SkPath
        Self(unsafe {
            make_path(
                p.data.as_ptr(),
                p.data.len() / 2,
                p.holes.as_ptr(),
                p.holes.len(),
                rule == Rule::EvenOdd,
            )
        })
    }
}
impl Drop for Path {
    fn drop(&mut self) {
        unsafe { drop_path(self.0) }
    }
}

struct Buffer(*mut c_void);
impl Buffer {
    fn run(&mut self, path: &Path) -> &[[f32; 2]] {
        let mut ptr = std::ptr::null();
        let count = unsafe { skia_triangles(path.0, self.0, &mut ptr) };
        if count == 0 {
            return &[];
        }
        assert!(count > 0 && count % 3 == 0 && !ptr.is_null());
        // The allocator owns count initialized SkPoints until its next mutable borrow
        unsafe { std::slice::from_raw_parts(ptr, count as usize) }
    }
}
impl Drop for Buffer {
    fn drop(&mut self) {
        unsafe { drop_buffer(self.0) }
    }
}

#[derive(Default)]
struct Quality {
    triangles: usize,
    bytes: usize,
    angle: f64,
    thin: usize,
    degenerate: usize,
}

impl Quality {
    fn triangle(&mut self, a: [f64; 2], b: [f64; 2], c: [f64; 2]) -> f64 {
        let (x, y, u, v) = (b[0] - a[0], b[1] - a[1], c[0] - a[0], c[1] - a[1]);
        let twice = (x * v - y * u).abs();
        let (ab, ac, bc) = (x * x + y * y, u * u + v * v, (x - u) * (x - u) + (y - v) * (y - v));
        let dot = (ab + ac + bc) * 0.5 - ab.min(ac).min(bc);
        self.triangles += 1;
        if twice == 0. {
            self.degenerate += 1;
            return 0.;
        }
        let angle = twice.atan2(dot).to_degrees();
        self.angle += angle;
        self.thin += (angle < 5.) as usize;
        twice * 0.5
    }

    fn include(&mut self, q: Self) {
        self.triangles += q.triangles;
        self.bytes += q.bytes;
        self.angle += q.angle;
        self.thin += q.thin;
        self.degenerate += q.degenerate;
    }
}

#[derive(Default)]
struct RustMesh {
    engine: Triangulator,
    indices: Vec<u32>,
    added: Vec<f64>,
}
impl RustMesh {
    fn run(&mut self, p: &Polygon, rule: Rule) -> bool {
        self.engine
            .triangulate(&p.data, &p.holes, 2, rule, &mut self.indices, &mut self.added)
    }
    fn point(&self, p: &Polygon, v: u32) -> [f64; 2] {
        let i = v as usize * 2;
        let (data, j) = if i < p.data.len() {
            (&p.data, i)
        } else {
            (&self.added, i - p.data.len())
        };
        [data[j], data[j + 1]]
    }
}

fn check(name: &str, group: &[Polygon], paths: &[Path], rule: Rule, rounds: usize) {
    let mut sk = Buffer(unsafe { make_buffer() });
    let mut rust = RustMesh::default();
    let (mut sq, mut rq) = (Quality::default(), Quality::default());
    let (mut sk_fail, mut rust_fail, mut empty) = (0, 0, 0);
    let mut valid = Vec::new();
    let (mut strict_sk, mut strict_rust) = (0, 0);
    for (i, p) in group.iter().enumerate() {
        let want = if rule == Rule::EvenOdd { p.evenodd } else { p.nonzero };
        assert!(want.is_finite());
        let tolerance = 1e-5 * want.abs().max(1.);
        let mut s = Quality::default();
        let mesh = sk.run(&paths[i]);
        s.bytes = mesh.len() * 8;
        let mut area = 0.;
        for t in mesh.chunks_exact(3) {
            area += s.triangle(t[0].map(f64::from), t[1].map(f64::from), t[2].map(f64::from));
        }
        let sk_ok = (area - want).abs() <= tolerance;
        let mut r = Quality::default();
        let ok = rust.run(p, rule);
        r.bytes = rust.indices.len() * 4 + rust.added.len() * 8;
        assert_eq!(rust.indices.len() % 3, 0);
        let mut other = 0.;
        for t in rust.indices.chunks_exact(3) {
            other += r.triangle(rust.point(p, t[0]), rust.point(p, t[1]), rust.point(p, t[2]));
        }
        let rust_ok = ok && (other - want).abs() <= tolerance;
        let strict = 1e-7 * want.abs().max(1.);
        strict_sk += (!sk_ok || (area - want).abs() > strict) as usize;
        strict_rust += (!rust_ok || (other - want).abs() > strict) as usize;
        sk_fail += (!sk_ok) as usize;
        rust_fail += (!rust_ok) as usize;
        empty += (!sk_ok && mesh.is_empty()) as usize;
        if sk_ok && rust_ok {
            valid.push(i);
            sq.include(s);
            rq.include(r);
        }
    }
    assert!(!valid.is_empty());
    let mut expanded = Vec::<[f32; 2]>::new();
    let mut times = [Vec::new(), Vec::new(), Vec::new()];
    for pass in 0..rounds + 2 {
        for j in 0..3 {
            let method = (j + pass) % 3;
            let start = Instant::now();
            if method == 0 {
                for &i in &valid {
                    black_box(sk.run(&paths[i]));
                }
            } else {
                for &i in &valid {
                    let p = &group[i];
                    black_box(rust.run(p, rule));
                    if method == 2 {
                        // Match Skia's output format, including f32 conversion
                        expanded.clear();
                        expanded.extend(rust.indices.iter().map(|&v| rust.point(p, v).map(|x| x as f32)));
                        black_box(&expanded);
                    } else {
                        black_box((&rust.indices, &rust.added));
                    }
                }
            }
            let elapsed = start.elapsed();
            if pass >= 2 {
                times[method].push(elapsed);
            }
        }
    }
    let [a, b, c] = times.map(|mut ts| {
        ts.sort_unstable();
        ts[rounds / 2].as_secs_f64() * 1000.
    });
    println!(
        "{name} {rule:?} total={} matched={} failures={sk_fail}/{rust_fail} empty_skia={empty} \
         strict={strict_sk}/{strict_rust} ms={a:.3}/{b:.3}/{c:.3} ratio={:.2}/{:.2}",
        group.len(),
        valid.len(),
        a / b,
        a / c
    );
    println!(
        "  buffer_capacity_bytes skia={} rust={} expansion_extra={}",
        unsafe { buffer_bytes(sk.0) },
        rust.indices.capacity() * 4 + rust.added.capacity() * 8,
        expanded.capacity() * 8
    );
    for (label, q) in [("Skia", sq), ("Rust", rq)] {
        let n = (q.triangles - q.degenerate) as f64;
        println!(
            "  {label} triangles={} mean_min={:.3} below5={:.3}% degenerate={} output_bytes={}",
            q.triangles,
            q.angle / n,
            q.thin as f64 * 100. / n,
            q.degenerate,
            q.bytes
        );
    }
}

fn main() {
    let rounds: usize = std::env::args().nth(1).map_or(15, |v| v.parse().unwrap());
    assert!(rounds > 0 && rounds % 2 == 1);
    println!("Skia / Rust indexed / Rust expanded, median of {rounds} passes after two warmups");
    println!("Area checks at 1e-5 and 1e-7 (strict), Skia / Rust. Angle statistics omit zero-area triangles");
    for file in ["tiles.bin", "cases.bin"] {
        let input = common::read(&format!("target/skia/{file}"));
        for rule in [Rule::EvenOdd, Rule::NonZero] {
            let paths: Vec<_> = input.iter().map(|p| Path::new(p, rule)).collect();

            if file == "tiles.bin" {
                check("tiles", &input, &paths, rule, rounds);
            } else {
                // The exporter writes the 61 named cases before the seeded random contours
                check("fixtures", &input[..61], &paths[..61], rule, rounds);
                check("random", &input[61..], &paths[61..], rule, rounds);
            }
        }
    }
}
