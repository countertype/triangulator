# Native Rust benchmarks

[Benchmarks by language](README.md) · [Matched samples](peers/README.md#native-rust) · [Reproduce the runs](#reproducing)

## Standard triangulation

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

## Native CDT

At `f539506`, triangulator and five comparison paths processed the same 117,005 map polygons. Times are milliseconds for the complete set on an Apple M2 Max with rustc 1.92.0. The table uses the median of three runs. Each run rotates method order over four warmups and nine timed passes and reports the median

| Method | Milliseconds |
|---|---:|
| triangulator CDT | **66.417** |
| triangulator + earcut refiner | 86.391 |
| earcut 0.4.12 + earcut refiner | 134.673 |
| iTriangle 0.53.0, prepared input with earcut enabled | 150.706 |
| iTriangle 0.53.0, prepared input | 166.345 |
| iTriangle 0.53.0, input validation enabled | 263.788 |

All iTriangle runs enable Delaunay triangulation. Input conversion happens before timing. Each method reuses its buffers. The [benchmark](../rust/comparisons/examples/bench_cdt.rs) checks triangle count and area before timing. Each boundary edge must appear once. Each interior edge must pair with its reverse and pass the in-circle test. The verifier uses `i128` arithmetic on integer tile coordinates.

Of 117,338 polygons with distinct coordinates, triangulator CDT passed every check. The triangle count differed from the count for an unsimplified boundary on 268 inputs for earcut and 76 for iTriangle with validation. Timings exclude the union of those inputs

## Skia

On 119,680 map polygons, triangulator processed about **5.2× as many polygons per second** as Skia m124’s `GrTriangulator::PathToTriangles` with both outputs expanded to single-precision xy coordinates. This measures CPU triangulation of prepared linear paths, excluding rendering and geometry caches

| Fill rule | Skia | triangulator expanded | triangulator indexed |
|---|---:|---:|---:|
| Even-odd | 274.68 ms | 52.52 ms | 46.69 ms |
| Nonzero | 270.28 ms | 52.39 ms | 46.84 ms |

These are medians of 15 passes over the full fixture. The [full comparison](skia.md) includes self-intersections, area checks, triangle angles and output memory

## Input that crosses itself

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

## Parallel batches

`BatchTriangulator` processes independent polygons with nonzero fill. Times are median milliseconds over nine calls after checking each batch against serial output. Each call includes thread startup and joining, with input slices prepared and output allocations reused. The thread count includes the caller

| Threads | 119,680 tile polygons | 30,061 regression and random cases |
|---|--:|--:|
| 1 | 46.354 | 202.086 |
| 2 | 23.336 | 100.456 |
| 4 | 11.863 | 50.752 |
| 8 | 6.771 | 28.497 |
| 12 | 5.656 | 24.628 |

## Reproducing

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
