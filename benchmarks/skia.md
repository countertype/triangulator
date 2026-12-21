# CPU path triangulation in Skia and Rust

On 119,680 map polygons, triangulator processed about **5.2 times as many polygons per second** as Skia m124’s `GrTriangulator::PathToTriangles` when both returned triangle lists of single-precision xy coordinates

This measures one CPU geometry routine in Skia’s Ganesh backend. It excludes drawing, antialiasing, GPU submission, path construction and renderer caches. Skia can use several other strategies to draw a path

## Timings

The Rust implementation is built from `f539506`. Times are median milliseconds per pass on macOS arm64, with Apple Clang 16 and rustc 1.92.0. Each method gets two warmups and 15 measured passes in rotating order on one thread

| Input | Fill | Count | Skia | Rust indexed | Rust expanded | Skia time / Rust expanded |
|---|---|---:|---:|---:|---:|---:|
| Map polygons | Even-odd | 119,680 | 274.676 | 46.694 | 52.517 | 5.23× |
| Map polygons | Nonzero | 119,680 | 270.276 | 46.843 | 52.391 | 5.16× |
| Regression cases | Even-odd | 61 | 9.198 | 2.510 | 2.744 | 3.35× |
| Regression cases | Nonzero | 61 | 8.937 | 2.545 | 2.741 | 3.26× |
| Random contours | Even-odd | 30,000 | 381.390 | 195.932 | 199.456 | 1.91× |
| Random contours | Nonzero | 30,000 | 385.090 | 196.893 | 199.497 | 1.93× |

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
| Map polygons | Rust indexed | 1,749,208 | 0 | 18.43° | 20.09% | 20,990,496 |
| Random, even-odd | Skia | 1,090,123 | 1,414 | 21.70° | 13.57% | 26,162,952 |
| Random, even-odd | Rust indexed | 1,079,352 | 2 | 21.91° | 12.46% | 27,936,912 |
| Random, nonzero | Skia | 1,716,292 | 1,760 | 21.79° | 13.52% | 41,191,008 |
| Random, nonzero | Rust indexed | 753,068 | 796 | 15.56° | 31.90% | 24,021,504 |

The nonzero case illustrates a difference in how the two sweeps treat winding. [Skia m124](https://github.com/aseprite/skia/blob/m124-08a5439a6b/src/gpu/ganesh/geometry/GrTriangulator.cpp) can triangulate adjacent intervals with different nonzero windings separately. triangulator keeps one region across an edge when both sides are filled. This can leave fewer triangles spanning longer distances

The buffers are reused. After the map pass Skia’s vertex buffer held 371,976 bytes of capacity. Rust’s index and intersection buffers held 687,104 bytes, with a further 540,960 bytes for the optional expansion. These figures cover output storage only. They exclude internal workspace, temporary allocations and the input paths

## Reproduce

On Apple Silicon macOS with Xcode command line tools, Rust and Node.js installed, run from the repository root

```sh
npm run bench:skia
```

The [script](../rust/tools/bench-skia.sh) downloads the [Aseprite Skia m124 release](https://github.com/aseprite/skia/releases/tag/m124-08a5439a6b), verifies the archive checksum and uses its matching internal headers. The SDK and rounded fixtures stay under `rust/target/skia/`. To regenerate the inputs after a fixture change, run `node fixtures/export-cases.mjs 30000 --f32`. Pass a positive odd count such as `npm run bench:skia -- 7` to change the number of measured passes
