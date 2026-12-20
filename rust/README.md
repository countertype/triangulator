# triangulator

Triangulate closed contours in Rust with no runtime dependencies. Contours can form holes, touch, overlap or self-intersect

```sh
cargo add triangulator
```

```rust
use triangulator::{triangulate, Rule};

let square = [0., 0., 10., 0., 10., 10., 0., 10.];
let (triangles, added) = triangulate(&square, &[], 2, Rule::NonZero).unwrap();
assert_eq!(triangles.len(), 6);
assert!(added.is_empty());
```

## API

The following examples use the current source. The `Polygon` methods and constrained Delaunay triangulation are unreleased

| Use | Triangulation | Constrained Delaunay |
|---|---|---|
| One polygon | `polygon.triangulate()` | `polygon.cdt()` |
| Reuse buffers | `worker.triangulate_into(polygon, &mut mesh)` | `worker.cdt_into(polygon, &mut mesh)` |
| Independent polygons | `batch.triangulate(&polygons)` | `batch.cdt(&polygons)` |

`Polygon` borrows flat coordinates. Each vertex starts with finite x and y coordinates, followed by any extra values up to the stride `dim`. Each entry in `hole_indices` is the first vertex index of an additional contour. Each contour closes automatically

```rust
use triangulator::{Mesh, Polygon, Triangulator};

let data = [0., 0., 10., 0., 10., 10., 0., 10., 2., 2., 2., 8., 8., 8., 8., 2.];
let polygon = Polygon { hole_indices: &[4], ..Polygon::new(&data) };
let mut worker = Triangulator::new();
let mut mesh = Mesh::default();
assert!(worker.cdt_into(polygon, &mut mesh));
assert_eq!(mesh.triangles.len(), 8 * 3);

let bow = Polygon::new(&[0., 0., 4., 4., 0., 4., 4., 0.]);
assert!(worker.triangulate_into(bow, &mut mesh));
assert_eq!(mesh.added, [2., 2.]);
```

One-shot calls return `Option<Mesh>`. Both `_into` methods clear the output buffers and return `true` on success. The original `Triangulator::triangulate` method accepts separate index and intersection buffers

- `mesh.triangles` contains three vertex indices per triangle
- `mesh.added` contains new intersections as xy pairs regardless of the input stride. Their indices start at `data.len() / dim`. Both triangles of the bow tie above use vertex 4

### Constrained Delaunay triangulation

`cdt()` preserves the boundary of the region selected by the fill rule. A contour inside a solid region can disappear under nonzero fill. The method adds vertices at crossings as needed and introduces no other points. It accepts polygon contours rather than an arbitrary list of internal constraints

Triangles and simple quadrilaterals need at most one diagonal. For larger inputs, the planar sweep records the neighboring triangle along each unfinished edge. When contours cross, the full sweep resolves the fill first. Grouping triangle corners by vertex then lets the algorithm pair shared edges in linear time

An interior edge flips only when the opposite vertex lies strictly inside the neighboring triangle’s circumcircle. Cocircular points retain their existing diagonal. When the floating-point sign is uncertain, the test uses exact arithmetic on the stored coordinates. Intersection coordinates themselves are still rounded to `f64`

### Independent polygons

`BatchTriangulator` processes independent polygons in parallel and keeps results in input order.
Pass all contours of a shape together so its holes, overlaps and winding are resolved in one call

```rust
use triangulator::{BatchTriangulator, Polygon, Rule};

let mut batch = BatchTriangulator::new();
let inputs = [
    Polygon::new(&[0., 0., 4., 4., 0., 4., 4., 0.]),
    Polygon {
        data: &[0., 0., 8., 0., 8., 8., 0., 8., 2., 2., 6., 2., 6., 6., 2., 6.],
        hole_indices: &[4],
        dim: 2,
        rule: Rule::EvenOdd,
    },
];
let results = batch.triangulate(&inputs);
assert_eq!(results[0].as_ref().unwrap().added, [2., 2.]);
assert_eq!(results[1].as_ref().unwrap().triangles.len(), 24);
```

Each entry is `Some(Mesh)` on success or `None` if that polygon failed. The returned slice borrows
the batch’s output buffers. Reuse the batch across calls to retain those buffers and each worker’s
workspace. Threads start and join within each call, so small batches may run faster on one thread

`BatchTriangulator::new()` uses the available parallelism. Use `BatchTriangulator::with_threads(n)`
to cap the thread count including the caller. Set it to 1 for serial execution

## Fill rules

- `Rule::NonZero` (default) fills regions where the total winding is nonzero. Opposite windings cancel
- `Rule::EvenOdd` toggles the fill each time a ray crosses a contour, regardless of direction

In the square example, the contours wind in opposite directions, so both rules leave a hole. Reverse the inner contour and only `Rule::EvenOdd` leaves a hole

[Algorithm](https://github.com/countertype/triangulator#the-algorithm) · [Sources](https://github.com/countertype/triangulator#sources)

## Speed

### Native CDT

The unreleased Rust implementation and five comparison paths processed the same 117,005 map polygons. Times are milliseconds for the complete set on an Apple M2 Max with rustc 1.92.0. The table uses the median of three runs. Each run rotates method order over four warmups and nine timed passes and reports the median

| Method | Milliseconds |
|---|---:|
| Triangulator CDT | **67.322** |
| Triangulator + earcut refiner | 85.722 |
| earcut 0.4.12 + earcut refiner | 133.691 |
| iTriangle 0.53.0, prepared input with earcut enabled | 148.499 |
| iTriangle 0.53.0, prepared input | 164.913 |
| iTriangle 0.53.0, input validation enabled | 262.003 |

All iTriangle runs enable Delaunay triangulation. Input conversion happens before timing. Each method reuses its buffers. The benchmark checks triangle count, area, edge pairing, boundary segments and local Delaunay legality with integer arithmetic before timing

Of 117,338 polygons with distinct coordinates, Triangulator CDT passed every check. The triangle count differed from the count for an unsimplified boundary on 268 inputs for earcut and 76 for iTriangle with validation. Timings exclude the union of those inputs

### Standard triangulation

The following measurements use [triangulator 0.0.4](https://crates.io/crates/triangulator/0.0.4) (commit `78bc368`) on an Apple M2 Max with rustc 1.92.0

The tile comparisons group 119,680 map polygons by vertex count and presence of holes. Each library reuses working memory and output buffers and receives inputs in its own format. Times are milliseconds per group, best of 15 runs. Lower is better

The Rust and C++ comparisons run separately. Each total sums the best time for each group. Ratios use the times before rounding to two decimal places

### Rust libraries

| Polygons | Count | earcut | libtess | lyon | iTriangle | iTriangle, unchecked | triangulator 0.0.4 | vs next best |
|---|--:|--:|--:|--:|--:|--:|--:|--:|
| 3–4 vertices | 39,163 | 1.14 | 10.75 | 8.43 | 13.20 | 10.89 | **0.58** | 1.97x |
| 5–8 | 32,290 | 3.08 | 15.77 | 14.98 | 19.98 | 14.19 | **2.72** | 1.13x |
| 9–12 | 17,143 | 4.43 | 13.72 | 15.20 | 18.31 | 11.45 | **3.60** | 1.23x |
| 13–16 | 8,432 | 4.44 | 9.62 | 11.37 | 13.18 | 8.10 | **2.45** | 1.82x |
| 17–24 | 7,563 | 6.84 | 12.23 | 14.93 | 18.05 | 10.54 | **3.44** | 1.99x |
| 25–40 | 4,545 | 8.43 | 11.71 | 15.07 | 18.02 | 10.03 | **3.29** | 2.56x |
| 41–80 | 1,918 | 9.17 | 8.78 | 11.47 | 14.44 | 7.73 | **2.46** | 3.14x |
| 81 and more | 485 | 4.19 | 5.10 | 7.26 | 8.69 | 4.63 | **1.67** | 2.51x |
| with holes, up to 80 | 6,265 | 27.46 | 21.10 | 26.45 | 45.32 | 18.40 | **5.83** | 3.15x |
| with holes, 81 and more | 1,876 | 152.95 | 74.09 | 104.69 | 180.39 | 63.40 | **20.75** | 3.06x |
| **all** | 119,680 | 222.13 | 182.86 | 229.84 | 349.57 | 159.36 | **46.79** | 3.41x |

#### Libraries and versions

| library | version | method | input that crosses itself |
|---|---|---|---|
| [earcut](https://crates.io/crates/earcut) | 0.4.12 | ear clipping | not handled |
| [libtess](https://crates.io/crates/libtess) | 0.1.0 | GLU sweep | handled |
| [lyon_tessellation](https://crates.io/crates/lyon_tessellation) | 1.0.23 | sweep, `f32` coordinates | handled |
| [i_triangle](https://crates.io/crates/i_triangle) | 0.53.0 | sweep | handled |
| i_triangle, unchecked | 0.53.0 | the same with its validation off | not handled |
| triangulator | 0.0.4 | sweep | handled |

### Native C++ comparison

[earstrip](https://github.com/GLMap/earstrip) 0.5.0 uses vectorized ear clipping with a constrained
Delaunay fallback. Separate C++ and Rust binaries process the same polygons. The ratio is
earstrip time divided by triangulator time

| Polygons | Earstrip | triangulator 0.0.4 | Ratio |
|---|--:|--:|--:|
| 3–4 vertices | 0.69 | **0.38** | 1.85x |
| 5–8 | 2.75 | **2.56** | 1.08x |
| 9–12 | **3.07** | 3.53 | 0.87x |
| 13–16 | 2.53 | **2.36** | 1.07x |
| 17–24 | 3.72 | **3.19** | 1.16x |
| 25–40 | 3.92 | **3.16** | 1.24x |
| 41–80 | 3.39 | **2.37** | 1.43x |
| 81 and more | 2.76 | **1.62** | 1.70x |
| with holes, up to 80 | 11.72 | **5.49** | 2.14x |
| with holes, 81 and more | 93.58 | **20.80** | 4.50x |
| **all** | 128.14 | **45.45** | 2.82x |

### Skia

On 119,680 map polygons, Triangulator processed about **5.1× as many polygons per second** as Skia m124’s `GrTriangulator::PathToTriangles` with both outputs expanded to single-precision xy coordinates. This measures CPU triangulation of prepared linear paths, excluding rendering and geometry caches

| Fill rule | Skia | Triangulator expanded | Triangulator indexed |
|---|---:|---:|---:|
| Even-odd | 272.53 ms | 52.91 ms | 47.30 ms |
| Nonzero | 273.12 ms | 53.25 ms | 47.08 ms |

These are medians of 15 passes over the full fixture. The [full comparison](https://github.com/countertype/triangulator/blob/main/benchmarks/skia.md) includes self-intersections, area checks, triangle angles and output memory

### Input that crosses itself

This benchmark covers regression fixtures and randomly generated contours under both fill rules.
Times are milliseconds per group, best of 15 runs. “Wrong” counts failed triangulations and results
whose triangle area differs from the reference area

| Polygons | Rule | Count | libtess | triangulator 0.0.4 | Ratio | libtess wrong | triangulator wrong |
|---|---|--:|--:|--:|--:|--:|--:|
| earcut's test fixtures | even-odd | 61 | 5.33 | **2.64** | 2.02x | 0 | 0 |
| earcut's test fixtures | nonzero | 61 | 5.33 | **2.63** | 2.02x | 0 | 0 |
| random, up to 12 vertices | even-odd | 27,498 | 47.22 | **24.10** | 1.96x | 0 | 0 |
| random, up to 12 vertices | nonzero | 27,498 | 47.59 | **24.04** | 1.98x | 0 | 0 |
| random, 13 and more | even-odd | 2,502 | 258.21 | **163.03** | 1.58x | 7 | 0 |
| random, 13 and more | nonzero | 2,502 | 269.36 | **165.73** | 1.63x | 6 | 0 |

### Parallel batches

`BatchTriangulator` processes independent polygons with nonzero fill. Times are median milliseconds over nine calls after checking each batch against serial output. Each call includes thread startup and joining, with input slices prepared and output allocations reused. The thread count includes the caller

| Threads | 119,680 tile polygons | 30,061 regression and random cases |
|---|--:|--:|
| 1 | 46.405 | 196.753 |
| 2 | 23.157 | 98.605 |
| 4 | 11.803 | 49.744 |
| 8 | 6.980 | 26.058 |
| 12 | 5.103 | 20.821 |

### Reproducing

Run these commands from `rust/`. The Node script reads the shared fixtures and JavaScript implementation in this repository

```sh
node ../fixtures/export-cases.mjs                    # writes tiles.bin and cases.bin

cargo run --release --example bench_lean -- 15       # native tile benchmark
cargo run --release --example bench_paths            # convex rings and crossings
cargo run --release --example bench_batch            # median by thread count
tools/bench-skia.sh 15                               # Skia m124 on Apple Silicon macOS
tools/bench-earstrip.sh 15                           # optional C++ comparison

# the other Rust crates, and input that crosses itself
cargo run --release --manifest-path comparisons/Cargo.toml --example bench_cdt
cargo run --release --manifest-path comparisons/Cargo.toml --example bench -- 15
cargo run --release --manifest-path comparisons/Cargo.toml --example bench_crossing -- 15
```

The optional `comparisons/` crate uses [libtess 0.1.0](https://crates.io/crates/libtess/0.1.0) from crates.io. The library, correctness checks and lean benchmark build independently

## Correctness checks

From `rust/`, run

```sh
cargo test
node ../fixtures/export-cases.mjs
cargo run --example check        # check areas with and without CDT under both rules
cargo run --example check_ring   # check simplicity and area on 2,000,000 rings
```

Run both examples in a debug build to enable bounds checks in the sweep

## License

The library uses the [MIT license](LICENSE). The Clipper2 [regression inputs](tests/fixtures/clipper2/README.md) retain the [Boost Software License](tests/fixtures/clipper2/LICENSE). The near-cocircular Earcut fixture retains the [ISC license](tests/fixtures/earcut/LICENSE)
