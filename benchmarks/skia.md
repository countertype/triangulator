# CPU path triangulation in Skia and Rust

On 119,680 map polygons, Triangulator processed about **5.1 times as many polygons per second** as Skia m124’s `GrTriangulator::PathToTriangles` when both returned triangle lists of single-precision xy coordinates

This measures one CPU geometry routine in Skia’s Ganesh backend. It excludes drawing, antialiasing, GPU submission, path construction and renderer caches. Skia can use several other strategies to draw a path

## Timings

Median milliseconds per pass on macOS arm64, with Apple Clang 16 and rustc 1.92.0. Each method gets two warmups and 15 measured passes in rotating order on one thread

| Input | Fill | Count | Skia | Rust indexed | Rust expanded | Skia time / Rust expanded |
|---|---|---:|---:|---:|---:|---:|
| Map polygons | Even-odd | 119,680 | 272.530 | 47.301 | 52.913 | 5.15× |
| Map polygons | Nonzero | 119,680 | 273.118 | 47.080 | 53.249 | 5.13× |
| Regression cases | Even-odd | 61 | 8.863 | 2.775 | 2.819 | 3.14× |
| Regression cases | Nonzero | 61 | 8.711 | 2.692 | 2.894 | 3.01× |
| Random contours | Even-odd | 30,000 | 375.576 | 191.732 | 195.136 | 1.92× |
| Random contours | Nonzero | 30,000 | 384.987 | 193.729 | 195.802 | 1.97× |

Skia receives prepared, closed `SkPath` contours made only of line segments and writes three `SkPoint` values per triangle. The [adapter](../rust/tools/skia/skia.cpp) reuses a CPU vertex buffer and calls the triangulator directly. The time includes Skia’s per-call arena and mesh construction

Rust receives prepared flat coordinates and contour offsets. The indexed column measures its usual output of three `u32` indices per triangle and separate xy pairs for new intersections. The expanded column includes triangulation, looking up all three vertices and writing them to a reusable buffer of `[f32; 2]` pairs. Each method produces its own triangulation

## Geometry checks

All inputs are first rounded to `f32`, the precision of `SkPoint`. This leaves every map coordinate unchanged. Rust receives those same values widened to `f64`. The [fixture exporter](../fixtures/export-cases.mjs) computes reference areas after rounding. It uses contour areas for the tiles, integrates filled intervals for the other inputs up to 3,000 vertices and uses the JS implementation for larger regression cases

Before timing, the [driver](../rust/tools/skia/bench.rs) sums absolute triangle areas in double precision. Both native outputs passed on every input under both rules at a tolerance of `1e-5 × max(1, reference area)`. Only inputs that pass for both methods enter the timed set. Area alone cannot detect a gap and an overlap that cancel

At the tighter threshold of `1e-7 × max(1, reference area)`, both passed all map polygons. Skia exceeded that threshold on one regression case per rule and on 978 even-odd and 987 nonzero random contours. Rust’s indexed output passed all three groups. The two implementations store computed intersections at different precisions

## Triangle shape and output size

Each nondegenerate triangle contributes its smallest angle to the mean. The percentage below 5° also excludes zero-area triangles, which are counted separately. Output size sums the bytes written across all polygons in a pass, excluding the original input. The map results are identical under the two rules

| Input | Method | Triangles | Zero area | Mean minimum angle | Below 5° | Output bytes |
|---|---|---:|---:|---:|---:|---:|
| Map polygons | Skia | 1,749,098 | 17,021 | 18.95° | 19.13% | 41,978,352 |
| Map polygons | Rust indexed | 1,739,551 | 0 | 18.39° | 20.20% | 20,874,612 |
| Random, even-odd | Skia | 1,090,123 | 1,414 | 21.70° | 13.57% | 26,162,952 |
| Random, even-odd | Rust indexed | 1,078,192 | 2 | 21.92° | 12.45% | 27,922,992 |
| Random, nonzero | Skia | 1,716,292 | 1,760 | 21.79° | 13.52% | 41,191,008 |
| Random, nonzero | Rust indexed | 745,253 | 779 | 15.55° | 31.92% | 23,927,724 |

The nonzero case illustrates a difference in how the two sweeps treat winding. [Skia m124](https://github.com/aseprite/skia/blob/m124-08a5439a6b/src/gpu/ganesh/geometry/GrTriangulator.cpp) can triangulate adjacent intervals with different nonzero windings separately. Triangulator keeps one region across an edge when both sides are filled. This can leave fewer triangles spanning longer distances

The buffers are reused. After the map pass Skia’s vertex buffer held 371,976 bytes of capacity. Rust’s index and intersection buffers held 687,104 bytes, with a further 537,600 bytes for the optional expansion. These figures cover output storage only. They exclude internal workspace, temporary allocations and the input paths

## Reproduce

On Apple Silicon macOS with Xcode command line tools, Rust and Node.js installed, run from the repository root

```sh
npm run bench:skia
```

The [script](../rust/tools/bench-skia.sh) downloads the [Aseprite Skia m124 release](https://github.com/aseprite/skia/releases/tag/m124-08a5439a6b), verifies the archive checksum and uses its matching internal headers. The SDK and rounded fixtures stay under `rust/target/skia/`. To regenerate the inputs after a fixture change, run `node fixtures/export-cases.mjs 30000 --f32`. Pass a positive odd count such as `npm run bench:skia -- 7` to change the number of measured passes
