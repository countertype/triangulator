# Benchmarks

The [sweep timings](#sweep-order) and [WebAssembly measurements](#webassembly-comparison) cover the latest release in this checkout. The matched library comparisons use the earlier revision `f539506`. Each table identifies the workload and measurement procedure.

[Matched library comparisons](peers/README.md) · [Versions and weekly downloads](peers/README.md#library-selection-and-versions)

## JavaScript throughput on map polygons

On the full fixture of 119,680 vector-tile polygons, triangulator 0.0.10 processed **4.09× as many polygons per second** as Earcut 3.2.5. This corresponds to 75.5% less elapsed time. The ratio depends on polygon geometry and the runtime.

| Input | Polygons | Earcut (ms) | triangulator JS (ms) | Minified standalone (ms) | JS throughput vs Earcut |
|---|---:|---:|---:|---:|---:|
| Convex | 1,000 | 0.1238 | 0.0502 | 0.0521 | 2.47× |
| Other single rings | 1,000 | 0.8441 | 0.5345 | 0.5434 | 1.58× |
| With holes | 1,000 | 5.4330 | 1.6313 | 1.7050 | 3.33× |
| Large | 1,000 | 32.1536 | 10.5988 | 10.4241 | 3.03× |
| Full fixture | 119,680 | 449.1903 | 109.9006 | 107.3310 | 4.09× |

The [benchmark](bench-throughput.mjs) uses Node 22.22.1 (V8 12.4) on an Apple M2 Max. Both triangulator modules use even-odd fill. The first four groups use the [matched samples](peers/README.md) before library-specific exclusions. The first three have 5–80 vertices and the large group has 81–512. The full fixture runs separately in fixture order, including triangles, quadrilaterals and repeated coordinates.

Each method gets the same decoded coordinates and contour offsets. Index and area checks happen before timing. Each process rotates method order over four warmups and nine timed passes. A pass repeats the five groups 64, 16, 4, 1 and 1 times respectively and divides by the repeat count. The table reports the median of three process medians. The ratio divides Earcut time by the time for the JS package.

```sh
for start in 0 1 2; do node benchmarks/bench-throughput.mjs "$start"; done
```

Add `--indices` after the starting position to compare the JS package’s `triangulateIndices` export in place of the minified module. Any declined tile fails validation before timing.

## WebAssembly comparison

Install the Rust target with `rustup target add wasm32-unknown-unknown` and run `npm run bench:wasm` from the repository root

The benchmark uses triangulator-wasm 0.0.7 and measures one call per polygon, including input copies and an independent array of triangle indices. It checks indices and area before timing. Calls to `triangulator` use even-odd fill

Times are median milliseconds per group on Node 22.22.1 (V8 12.4) on an Apple M2 Max. The benchmark rotates call order over four warmups and 15 measured passes. Each pass repeats the four samples 64, 16, 4 and 1 times respectively and divides elapsed time by the repeat count. The full fixture runs separately and includes triangles and quadrilaterals

| Group | Count | triangulator WASM | Earstrip WASM 0.5.0 |
|---|---:|---:|---:|
| Convex, 5–80 vertices | 1,000 | 0.075 | 0.120 |
| Other single rings, 5–80 vertices | 1,000 | 0.456 | 0.502 |
| With holes, 5–80 vertices | 1,000 | 1.419 | 2.772 |
| Large, 81–512 vertices | 1,000 | 7.342 | 15.006 |
| Full fixture | 119,680 | 82.964 | 190.500 |

The four samples exclude repeated coordinates. The [library comparisons](peers/README.md) use the same initial samples and validate each group of libraries separately

### WebAssembly startup

Run `npm run bench:wasm:startup` from the repository root. Each child process reads the same 1,000 convex polygons before importing one library. The timer includes module loading, decoding, initialization and any compilation during the measured calls. Process launch and fixture preparation are outside the timer

Times are milliseconds on the same machine and V8 version as above. The benchmark takes the median of 15 fresh processes per build, repeats this three times and reports the median of those three values. The first call is part of the first 1,000. The total measures import through the end of that group in each process, so the medians need not add up

| Build | Import | First call | First 1,000 after import | Total |
|---|---:|---:|---:|---:|
| triangulator WASM | 1.947 | 0.150 | 0.969 | 2.888 |
| Earstrip WASM 0.5.0 | 2.982 | 0.496 | 1.512 | 4.429 |

To see how short timings change after warmup, run `node benchmarks/bench-wasm.mjs --convex-warmup`. It times the convex group once per pass, then 64 times per pass, then once again. This diagnostic validates the sample before timing, so it excludes first calls

## Native constrained Delaunay triangulation

At `f539506`, the [Rust CDT comparison](../rust/README.md#native-cdt) timed six methods on the same 117,005 polygons. On an Apple M2 Max, the native CDT path took 66.42 ms. Running the ordinary sweep followed by the earcut refiner took 86.39 ms. Run `npm run fixtures` at the repository root, then run this command in `rust/`

```sh
cargo run --release --manifest-path comparisons/Cargo.toml --example bench_cdt
```

The [benchmark](../rust/comparisons/examples/bench_cdt.rs) checks each method on all distinct-coordinate inputs before selecting the common set. Each boundary edge must appear once. Each interior edge must pair with its reverse and pass the in-circle test. The verifier uses `i128` arithmetic on integer tile coordinates

## Node worker batches

The following worker comparison used JS 0.0.8. Run `npm run bench:batch -- 8` on the current checkout to repeat the workload. These are median milliseconds over nine passes with a warm pool, including input packing and completion of all workers. Iterating the output views and checking them against serial results happen outside the timer

| Input | Count | Serial JS | 8 workers | Speedup |
|---|--:|--:|--:|--:|
| Map polygons | 119,680 | 127.26 ms | 32.55 ms | 3.91x |
| Random contours | 20,000 | 325.99 ms | 71.13 ms | 4.58x |

The first tile batch took 119.63 ms including pool startup. The random contours use a separate 20,000-input fixture. See the [Rust batch measurements](../rust/README.md#parallel-batches) for native threads

## Sweep order

Run from the root after `npm ci`. These commands use the same fixture order, nonzero fill, four warmups and 17 timed passes. Each cell is the median elapsed time in milliseconds for the entire group in one process on an Apple M2 Max. JS and compiled TS ran on Node 22.22.1 (V8 12.4). Rust used rustc 1.92.0, the release profile and one thread. JS and TS return a fresh mesh for each call. Rust reuses output buffers.

```sh
node benchmarks/bench-paths.mjs
npm run build -w ts
node benchmarks/bench-paths.mjs --ts
npm run fixtures
(cd rust && cargo run --release --example bench_paths)
```

| Workload | Polygons | JS 0.0.10 | TS 0.0.9 | Rust 0.0.9 |
|---|---:|---:|---:|---:|
| Integer vector tiles, all sizes | 119,680 | 115.94 | 113.68 | 47.265 |
| Fractional tiles, 129+ vertices | 1,247 | 54.98 | 53.71 | 23.475 |
| Figure eights, 16–128 vertices | 3,000 | 31.07 | 30.99 | 20.580 |
| Figure eights, 129–368 vertices | 700 | 22.77 | 22.56 | 9.826 |
| Closed figure eights, 501 vertices | 200 | 13.11 | 12.00 | 5.677 |
| Touching squares, 112 vertices | 1,000 | 5.73 | 5.63 | 1.435 |
| Touching squares, 1,024 vertices | 100 | 5.45 | 5.34 | 1.564 |

The integer group uses all decoded polygons in the vector-tile fixture. The fractional group takes the polygons with at least 129 vertices and multiplies each coordinate by 0.123 before timing. The groups differ in both count and vertex distribution. The closed curves repeat their first point. The touching squares exercise coincident vertices on both sides of the small sweep limit.

The web runner also exercises nested contours, long chains and a 127-vertex star that triggers exact replay. The Rust runner varies ring sizes and includes a mirrored chain. Its stars use a different orientation, so the table omits that comparison. Append `-- --cdt` to the Rust command to time CDT after reporting any declined inputs.

For a paired JS comparison, run `node benchmarks/bench-paths.mjs ../previous/js/src/index.js`. The runner alternates execution order. Negative changes mean less elapsed time. Repeat the comparison in fresh processes before drawing conclusions about small differences.

### Native Rust shared corners and sweep order

When two contours meet where one region closes and another opens, the planar sweep can replace both edges directly. CDT uses one vertex index for the shared point. For a crossing, the sweep reuses the ranks computed by the planar pass even when it drops a repeated closing vertex

The table compares `1d42ce3` with `f539506`, which also changes how the sweep sorts fractional heights. Times are median milliseconds across three runs with rustc 1.92.0 on Apple Silicon. Each run alternated the two implementations for four warmups and seven timed passes using nonzero fill. The synthetic rows repeat one input per group. The map row includes all 119,680 polygons, including crossings and repeated coordinates where present

| Workload | Calls | Previous | Updated | Previous CDT | Updated CDT |
|---|---:|---:|---:|---:|---:|
| Touching squares, 112 vertices | 1,000 | 2.193 | 1.755 | 19.438 | 2.048 |
| Touching squares, 1,024 vertices | 100 | 2.248 | 1.746 | 18.561 | 2.259 |
| Closed figure eight, 101 vertices | 1,000 | 6.848 | 3.515 | 12.724 | 9.421 |
| Closed figure eight, 501 vertices | 200 | 4.011 | 3.291 | 10.755 | 10.124 |
| Original tiles | 119,680 | 47.793 | 47.884 | 160.726 | 155.714 |

The figure eights in `bench_paths` vary the phase of the curve. In the four figure-eight groups, the previous and current versions declined the same 223 of 4,900 inputs for CDT. Both completed every polygon in the map fixture

### Small polygon ordering and shared corners

The [planar pass](../js/DOCS.md#representation-and-cost) sorts packed height prefixes for up to 128 vertices and resolves ties with the original coordinates. When two contours meet where one region closes and another opens, the sweep can replace the two active edges directly. The comparison between `2f7e8cf` and `e4217c8` also includes array literals for convex rings of 5–8 vertices

Times are milliseconds on Node 25.5.0 (V8 14.1). Each cell is the median of three fresh process medians from `bench-paths.mjs`

| Input | Polygons | Previous JS | Packed prefixes and shared corners |
|---|---:|---:|---:|
| Figure eights, 16–128 vertices | 3,000 | 22.13 | 20.09 |
| Figure eights, 129–368 vertices | 700 | 16.67 | 16.67 |
| Scaled tiles, 129+ vertices | 1,247 | 56.79 | 56.62 |
| Original tiles | 119,680 | 119.42 | 117.68 |
| Touching squares, 112 vertices | 1,000 | 6.74 | 6.14 |
| Touching squares, 1,024 vertices | 100 | 6.38 | 5.51 |
| Closed figure eights, 501 vertices | 200 | 11.62 | 10.06 |

### Repeated splits along a long chain

The [synthetic fixture](../fixtures/index.mjs) places a row of diamond-shaped holes beside a boundary with many collinear vertices. Doubling the number of holes also doubles the length of that boundary. The previous planar sweep copied much of the chain twice per hole. The [linked representation](../js/DOCS.md#representation-and-cost) keeps those vertices in place

Median milliseconds on Node 25.5.0 (V8 14.1) with the same 17-pass procedure. Each synthetic row measures one polygon. The last row gives the full map workload for context

| Input | Vertices | Previous JS (`82079ca`) | Linked chains (`f377285`) |
|---|---:|---:|---:|
| 400 holes | 2,003 | 0.64 | 0.14 |
| 800 holes | 4,003 | 2.32 | 0.33 |
| 1,600 holes | 8,003 | 8.80 | 0.66 |
| 119,680 map polygons | — | 121.07 | 121.11 |

## Small single rings

Run `node benchmarks/bench-small.mjs` to measure every single ring in the tile fixture through 16 vertices. An optional path to an earlier `js/src/index.js` adds a column for that version. The `direct` column counts rings that finish in `fan.js`. Each method returns an index array and its triangle area is checked before timing

The table uses five fresh Node 25.5.0 processes (V8 14.1), each comparing all three implementations. Each process rotates the methods through four warmups and 15 timed passes. A pass repeats the group to process at least 16,000 rings. Times are the median of the five process medians, in nanoseconds per polygon. The last column gives the smallest ratio of Earcut time to triangulator 0.0.8 time within any one process

| Vertices | Rings | Direct | Earcut 3.2.5 | triangulator 0.0.4 | triangulator 0.0.8 | Minimum ratio |
|---|---:|---:|---:|---:|---:|---:|
| 3–4 | 39,163 | 39,153 | 91.5 | 44.8 | 44.5 | 1.86× |
| 5–8 | 32,290 | 28,660 | 217.9 | 214.0 | 177.9 | 1.15× |
| 9–12 | 17,143 | 10,097 | 509.7 | 528.8 | 417.2 | 1.22× |
| 13–16 | 8,432 | 83 | 867.9 | 759.4 | 782.3 | 1.03× |
| 5 | 9,345 | 9,133 | 136.8 | 95.7 | 95.8 | 1.28× |
| 6 | 9,219 | 7,680 | 196.6 | 139.9 | 151.5 | 1.20× |
| 7 | 6,936 | 6,446 | 243.8 | 237.2 | 166.2 | 1.30× |
| 8 | 6,790 | 5,401 | 285.3 | 349.4 | 227.2 | 1.18× |
| 9 | 5,176 | 4,150 | 386.7 | 432.9 | 277.9 | 1.30× |
| 10 | 4,759 | 3,002 | 429.5 | 486.3 | 331.1 | 1.27× |
| 11 | 3,855 | 2,068 | 501.0 | 532.2 | 416.9 | 1.19× |
| 12 | 3,353 | 877 | 584.9 | 569.1 | 517.0 | 1.09× |

The first four rows time mixed sizes in fixture order. The remaining rows time each size from 5 to 12 separately. The 9–12 vertex group now has 10,097 direct triangulations, up from 433 in 0.0.4. Timings include selecting diagonals from the turn pattern and checking both fans against the current coordinates

## JavaScript sweep comparison

Run `node benchmarks/bench-sweeps.mjs` from the root, or `node benchmarks/evaluate-fast.mjs` to benchmark before running the JavaScript tests

The first table counts how often each stage accepts a polygon. The second times the current dispatcher and several alternatives. The [five-stage baseline](baseline/index.mjs) shares the current fan and crossing implementations. The fan-and-crossing variant skips the planar sweeps

These are median milliseconds over seven passes on Node 25.5.0 after four warmups, with even-odd fill and rotating method order. Pass an odd number of rounds to change the default of seven

| Input | Count | Five stages | Fan and crossing | JS 0.0.8 |
|---|--:|--:|--:|--:|
| Map polygons | 119,680 | 140.648 | 231.442 | 116.298 |
| Bow ties | 1,000 | 4.428 | 3.422 | 3.733 |

## Skia

The [native Skia comparison](skia.md) measures CPU triangulation with and without expanding the Rust output into float vertices. It also reports triangle angles, zero-area triangles, output memory and area checks under both fill rules

## Triangle quality

Run `node benchmarks/quality.mjs` to measure the smallest angle in each output triangle across the tile fixture. Each triangle contributes equally to the mean and to the percentages below 1° and 5°. The first two rows cover quadrilaterals and polygons with at least 129 vertices. The last row includes all sizes

### Remembering a diagonal per region

In JavaScript and TypeScript, the [general planar sweep](../js/DOCS.md#choosing-diagonals) checks the last triangle emitted in the same region. At `582e03c` it checked the last triangle emitted anywhere in the sweep. Both versions use nonzero fill and produce 614,069 triangles on the 1,247 map polygons with at least 129 vertices

| Stored triangle | Mean minimum angle | Below 1° | Below 5° |
|---|---:|---:|---:|
| Last in the sweep | 17.07° | 6.44% | 24.82% |
| Last in each region | 19.39° | 4.45% | 19.25% |

With even-odd fill, the same 1,247 polygons took 52.24 ms before the change and 53.17 ms after it. The full fixture took 111.89 ms and 113.51 ms respectively. These are medians of five Node 25.5.0 process medians on an Apple M2 Max. Each process alternated the two versions over four warmups and nine timed passes

### Native Rust · One pending diagonal

The native sweep keeps one candidate across all regions. A triangle with area `A` and a new diagonal of horizontal span `dx` becomes the candidate when `160 × A < dx²`. A later triangle must share that diagonal and pass the convexity and in-circle checks before the sweep replaces it

The comparison uses even-odd fill on the same 1,247 map polygons with at least 129 vertices. Both versions produced 614,069 triangles. The new version also skips unused work in the integer radix sort

| Native Rust | Mean minimum angle | Below 1° | Below 5° | Time |
|---|---:|---:|---:|---:|
| 0.0.7 | 15.86° | 7.96% | 28.34% | 19.83 ms |
| 0.0.8 | 16.17° | 5.54% | 26.81% | 20.65 ms |

The full fixture took 46.98 ms and 48.02 ms respectively. Each time is the median of five process medians on an Apple M2 Max with rustc 1.92.0, optimization level 3 and link-time optimization. Each process alternated both implementations over five warmups and 15 timed passes with reusable output buffers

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
| `npm run bench:wasm` | triangulator WASM and Earstrip on four samples and the full fixture |
| `npm run bench:wasm:startup` | Import, first call and first 1,000 convex polygons in fresh Node processes |
| `node benchmarks/bench-wasm.mjs --convex-warmup` | Short and repeated passes over the convex sample after `npm run build:wasm` |
| `npm run bench:batch -- 8` | Serial JS and eight Node workers on map and random inputs |
| `npm run bench:skia` | Skia m124 and native Rust on Apple Silicon (macOS) |
| `npm run bench:rust` | Rust and the earcut crate on the full tile fixture |

The [Rust README](../rust/README.md#reproducing) lists commands for native Rust, C++, batch and self-intersection comparisons. Run `npm test` to compare the JS and compiled TS meshes under both fill rules
