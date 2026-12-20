# triangulator

Triangulate closed contours in Rust with no runtime dependencies. Contours can form holes, touch, overlap or self-intersect

```sh
cargo add triangulator
```

```rust
use triangulator::{Rule, Triangulator};

let mut triangulator = Triangulator::new();
let (mut triangles, mut added) = (Vec::new(), Vec::new());

// The inner square starts at vertex 4 and winds in the opposite direction
let data = [0., 0., 10., 0., 10., 10., 0., 10., 2., 2., 2., 8., 8., 8., 8., 2.];
assert!(triangulator.triangulate(&data, &[4], 2, Rule::NonZero, &mut triangles, &mut added));

assert_eq!(triangles.len(), 8 * 3); // three vertex indices per triangle
assert!(added.is_empty());
```

## API

`Triangulator::triangulate` takes flat coordinates, the starting vertex index of each additional contour, the number of coordinates per vertex, a fill rule and two output buffers. Pass `&[]` for a single contour. Each contour closes automatically. Use a stride of at least two, with finite x and y coordinates first

The method clears both buffers on each call and returns `true` on success. Reuse the same `Triangulator` and buffers across calls to retain their allocations

- `triangles` contains three vertex indices per triangle
- `added` contains the x and y coordinates of new intersections. Its first point has index `data.len() / dim`. Each new point occupies two values even when the input stride is larger

For example, the bow tie below crosses at `(2, 2)`. Both triangles use vertex 4

```rust
let bow = [0., 0., 4., 4., 0., 4., 4., 0.];
assert!(triangulator.triangulate(&bow, &[], 2, Rule::NonZero, &mut triangles, &mut added));
assert_eq!(added, [2., 2.]);
```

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

The tables below describe the published crate. The current source also tries two fans on single contours of 7–12 packed xy pairs

Measurements use [triangulator 0.0.4](https://crates.io/crates/triangulator/0.0.4) (commit `78bc368`) on an Apple M2 Max with rustc 1.92.0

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
cargo run --release --manifest-path comparisons/Cargo.toml --example bench -- 15
cargo run --release --manifest-path comparisons/Cargo.toml --example bench_crossing -- 15
```

The optional `comparisons/` crate uses [libtess 0.1.0](https://crates.io/crates/libtess/0.1.0) from crates.io. The library, correctness checks and lean benchmark build independently

## Correctness checks

From `rust/`, run

```sh
cargo test
node ../fixtures/export-cases.mjs
cargo run --example check        # compare filled areas under both rules
cargo run --example check_ring   # check simplicity and area on 2,000,000 rings
```

Run both examples in a debug build to enable bounds checks in the sweep

## License

MIT. See [LICENSE](LICENSE)
