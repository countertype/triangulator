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

### Rust libraries

| polygons | count | earcut | libtess | lyon | iTriangle | iTriangle, unchecked | **triangulator** | vs next best |
|---|--:|--:|--:|--:|--:|--:|--:|--:|
| 3–4 vertices | 39,163 | 1.14 | 10.66 | 8.18 | 13.86 | 11.99 | **0.56** | 2.0x |
| 5–8 | 32,290 | 3.19 | 15.98 | 14.91 | 20.30 | 14.42 | **2.65** | 1.2x |
| 9–12 | 17,143 | 4.58 | 13.79 | 15.33 | 18.76 | 11.65 | **3.61** | 1.3x |
| 13–16 | 8,432 | 4.48 | 9.63 | 11.41 | 13.26 | 8.25 | **2.68** | 1.7x |
| 17–24 | 7,563 | 6.83 | 12.08 | 14.72 | 17.91 | 10.46 | **3.59** | 1.9x |
| 25–40 | 4,545 | 8.64 | 11.48 | 14.85 | 17.80 | 9.97 | **3.45** | 2.5x |
| 41–80 | 1,918 | 9.00 | 8.58 | 11.32 | 13.90 | 7.64 | **2.57** | 3.0x |
| 81 and more | 485 | 4.10 | 5.05 | 7.15 | 8.60 | 4.56 | **1.70** | 2.4x |
| with holes, up to 80 | 6,265 | 27.86 | 21.29 | 25.83 | 45.08 | 17.89 | **6.10** | 2.9x |
| with holes, 81 and more | 1,876 | 151.17 | 74.70 | 104.27 | 179.33 | 62.63 | **21.96** | 2.9x |
| **all** | 119,680 | 221.00 | 183.25 | 227.97 | 348.80 | 159.44 | **48.88** | 3.3x |

What is being compared:

| library | version | method | input that crosses itself |
|---|---|---|---|
| [earcut](https://crates.io/crates/earcut) | 0.4.12 | ear clipping | not handled |
| libtess | a Rust port of the GLU tessellator, not published | sweep | handled |
| [lyon_tessellation](https://crates.io/crates/lyon_tessellation) | 1.0.23 | sweep, `f32` coordinates | handled |
| [i_triangle](https://crates.io/crates/i_triangle) | 0.53.0 | sweep | handled |
| i_triangle, unchecked | 0.53.0 | the same with its validation off | not handled |
| triangulator | this crate | sweep | handled |

### Native C++ comparison

[earstrip](https://github.com/GLMap/earstrip) 0.5.0 uses vectorized ear clipping with a constrained
Delaunay fallback. Separate C++ and Rust binaries process the same polygons. The ratio is
earstrip time divided by triangulator time

| polygons | earstrip | **triangulator** | ratio |
|---|--:|--:|--:|
| 3–4 vertices | 0.68 | **0.41** | 1.65x |
| 5–8 | 2.71 | **2.60** | 1.04x |
| 9–12 | **3.05** | 3.23 | 0.94x |
| 13–16 | 2.57 | **2.32** | 1.11x |
| 17–24 | 3.69 | **3.10** | 1.19x |
| 25–40 | 3.97 | **3.10** | 1.28x |
| 41–80 | 3.39 | **2.46** | 1.38x |
| 81 and more | 2.79 | **1.71** | 1.63x |
| with holes, up to 80 | 11.75 | **5.85** | 2.01x |
| with holes, 81 and more | 93.57 | **22.02** | 4.25x |
| **all** | 128.17 | **46.79** | 2.74x |

### Input that crosses itself

This benchmark covers regression fixtures and randomly generated contours under both fill rules.
“Wrong” counts results whose triangle area differs from the reference area

| polygons | rule | count | libtess | **triangulator** | ratio | libtess wrong | triangulator wrong |
|---|---|--:|--:|--:|--:|--:|--:|
| earcut's test fixtures | even-odd | 61 | 5.34 | **2.79** | 1.91x | 0 | 0 |
| earcut's test fixtures | nonzero | 61 | 5.32 | **2.86** | 1.86x | 0 | 0 |
| random, up to 12 vertices | even-odd | 27,498 | 47.16 | **31.40** | 1.50x | 0 | 0 |
| random, up to 12 vertices | nonzero | 27,498 | 47.81 | **31.80** | 1.50x | 0 | 0 |
| random, 13 and more | even-odd | 2,502 | 262.63 | **234.22** | 1.12x | 7 | 0 |
| random, 13 and more | nonzero | 2,502 | 270.74 | **232.58** | 1.16x | 6 | 0 |

### Reproducing

Run these commands from `rust/`. The Node script reads the shared fixtures and JavaScript implementation in this repository

```sh
node ../fixtures/export-cases.mjs                       # writes tiles.bin and cases.bin

cargo run --release --example bench_lean         # native tile benchmark
tools/bench-earstrip.sh                           # optional C++ comparison

# the other Rust crates, and input that crosses itself
cargo run --release --manifest-path comparisons/Cargo.toml --example bench
cargo run --release --manifest-path comparisons/Cargo.toml --example bench_crossing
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
