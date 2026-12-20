# triangulator

Triangulate closed contours in Rust with no runtime dependencies. Contours can form holes, touch, overlap or self-intersect

```sh
cargo add triangulator
```

```rust
use triangulator::{Rule, Triangulator};

let mut triangulator = Triangulator::new();
let (mut triangles, mut added) = (Vec::new(), Vec::new());

// a square with a square hole: flat x, y coordinates, and the vertex index where the hole starts
let data = [0., 0., 10., 0., 10., 10., 0., 10., 2., 2., 2., 8., 8., 8., 8., 2.];
triangulator.triangulate(&data, &[4], 2, Rule::NonZero, &mut triangles, &mut added);

assert_eq!(triangles.len(), 8 * 3); // three vertex indices per triangle
assert!(added.is_empty());          // x, y of vertices added at crossings; indexed after the input's
```

## API

`Triangulator::triangulate` takes flat coordinates, the starting vertex index of each additional contour, the number of coordinates per vertex, a fill rule and two output buffers. Pass `&[]` for a single contour

The method clears both buffers on each call and returns `true` on success. Reuse the same `Triangulator` and buffers across calls to retain their allocations

- `triangles` contains three vertex indices per triangle
- `added` contains the x and y coordinates of new intersections. Its first point has index `data.len() / dim`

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

Measured on 119,680 polygons taken from map vector tiles (buildings, land use, water and so on), grouped
by vertex count. Times are milliseconds for the whole group, best of 15 runs, on an Apple M2 Max with
rustc 1.92.0. Every library keeps its working memory and output buffers between polygons, and the input
is laid out beforehand in the form each one takes. Lower is better

The two tile benchmarks run separately. Each total sums the best time for each group. Ratios are calculated
before rounding the displayed times to two decimal places

### Rust libraries

| polygons | count | earcut | libtess | lyon | iTriangle | iTriangle, unchecked | **triangulator 0.0.3** | vs next best |
|---|--:|--:|--:|--:|--:|--:|--:|--:|
| 3–4 vertices | 39,163 | 1.07 | 10.55 | 8.22 | 12.99 | 10.75 | **0.53** | 2.03x |
| 5–8 | 32,290 | 3.06 | 15.72 | 14.77 | 19.77 | 13.71 | **2.63** | 1.16x |
| 9–12 | 17,143 | 4.38 | 14.05 | 15.54 | 18.87 | 12.04 | **3.64** | 1.20x |
| 13–16 | 8,432 | 4.28 | 9.49 | 11.04 | 13.24 | 8.14 | **2.55** | 1.68x |
| 17–24 | 7,563 | 7.02 | 12.53 | 15.23 | 18.23 | 10.79 | **3.23** | 2.17x |
| 25–40 | 4,545 | 8.51 | 11.47 | 14.48 | 17.87 | 10.13 | **3.33** | 2.56x |
| 41–80 | 1,918 | 9.16 | 8.47 | 11.22 | 14.08 | 7.71 | **2.62** | 2.95x |
| 81 and more | 485 | 4.27 | 4.99 | 7.03 | 8.68 | 4.69 | **1.73** | 2.47x |
| with holes, up to 80 | 6,265 | 27.30 | 21.17 | 26.08 | 46.26 | 18.15 | **6.07** | 2.99x |
| with holes, 81 and more | 1,876 | 151.70 | 75.84 | 105.27 | 181.10 | 62.62 | **22.13** | 2.83x |
| **all** | 119,680 | 220.74 | 184.27 | 228.88 | 351.10 | 158.71 | **48.46** | 3.28x |

#### Libraries and versions

| library | version | method | input that crosses itself |
|---|---|---|---|
| [earcut](https://crates.io/crates/earcut) | 0.4.12 | ear clipping | not handled |
| libtess | a Rust port of the GLU tessellator, not published | sweep | handled |
| [lyon_tessellation](https://crates.io/crates/lyon_tessellation) | 1.0.23 | sweep, `f32` coordinates | handled |
| [i_triangle](https://crates.io/crates/i_triangle) | 0.53.0 | sweep | handled |
| i_triangle, unchecked | 0.53.0 | the same with its validation off | not handled |
| triangulator | 0.0.3 | sweep | handled |

### Native C++ comparison

[earstrip](https://github.com/GLMap/earstrip) 0.5.0 uses vectorized ear clipping with a constrained
Delaunay fallback. Separate C++ and Rust binaries process the same polygons. The ratio is
earstrip time divided by triangulator time

| polygons | earstrip | **triangulator 0.0.3** | ratio |
|---|--:|--:|--:|
| 3–4 vertices | 0.68 | **0.37** | 1.83x |
| 5–8 | 2.76 | **2.59** | 1.06x |
| 9–12 | **3.05** | 3.32 | 0.92x |
| 13–16 | 2.62 | **2.45** | 1.07x |
| 17–24 | 3.72 | **3.22** | 1.16x |
| 25–40 | 3.93 | **3.04** | 1.29x |
| 41–80 | 3.40 | **2.42** | 1.40x |
| 81 and more | 2.79 | **1.72** | 1.62x |
| with holes, up to 80 | 11.96 | **5.74** | 2.08x |
| with holes, 81 and more | 94.44 | **22.42** | 4.21x |
| **all** | 129.35 | **47.30** | 2.73x |

### Input that crosses itself

This benchmark covers regression fixtures and randomly generated contours under both fill rules.
Times are milliseconds per group, best of 15 runs. “Wrong” counts failed triangulations and results
whose triangle area differs from the reference area

| polygons | rule | count | libtess | **triangulator 0.0.3** | ratio | libtess wrong | triangulator wrong |
|---|---|--:|--:|--:|--:|--:|--:|
| earcut's test fixtures | even-odd | 61 | 5.34 | **2.65** | 2.01x | 0 | 0 |
| earcut's test fixtures | nonzero | 61 | 5.34 | **2.71** | 1.97x | 0 | 0 |
| random, up to 12 vertices | even-odd | 27,498 | 47.97 | **23.93** | 2.00x | 0 | 0 |
| random, up to 12 vertices | nonzero | 27,498 | 47.91 | **24.08** | 1.99x | 0 | 0 |
| random, 13 and more | even-odd | 2,502 | 263.95 | **165.34** | 1.60x | 7 | 0 |
| random, 13 and more | nonzero | 2,502 | 266.83 | **165.47** | 1.61x | 6 | 0 |

### Reproducing

Run these commands from `rust/`. The Node script reads the shared fixtures and JavaScript implementation in this repository

```sh
node ../fixtures/export-cases.mjs                    # writes tiles.bin and cases.bin

cargo run --release --example bench_lean -- 15       # native tile benchmark
cargo run --release --example bench_paths            # convex rings and crossings
cargo run --release --example bench_batch            # median by thread count
tools/bench-earstrip.sh 15                           # optional C++ comparison

# the other Rust crates, and input that crosses itself
cargo run --release --manifest-path comparisons/Cargo.toml --example bench -- 15
cargo run --release --manifest-path comparisons/Cargo.toml --example bench_crossing -- 15
```

Only the optional `comparisons/` crate needs the unpublished libtess crate.
It expects a sibling checkout of `libtess-ts` next to the monorepo, with the Rust crate in
`libtess-rs/`. The library, correctness checks and lean benchmark build independently

## Correctness checks

From `rust/`, run

```sh
cargo test
node ../fixtures/export-cases.mjs
cargo run --example check        # areas against an independent reference, both fill rules
cargo run --example check_ring   # 2,000,000 random contours: never accepts one that intersects itself
```

Both are meant to be run in a debug build, where every index is bounds-checked

## License

MIT. See [LICENSE](LICENSE)
