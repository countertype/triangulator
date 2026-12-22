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

When rounding makes a crossing ambiguous, the sweep can retry with exact event ordering. This costs extra time and memory. Output coordinates are still binary64. If distinct events round to the same position or the retry cannot preserve triangle orientation, the call returns `None` or `false`, depending on the entry point.

### Local diagonal choice

On native targets, the planar sweep for more than 128 vertices remembers one thin triangle at a time. If a later triangle shares its diagonal, the sweep can replace that diagonal when the pair is convex and the in-circle test favors the alternative. The input vertices and boundary stay in place. Most diagonals receive no test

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

In the [sweep benchmarks](https://github.com/countertype/triangulator/blob/main/benchmarks/README.md#sweep-order), Rust 0.0.9 triangulated 119,680 integer map polygons in 47.265 ms and 1,247 large fractional polygons in 23.475 ms. Each time is the median of 17 passes after four warmups on one thread of an Apple M2 Max with rustc 1.92.0. The benchmark reuses the triangulator and output buffers.

### Matched samples

The following comparisons use Rust 0.0.7 at `f539506`. They provide historical results for matched inputs across libraries.

Apple M2 Max, rustc 1.92.0, one thread. Each cell gives the median of three process medians in milliseconds for the number of polygons in its column. The first three groups have 5–80 vertices. The large group has 81–512 vertices, with or without holes. Compare rows within a table. Each table includes only inputs that passed the checks for every participating method

#### Standard

| Method | Convex (1,000) | Other rings (1,000) | Holes (999) | Large (990) |
|---|---:|---:|---:|---:|
| triangulator | 0.043 | 0.284 | 1.077 | 4.477 |
| earcut | 0.080 | 0.633 | 4.286 | 14.839 |
| earcutr | 0.322 | 1.271 | 6.106 | 32.808 |
| lyon_tessellation | 0.392 | 1.436 | 4.301 | 19.388 |
| i_triangle | 0.061 | 0.671 | 2.813 | 11.722 |

#### CDT and refinement

| Method | Convex (1,000) | Other rings (995) | Holes (935) | Large (897) |
|---|---:|---:|---:|---:|
| triangulator CDT | 0.206 | 0.706 | 2.075 | 9.491 |
| earcut + refine | 0.210 | 1.254 | 5.518 | 20.474 |
| earcutr + refine | 0.480 | 1.902 | 7.455 | 37.325 |
| Spade | 2.079 | 5.920 | 14.150 | 61.048 |
| i_triangle | 0.227 | 1.514 | 4.654 | 20.017 |
| cdt | 2.706 | 6.431 | 13.580 | 51.600 |

Both refinement rows use earcut’s refiner. i_triangle runs with prepared inputs and its earcut option enabled. See the [full comparison](https://github.com/countertype/triangulator/blob/main/benchmarks/peers/README.md) for the adapters, exclusions, library versions and commands

### Native CDT

triangulator and five comparison paths processed the same 117,005 map polygons. Times are milliseconds for the complete set on an Apple M2 Max with rustc 1.92.0. The table uses the median of three runs. Each run rotates method order over four warmups and nine timed passes and reports the median

| Method | Milliseconds |
|---|---:|
| triangulator CDT | **66.417** |
| triangulator + earcut refiner | 86.391 |
| earcut 0.4.12 + earcut refiner | 134.673 |
| iTriangle 0.53.0, prepared input with earcut enabled | 150.706 |
| iTriangle 0.53.0, prepared input | 166.345 |
| iTriangle 0.53.0, input validation enabled | 263.788 |

All iTriangle runs enable Delaunay triangulation. Input conversion happens before timing. Each method reuses its buffers. The benchmark checks triangle count, area, edge pairing, boundary segments and local Delaunay legality with integer arithmetic before timing

Of 117,338 polygons with distinct coordinates, triangulator CDT passed every check. The triangle count differed from the count for an unsimplified boundary on 268 inputs for earcut and 76 for iTriangle with validation. Timings exclude the union of those inputs

### Standard triangulation

The Rust and C++ comparisons use the same triangulator source on an Apple M2 Max with rustc 1.92.0

The tile comparisons group 119,680 map polygons by vertex count and presence of holes. Each library reuses working memory and output buffers and receives inputs in its own format. Times are milliseconds per group, best of 15 runs. Lower is better

The Rust and C++ comparisons run separately. Each total sums the best time for each group. Ratios use the times before rounding to two decimal places

### Rust libraries

| Polygons | Count | earcut | libtess | lyon | iTriangle | iTriangle, unchecked | triangulator | vs next best |
|---|--:|--:|--:|--:|--:|--:|--:|--:|
| 3–4 vertices | 39,163 | 1.15 | 11.35 | 8.13 | 13.59 | 11.23 | **0.61** | 1.88× |
| 5–8 | 32,290 | 3.00 | 16.07 | 14.95 | 20.26 | 14.02 | **2.36** | 1.27× |
| 9–12 | 17,143 | 4.40 | 13.88 | 15.16 | 18.72 | 11.59 | **3.40** | 1.29× |
| 13–16 | 8,432 | 4.28 | 9.67 | 11.49 | 13.88 | 8.42 | **2.54** | 1.69× |
| 17–24 | 7,563 | 7.02 | 12.59 | 15.08 | 17.63 | 10.60 | **3.38** | 2.08× |
| 25–40 | 4,545 | 8.49 | 11.63 | 14.85 | 17.30 | 9.87 | **3.27** | 2.60× |
| 41–80 | 1,918 | 9.13 | 8.56 | 11.18 | 14.28 | 7.91 | **2.41** | 3.27× |
| 81 and more | 485 | 4.14 | 5.09 | 7.36 | 8.75 | 4.61 | **1.66** | 2.49× |
| with holes, up to 80 | 6,265 | 27.91 | 21.86 | 26.30 | 46.17 | 18.69 | **5.84** | 3.20× |
| with holes, 81 and more | 1,876 | 154.23 | 76.10 | 105.66 | 181.62 | 63.12 | **21.09** | 2.99× |
| **all** | 119,680 | 223.76 | 186.81 | 230.16 | 352.19 | 160.06 | **46.56** | 3.44× |

#### Libraries and versions

| library | version | method | input that crosses itself |
|---|---|---|---|
| [earcut](https://crates.io/crates/earcut) | 0.4.12 | ear clipping | not handled |
| [libtess](https://crates.io/crates/libtess) | 0.1.0 | GLU sweep | handled |
| [lyon_tessellation](https://crates.io/crates/lyon_tessellation) | 1.0.23 | sweep, `f32` coordinates | handled |
| [i_triangle](https://crates.io/crates/i_triangle) | 0.53.0 | sweep | handled |
| i_triangle, unchecked | 0.53.0 | the same with its validation off | not handled |
| triangulator | `f539506` | sweep | handled |

### Native C++ comparison

[Earstrip](https://github.com/GLMap/earstrip) uses vectorized ear clipping with a constrained
Delaunay fallback. Separate C++ and Rust binaries process the same polygons. The ratio is
Earstrip time divided by triangulator time. The tested `earstrip.hpp` has SHA-256 `72f79f63219a97ce79c0e9743316e47a6676c5ba56ead2a2579c621d553aa7a8`

| Polygons | Earstrip | triangulator | Ratio |
|---|--:|--:|--:|
| 3–4 vertices | 0.69 | **0.37** | 1.87× |
| 5–8 | 2.80 | **2.18** | 1.28× |
| 9–12 | 3.07 | **3.00** | 1.02× |
| 13–16 | 2.57 | **2.36** | 1.09× |
| 17–24 | 3.72 | **3.28** | 1.13× |
| 25–40 | 3.97 | **3.17** | 1.25× |
| 41–80 | 3.37 | **2.44** | 1.38× |
| 81 and more | 2.78 | **1.66** | 1.67× |
| with holes, up to 80 | 11.83 | **5.88** | 2.01× |
| with holes, 81 and more | 93.91 | **20.93** | 4.49× |
| **all** | 128.70 | **45.28** | 2.84× |

### Skia

On 119,680 map polygons, triangulator processed about **5.2× as many polygons per second** as Skia m124’s `GrTriangulator::PathToTriangles` with both outputs expanded to single-precision xy coordinates. This measures CPU triangulation of prepared linear paths, excluding rendering and geometry caches

| Fill rule | Skia | triangulator expanded | triangulator indexed |
|---|---:|---:|---:|
| Even-odd | 274.68 ms | 52.52 ms | 46.69 ms |
| Nonzero | 270.28 ms | 52.39 ms | 46.84 ms |

These are medians of 15 passes over the full fixture. The [full comparison](https://github.com/countertype/triangulator/blob/main/benchmarks/skia.md) includes self-intersections, area checks, triangle angles and output memory

### Input that crosses itself

This benchmark covers regression fixtures and randomly generated contours under both fill rules.
Times are milliseconds per group, best of 15 runs. “Wrong” counts failed triangulations and results
whose triangle area differs from the reference area

| Polygons | Rule | Count | libtess | triangulator | Ratio | libtess wrong | triangulator wrong |
|---|---|--:|--:|--:|--:|--:|--:|
| earcut's test fixtures | even-odd | 61 | 5.43 | **2.44** | 2.22× | 0 | 0 |
| earcut's test fixtures | nonzero | 61 | 5.34 | **2.45** | 2.18× | 0 | 0 |
| random, up to 12 vertices | even-odd | 27,498 | 47.31 | **24.65** | 1.92× | 0 | 0 |
| random, up to 12 vertices | nonzero | 27,498 | 47.91 | **24.95** | 1.92× | 0 | 0 |
| random, 13 and more | even-odd | 2,502 | 264.63 | **169.00** | 1.57× | 7 | 0 |
| random, 13 and more | nonzero | 2,502 | 273.89 | **169.83** | 1.61× | 6 | 0 |

### Parallel batches

`BatchTriangulator` processes independent polygons with nonzero fill. Times are median milliseconds over nine calls after checking each batch against serial output. Each call includes thread startup and joining, with input slices prepared and output allocations reused. The thread count includes the caller

| Threads | 119,680 tile polygons | 30,061 regression and random cases |
|---|--:|--:|
| 1 | 46.354 | 202.086 |
| 2 | 23.336 | 100.456 |
| 4 | 11.863 | 50.752 |
| 8 | 6.771 | 28.497 |
| 12 | 5.656 | 24.628 |

### Reproducing

Run these commands from `rust/`. The Node script reads the shared fixtures and JavaScript implementation in this repository

```sh
node ../fixtures/export-cases.mjs                    # writes tiles.bin and cases.bin

cargo run --release --example bench_lean -- 15       # native tile benchmark
cargo run --release --example bench_paths            # shared corners, fractional inputs and crossings
cargo run --release --example bench_paths -- --cdt   # same workloads with CDT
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

The [CDT regression suite](tests/fixtures/README.md) includes polygon and point-set cases adapted from Poly2Tri, cdt2d, Delaunator, Clipper2 and Earcut. Run it separately with `cargo test --test cdt`

Run both examples in a debug build to enable bounds checks in the sweep

## License

The library uses the [MIT license](LICENSE). The [test fixtures](tests/fixtures/README.md) retain their upstream licenses
