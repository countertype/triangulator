# Benchmarks

[Matched library comparisons](peers/README.md) · [Versions and weekly downloads](peers/README.md#library-selection-and-versions)

## V8 comparison

Run `npm run bench:wasm` to compare the JavaScript and compiled TypeScript packages with both WebAssembly profiles, Earcut and Earstrip. Install the Rust target with `rustup target add wasm32-unknown-unknown` first

Times are median milliseconds for a complete pass over each group on Node 25.5.0 (V8 14.1). The benchmark rotates call order and records 15 passes after four warmups. It checks area and indices before timing and includes per-polygon input and output copies. All triangulator variants use even-odd fill

| Group | Count | Earcut JS 3.2.5 | triangulator JS 0.0.5 | triangulator TS 0.0.5 | Earstrip WASM 0.5.0 | Compact WASM 0.0.2 | triangulator WASM 0.0.2 |
|---|--:|--:|--:|--:|--:|--:|--:|
| Strictly convex, 5–80 vertices | 1,000 | 0.126 | 0.070 | **0.069** | 0.117 | 0.134 | 0.094 |
| Other single rings, 5–80 vertices | 1,000 | 0.820 | 0.579 | 0.578 | 0.495 | 0.719 | **0.430** |
| With holes, 5–80 vertices | 1,000 | 5.244 | 1.920 | 1.948 | 2.837 | 2.354 | **1.460** |
| All polygons, 81–512 vertices | 1,000 | 31.064 | 12.436 | 12.199 | 14.919 | 10.438 | **6.855** |
| Full tile fixture | 119,680 | 441.216 | 119.927 | 119.886 | 189.717 | 112.556 | **77.418** |

The four samples exclude repeated coordinates. The full fixture includes triangles and quadrilaterals and runs separately. The [matched V8 comparison](peers/README.md#standard-triangulation-on-v8) uses the same initial samples, nine timed passes and additional libraries. The Rust and V8 groups can differ after validation

## Native constrained Delaunay triangulation

The [Rust CDT comparison](../rust/README.md#native-cdt) times six methods on the same 117,005 polygons. On an Apple M2 Max, the native CDT path took 67.32 ms. Running the ordinary sweep followed by the earcut refiner took 85.72 ms. Run `npm run fixtures` at the repository root, then run this command in `rust/`

```sh
cargo run --release --manifest-path comparisons/Cargo.toml --example bench_cdt
```

The [benchmark](../rust/comparisons/examples/bench_cdt.rs) checks each method on all distinct-coordinate inputs before selecting the common set. Each boundary edge must appear once. Each interior edge must pair with its reverse and pass the in-circle test. The verifier uses `i128` arithmetic on integer tile coordinates

## Node worker batches

Run `npm run bench:batch -- 8` for the JS 0.0.5 worker comparison. These are median milliseconds over nine passes with a warm pool, including input packing and completion of all workers. Iterating the output views and checking them against serial results happen outside the timer

| Input | Count | Serial JS | 8 workers | Speedup |
|---|--:|--:|--:|--:|
| Map polygons | 119,680 | 125.26 | 30.98 | 4.04x |
| Random contours | 20,000 | 318.17 | 71.96 | 4.42x |

The first tile batch took 205.98 ms including pool startup. The random contours use a separate 20,000-input fixture. See the [Rust batch measurements](../rust/README.md#parallel-batches) for native threads

## Sweep order

Run `node benchmarks/bench-paths.mjs` to time sampled figure eights, large tile polygons scaled to floating-point coordinates and the original tile fixture. The figure eights have one crossing and exercise the transition from the planar sweep to the crossing sweep

Pass a previous module as the last argument to compare two versions, for example `node benchmarks/bench-paths.mjs ../previous/js/src/index.js`. The benchmark alternates execution order, warms up for four rounds and reports the median of the next 17 rounds. Negative changes indicate less elapsed time

For Rust, run `npm run fixtures` from the repository root, then `cargo run --release --example bench_paths` from `rust/`. This measures the same four workloads with a reusable triangulator and output buffers, plus regular convex rings, octagons, single rings of 100–300 vertices and stars

The first four rows below use the same workloads in JS 0.0.5 and Rust 0.0.4. Both report median milliseconds over 17 passes after four warmups. JS returns a new index array for each polygon. Rust reuses the same buffers. A dash indicates a Rust-only workload

| Workload | Count | JS | Native Rust |
|---|---:|---:|---:|
| Figure eights, 16–128 vertices | 3,000 | 22.03 | 11.050 |
| Figure eights, 129–368 vertices | 700 | 16.19 | 5.533 |
| Scaled tiles, 129+ vertices | 1,247 | 55.88 | 23.436 |
| Original tiles | 119,680 | 113.91 | 47.842 |
| Convex rings, 9–128 vertices | 5,000 | — | 2.898 |
| Convex octagons | 45,000 | — | 1.408 |
| Single rings, 100–300 vertices | 35 | — | 25.665 |
| Stars, 127 vertices with step 61 | 10 | — | 11.641 |

## Small single rings

Run `node benchmarks/bench-small.mjs` to measure every single ring in the tile fixture through 16 vertices. An optional path to an earlier `js/src/index.js` adds a column for that version. The `direct` column counts rings that finish in `fan.js`. Each method returns an index array and its triangle area is checked before timing

The table uses five fresh Node 25.5.0 processes (V8 14.1), each comparing all three implementations. Each process rotates the methods through four warmups and 15 timed passes. A pass repeats the group to process at least 16,000 rings. Times are the median of the five process medians, in nanoseconds per polygon. The last column gives the smallest ratio of Earcut time to triangulator 0.0.5 time within any one process

| Vertices | Rings | Direct | Earcut 3.2.5 | triangulator 0.0.4 | triangulator 0.0.5 | Minimum ratio |
|---|---:|---:|---:|---:|---:|---:|
| 3–4 | 39,163 | 39,153 | 84.2 | 37.9 | 36.6 | 1.76× |
| 5–8 | 32,290 | 28,660 | 244.3 | 213.3 | 173.7 | 1.26× |
| 9–12 | 17,143 | 10,097 | 556.5 | 517.8 | 403.5 | 1.15× |
| 13–16 | 8,432 | 83 | 923.5 | 732.8 | 749.1 | 1.06× |
| 5 | 9,345 | 9,133 | 147.0 | 94.7 | 100.7 | 1.30× |
| 6 | 9,219 | 7,680 | 201.9 | 137.2 | 143.1 | 1.17× |
| 7 | 6,936 | 6,446 | 250.9 | 248.5 | 163.9 | 1.27× |
| 8 | 6,790 | 5,401 | 323.2 | 356.8 | 214.1 | 1.46× |
| 9 | 5,176 | 4,150 | 422.9 | 415.6 | 281.0 | 1.32× |
| 10 | 4,759 | 3,002 | 485.9 | 467.7 | 323.0 | 1.30× |
| 11 | 3,855 | 2,068 | 569.7 | 515.4 | 404.6 | 1.20× |
| 12 | 3,353 | 877 | 664.4 | 564.4 | 509.4 | 1.10× |

The first four rows time mixed sizes in fixture order. The remaining rows time each size from 5 to 12 separately. The 9–12 vertex group now has 10,097 direct triangulations, up from 433 in 0.0.4. Timings include selecting diagonals from the turn pattern and checking both fans against the current coordinates

## JavaScript sweep comparison

Run `node benchmarks/bench-sweeps.mjs` from the root, or `node benchmarks/evaluate-fast.mjs` to benchmark before running the JavaScript tests

The first table counts how often each stage accepts a polygon. The second times the current dispatcher and several alternatives. The [five-stage baseline](baseline/index.mjs) shares the current fan and crossing implementations. The fan-and-crossing variant skips the planar sweeps

These are median milliseconds over seven passes on Node 25.5.0 after four warmups, with even-odd fill and rotating method order. Pass an odd number of rounds to change the default of seven

| Input | Count | Five stages | Fan and crossing | JS 0.0.5 |
|---|--:|--:|--:|--:|
| Map polygons | 119,680 | 141.708 | 222.625 | 114.985 |
| Bow ties | 1,000 | 4.378 | 3.319 | 3.821 |

## Skia

The [native Skia comparison](skia.md) measures CPU triangulation with and without expanding the Rust output into float vertices. It also reports triangle angles, zero-area triangles, output memory and area checks under both fill rules

## Triangle quality

Run `node benchmarks/quality.mjs` to measure the smallest angle in each output triangle across the tile fixture. Each triangle contributes equally to the mean and to the percentages below 1° and 5°. The first two rows cover quadrilaterals and polygons with at least 129 vertices. The last row includes all sizes

## Command line

Run from the repository root after `npm ci`. The comparison libraries are development dependencies

| Command | Workload |
| --- | --- |
| `npm run bench:peers:web` | JavaScript, compiled TypeScript and WASM, standard and refined. Install the [optional benchmark packages](peers/README.md#reproducing-the-comparison) first |
| `npm run bench:peers:rust` | Native Rust, standard and constrained Delaunay |
| `node fixtures/check-cdt.mjs` | Rebuild the cdt2d reference meshes in memory and verify Delaunator on a convex sample |
| `npm run bench` | JavaScript libraries on four groups of 1,000 polygons |
| `npm run bench:crossing` | JS and libtess-ts on 20,000 random contours under each rule |
| `node benchmarks/bench-vs-earcut.mjs` | JS and Earcut on the full tile fixture |
| `node benchmarks/bench-small.mjs` | Single rings with 3–16 vertices, grouped and by individual size |
| `node benchmarks/bench-sweeps.mjs` | JS sweep selection, fallback counts and timings |
| `npm run bench:wasm` | JS, compiled TS, WASM, Earcut and Earstrip on four samples and the full fixture |
| `npm run bench:batch -- 8` | Serial JS and eight Node workers on map and random inputs |
| `npm run bench:skia` | Skia m124 and native Rust on Apple Silicon (macOS) |
| `npm run bench:rust` | Rust and the earcut crate on the full tile fixture |

The [Rust README](../rust/README.md#reproducing) lists commands for native Rust, C++, batch and self-intersection comparisons. Run `npm test` to compare the JS and compiled TS meshes under both fill rules
