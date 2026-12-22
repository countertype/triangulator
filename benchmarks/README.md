# Benchmarks

[JavaScript and TypeScript](#javascript-and-typescript) · [Rust](#rust) · [WebAssembly](#webassembly) · [Run the benchmarks](#command-line)

Times are milliseconds on an Apple M2 Max. Web benchmarks below use Node 22.22.1 (V8 12.4). The full [vector-tile fixture](../fixtures/README.md) contains 119,680 polygons. The four smaller samples exclude repeated coordinates. Convex, other single rings and holes have 5–80 vertices. Large polygons have 81–512.

## JavaScript and TypeScript

<a id="javascript-throughput-on-map-polygons"></a>

JavaScript 0.0.10 processed the full fixture at **4.09×** the throughput of Earcut 3.2.5. Both triangulator builds use even-odd fill.

| Input | Polygons | Earcut (ms) | triangulator JS (ms) | Minified standalone (ms) | JS throughput vs Earcut |
|---|---:|---:|---:|---:|---:|
| Convex | 1,000 | 0.1238 | 0.0502 | 0.0521 | 2.47× |
| Other single rings | 1,000 | 0.8441 | 0.5345 | 0.5434 | 1.58× |
| With holes | 1,000 | 5.4330 | 1.6313 | 1.7050 | 3.33× |
| Large | 1,000 | 32.1536 | 10.5988 | 10.4241 | 3.03× |
| Full fixture | 119,680 | 449.1903 | 109.9006 | 107.3310 | 4.09× |

<details>
<summary>JavaScript benchmark method and commands</summary>

[Benchmark source](bench-throughput.mjs) · [Sample selection](peers/README.md)

The full fixture runs separately in fixture order, including triangles, quadrilaterals and repeated coordinates.

Each method gets the same decoded coordinates and contour offsets. Index and area checks happen before timing. Each process rotates method order over four warmups and nine timed passes. A pass repeats the five groups 64, 16, 4, 1 and 1 times respectively and divides by the repeat count. The table reports the median of three process medians. The ratio divides Earcut time by the time for the JS package.

```sh
for start in 0 1 2; do node benchmarks/bench-throughput.mjs "$start"; done
```

Add `--indices` after the starting position to compare the JS package’s `triangulateIndices` export in place of the minified module. Any declined tile fails validation before timing.

</details>

Compiled TypeScript 0.0.9 took **113.68 ms** on the full fixture with nonzero fill. The [same workload in JavaScript](#sweep-order) took 115.94 ms.

[Matched library comparisons](peers/README.md#javascript-and-compiled-typescript) · [Worker batches](history.md#node-worker-batches) · [Small polygons](history.md#small-single-rings)

## Rust

Rust 0.0.9 took **47.265 ms** for the full fixture on one thread with reusable buffers. See the [nonzero sweep results](#sweep-order) for fractional coordinates and self-intersections.

The earlier [Rust library comparison](rust.md#rust-libraries) at `f539506` sums each group’s best time over 15 runs. The 47.265 ms figure is the median of 17 passes.

| Library | Full fixture (ms) |
|---|---:|
| triangulator | 46.56 |
| iTriangle 0.53.0, unchecked | 160.06 |
| libtess 0.1.0 | 186.81 |
| earcut 0.4.12 | 223.76 |
| lyon_tessellation 1.0.23 | 230.16 |
| iTriangle 0.53.0, validated | 352.19 |

[Native CDT](rust.md#native-cdt) · [C++](rust.md#native-c-comparison) · [Skia](rust.md#skia) · [Crossings](rust.md#input-that-crosses-itself) · [Parallel batches](rust.md#parallel-batches) · [Commands](rust.md#reproducing)

## WebAssembly

<a id="webassembly-comparison"></a>

The benchmark includes input copies and an independent index array per call. triangulator-wasm 0.0.7 uses even-odd fill.

| Group | Count | triangulator WASM | Earstrip WASM 0.5.0 |
|---|---:|---:|---:|
| Convex, 5–80 vertices | 1,000 | 0.075 | 0.120 |
| Other single rings, 5–80 vertices | 1,000 | 0.456 | 0.502 |
| With holes, 5–80 vertices | 1,000 | 1.419 | 2.772 |
| Large, 81–512 vertices | 1,000 | 7.342 | 15.006 |
| Full fixture | 119,680 | 82.964 | 190.500 |

### WebAssembly startup

Median of three runs of 15 fresh Node processes per build. The first 1,000 convex polygons include the first call. Total time runs from import through the last polygon. Each column has its own median.

| Build | Import | First call | First 1,000 after import | Total |
|---|---:|---:|---:|---:|
| triangulator WASM | 1.947 | 0.150 | 0.969 | 2.888 |
| Earstrip WASM 0.5.0 | 2.982 | 0.496 | 1.512 | 4.429 |

<details>
<summary>WebAssembly benchmark method and commands</summary>

Install the Rust target with `rustup target add wasm32-unknown-unknown`, then run `npm run bench:wasm` from the repository root.

The benchmark checks indices and area before timing. It rotates call order over four warmups and 15 measured passes and reports the median. Each pass repeats the four samples 64, 16, 4 and 1 times respectively and divides elapsed time by the repeat count. The full fixture runs separately.

Run `npm run bench:wasm:startup` from the repository root. Each child process reads the same 1,000 convex polygons before importing one library. The timer includes module loading, decoding, initialization and any compilation during the measured calls. Process launch and fixture preparation are outside the timer.

The loader reserves space for 32 vertices and 30 triangles at startup. For convex rings of 5–32 packed xy pairs, the fan test lets V8 defer compiling both sweeps. For 5–8 vertices, the loader can return the verified index pattern directly.

To see how short timings change after warmup, run `node benchmarks/bench-wasm.mjs --convex-warmup`. It times the convex group once per pass, then 64 times per pass, then once again. This diagnostic validates the sample before timing, so it excludes first calls.

</details>

[Matched WebAssembly comparisons and experimental CDT](peers/README.md#webassembly)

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

## Command line

Run from the repository root after `npm ci`. The comparison libraries are development dependencies

| Command | Workload |
| --- | --- |
| `npm run bench:peers:web` | JavaScript, compiled TypeScript and WASM, standard and refined. Install the [optional benchmark packages](peers/README.md#reproducing-the-comparison) first |
| `npm run bench:peers:rust` | Native Rust, standard and constrained Delaunay |
| `node fixtures/check-cdt.mjs` | Rebuild the cdt2d reference meshes in memory and verify Delaunator on a convex sample |
| `node benchmarks/bench-throughput.mjs 0` | JavaScript, minified standalone and Earcut. Repeat with starting positions 1 and 2 |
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

The [Rust benchmark guide](rust.md#reproducing) lists commands for native Rust, C++, batch and self-intersection comparisons. Run `npm test` to compare the JS and compiled TS meshes under both fill rules

[Implementation history and triangle quality](history.md) · [Library selection and versions](peers/README.md#library-selection-and-versions)
