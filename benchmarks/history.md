# Implementation comparisons

[Benchmarks by language](README.md)

## Node worker batches

The following worker comparison used JS 0.0.8. Run `npm run bench:batch -- 8` on the current checkout to repeat the workload. These are median milliseconds over nine passes with a warm pool, including input packing and completion of all workers. Iterating the output views and checking them against serial results happen outside the timer

| Input | Count | Serial JS | 8 workers | Speedup |
|---|--:|--:|--:|--:|
| Map polygons | 119,680 | 127.26 ms | 32.55 ms | 3.91x |
| Random contours | 20,000 | 325.99 ms | 71.13 ms | 4.58x |

The first tile batch took 119.63 ms including pool startup. The random contours use a separate 20,000-input fixture. See the [Rust batch measurements](rust.md#parallel-batches) for native threads

## Sweep order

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

The [planar pass](../docs/README.md#representation-and-cost) sorts packed height prefixes for up to 128 vertices and resolves ties with the original coordinates. When two contours meet where one region closes and another opens, the sweep can replace the two active edges directly. The comparison between `2f7e8cf` and `e4217c8` also includes array literals for convex rings of 5–8 vertices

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

The [synthetic fixture](../fixtures/index.mjs) places a row of diamond-shaped holes beside a boundary with many collinear vertices. Doubling the number of holes also doubles the length of that boundary. The previous planar sweep copied much of the chain twice per hole. The [linked representation](../docs/README.md#representation-and-cost) keeps those vertices in place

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

## Triangle quality

### WebAssembly

On 1,247 map polygons above 128 vertices, the share of triangles with an angle below 1° fell from 7.96% in 0.0.5 to 5.54% in 0.0.6. Both versions produced 614,069 triangles.

Run `node benchmarks/quality.mjs` to measure the smallest angle in each output triangle across the tile fixture. Each triangle contributes equally to the mean and to the percentages below 1° and 5°. The first two rows cover quadrilaterals and polygons with at least 129 vertices. The last row includes all sizes

### Remembering a diagonal per region

In JavaScript and TypeScript, the [general planar sweep](../docs/README.md#choosing-diagonals) checks the last triangle emitted in the same region. At `582e03c` it checked the last triangle emitted anywhere in the sweep. Both versions use nonzero fill and produce 614,069 triangles on the 1,247 map polygons with at least 129 vertices

| Stored triangle | Mean minimum angle | Below 1° | Below 5° |
|---|---:|---:|---:|
| Last in the sweep | 17.07° | 6.44% | 24.82% |
| Last in each region | 19.39° | 4.45% | 19.25% |

With even-odd fill, the same 1,247 polygons took 52.24 ms before the change and 53.17 ms after it. The full fixture took 111.89 ms and 113.51 ms respectively. These are medians of five Node 25.5.0 process medians on an Apple M2 Max. Each process alternated the two versions over four warmups and nine timed passes

### One pending diagonal in Rust

The native sweep keeps one candidate across all regions. A triangle with area `A` and a new diagonal of horizontal span `dx` becomes the candidate when `160 × A < dx²`. A later triangle must share that diagonal and pass the convexity and in-circle checks before the sweep replaces it

The comparison uses even-odd fill on the same 1,247 map polygons with at least 129 vertices. Both versions produced 614,069 triangles. The new version also skips unused work in the integer radix sort

| Native Rust | Mean minimum angle | Below 1° | Below 5° | Time |
|---|---:|---:|---:|---:|
| 0.0.7 | 15.86° | 7.96% | 28.34% | 19.83 ms |
| 0.0.8 | 16.17° | 5.54% | 26.81% | 20.65 ms |

The full fixture took 46.98 ms and 48.02 ms respectively. Each time is the median of five process medians on an Apple M2 Max with rustc 1.92.0, optimization level 3 and link-time optimization. Each process alternated both implementations over five warmups and 15 timed passes with reusable output buffers
