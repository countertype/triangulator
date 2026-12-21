# Polygon library comparisons

Times are median milliseconds for the number of polygons in each column. The first three groups have 5–80 vertices. The large group has 81–512 vertices, with or without holes. Compare rows within a table. Each table includes only inputs that passed the checks for every participating method

Each group starts with 1,000 equally spaced map polygons in fixture order, excluding repeated coordinates. All methods run on an Apple M2 Max. The benchmark rotates the starting method over four warmups and nine measured passes. The input order stays fixed. Each call triangulates one polygon

Standard triangulation checks index bounds and total area. CDT and refinement also require the triangle count for unsimplified contours, nondegenerate faces, each boundary segment once, paired interior edges and a locally legal Delaunay diagonal for every interior edge. The verifier accepts either diagonal on a cocircular tie. The native verifier uses integer determinants and the web verifier uses adaptive predicates. A different triangle count can reflect boundary simplification even when the area agrees

## JavaScript and compiled TypeScript

The JavaScript and WebAssembly tables use Node 25.5.0 (V8 14.1). Each cell is the median of three fresh process medians. The timer includes format conversion, per-call copies and collection of triangle indices. Initialization and validation happen outside the timer

Short samples can finish while V8 is still optimizing the code. To measure sustained throughput, each pass repeats the four groups 64, 16, 4 and 1 times for standard triangulation and 8, 4, 1 and 1 times for CDT. Times are divided by the repeat count

### Standard triangulation on V8

Delaunator fills the convex hull of a point set, so only the convex group gives an equivalent result

| Method | Convex (1,000) | Other rings (1,000) | Holes (1,000) | Large (1,000) |
|---|---:|---:|---:|---:|
| triangulator JS | 0.068 | 0.600 | 2.034 | 12.049 |
| triangulator TS | 0.066 | 0.612 | 1.925 | 12.095 |
| Earcut | 0.132 | 0.843 | 5.429 | 31.868 |
| libtess-ts | 1.655 | 4.699 | 12.651 | 58.735 |
| Delaunator | 1.263 | — | — | — |

### CDT and refinement on V8

The JS and TS rows use the `/cdt` entry points. Earcut runs its own refinement pass. Constrainautor inserts the boundary edges into Delaunator’s triangulation and the adapter removes exterior faces

| Method | Convex (962) | Other rings (956) | Holes (826) | Large (409) |
|---|---:|---:|---:|---:|
| triangulator JS CDT | 0.230 | 1.553 | 4.087 | 8.467 |
| triangulator TS CDT | 0.231 | 1.439 | 4.207 | 8.306 |
| Earcut + refine | 0.365 | 1.690 | 6.698 | 16.524 |
| Delaunator + Constrainautor | 1.677 | 5.594 | 13.778 | 29.403 |
| poly2tri | 1.614 | 5.430 | 13.756 | 29.750 |
| cdt2d | 7.992 | 37.806 | 114.084 | 303.766 |
| Delaunator | 1.141 | — | — | — |

The CDT checks excluded 94 Earcut inputs by triangle count. On the original input coordinates, 788 poly2tri outputs had at least one interior edge that failed the in-circle check. Exclusions overlap

## WebAssembly

The [web adapters](web.mjs) include the cost of moving data between JavaScript and WebAssembly on every call. Separate benchmarks measure [startup in fresh processes](../README.md#webassembly-startup) and [throughput on the full fixture](../README.md#webassembly-comparison)

### Standard WebAssembly triangulation

| Method | Convex (1,000) | Other rings (1,000) | Holes (1,000) | Large (1,000) |
|---|---:|---:|---:|---:|
| triangulator WASM | 0.078 | 0.422 | 1.353 | 6.785 |
| Earstrip WASM | 0.118 | 0.490 | 2.819 | 14.906 |

### WebAssembly CDT

The triangulator WASM CDT row uses an experimental build of the Rust implementation. The published WASM entry points do not expose CDT. The adapters mark all boundary edges for Triangle and Trueform. Triangle also needs a point inside each hole. Trueform returns its own point numbering, which the adapter maps back to the input before validation

| Method | Convex (1,000) | Other rings (998) | Holes (995) | Large (958) |
|---|---:|---:|---:|---:|
| triangulator WASM CDT | 0.340 | 1.074 | 3.747 | 14.175 |
| Trueform WASM | 28.352 | 43.623 | 74.580 | 210.978 |
| Triangle WASM | 2.987 | 7.691 | 19.594 | 81.087 |

On the original input coordinates, 49 Trueform outputs had at least one interior edge that failed the in-circle check

## Native Rust

Rust 1.92.0, release profile, one thread. Each cell gives the median of three process medians. Inputs are prepared in the format each library expects. Timings include producing a triangle list and any work needed to remove exterior faces. The [native adapters](../../rust/comparisons/examples/bench_peers.rs) reuse output storage where supported. i_triangle uses prepared input with its earcut option enabled. GHX uses clockwise outer boundaries. Spade uses bulk loading followed by a traversal from the convex hull that toggles parity across constraints

### Standard triangulation in Rust

| Method | Convex (1,000) | Other rings (1,000) | Holes (999) | Large (990) |
|---|---:|---:|---:|---:|
| triangulator | 0.043 | 0.284 | 1.077 | 4.477 |
| earcut | 0.080 | 0.633 | 4.286 | 14.839 |
| earcutr | 0.322 | 1.271 | 6.106 | 32.808 |
| lyon_tessellation | 0.392 | 1.436 | 4.301 | 19.388 |
| i_triangle | 0.061 | 0.671 | 2.813 | 11.722 |
| libtess | 0.414 | 1.166 | 3.418 | 13.905 |
| tess2-rust | 2.731 | 6.573 | 15.975 | 67.228 |
| polyclip | 2.829 | 5.355 | 11.646 | 38.299 |

Eleven Lyon inputs did not pass the strict index and area check. The test uses the returned single-precision coordinates and requires equality with the integer tile area

### CDT and refinement in Rust

| Method | Convex (1,000) | Other rings (995) | Holes (935) | Large (897) |
|---|---:|---:|---:|---:|
| triangulator CDT | 0.206 | 0.706 | 2.075 | 9.491 |
| earcut + refine | 0.210 | 1.254 | 5.518 | 20.474 |
| earcutr + refine | 0.480 | 1.902 | 7.455 | 37.325 |
| Spade | 2.079 | 5.920 | 14.150 | 61.048 |
| i_triangle | 0.227 | 1.514 | 4.654 | 20.017 |
| cdt | 2.706 | 6.431 | 13.580 | 51.600 |
| ghx_constrained_delaunay | 2.088 | 4.710 | 9.816 | 37.815 |
| polyclip | 3.294 | 6.884 | 13.862 | 47.921 |
| tess2-rust | 2.979 | 7.355 | 16.541 | 68.478 |

Both `+ refine` rows use the earcut crate’s reusable refiner. Across the four groups, the checks excluded 94 earcut, 31 earcutr, 56 cdt and 34 GHX inputs, with overlap. The [larger native CDT comparison](../../rust/README.md#native-cdt) uses a different common set and includes a second i_triangle configuration

## Reproducing the comparison

From the repository root with Node, npm and stable Rust installed

```sh
npm ci
npm ci --prefix benchmarks/peers --ignore-scripts
rustup target add wasm32-unknown-unknown
npm run bench:peers:web
npm run bench:peers:rust
```

The extra npm packages and Rust dependencies are confined to the comparison tools. The WASM benchmark feature writes to a separate target directory. The installed web comparison packages have their own licenses, including [Trueform](https://github.com/polydera/trueform/blob/main/LICENSE) and [Triangle](https://www.cs.cmu.edu/~quake/triangle.html)

## Library selection and versions

The package READMEs emphasize widely downloaded implementations. This comparison also includes smaller libraries with different algorithms or execution models. Delaunator is a point-set reference. For polygon boundaries we also measure it with Constrainautor. The measurements use JavaScript 0.0.8, TypeScript 0.0.7 and the Rust and WebAssembly sources at `f539506`. The latter include changes since Rust 0.0.6 and WebAssembly 0.0.4. The WASM CDT build is for benchmarking only

The [daily counts](downloads.csv) cover December 13–19, 2026 UTC. These are package downloads across all versions, including indirect dependencies and automated builds. They cannot tell us how often a particular operation such as CDT is used. The counts guided selection and have no effect on the times

| npm | Tested version | Downloads in seven days |
|---|---|---:|
| [delaunator](https://www.npmjs.com/package/delaunator) | 5.0.1 | 52,635,116 |
| [earcut](https://www.npmjs.com/package/earcut) | 3.2.5 | 24,948,175 |
| [cdt2d](https://www.npmjs.com/package/cdt2d) | 1.0.0 | 105,634 |
| [@kninnug/constrainautor](https://www.npmjs.com/package/@kninnug/constrainautor) | 4.1.0 | 35,574 |
| [poly2tri](https://www.npmjs.com/package/poly2tri) | 1.5.0 | 14,575 |
| [earstrip](https://www.npmjs.com/package/earstrip) | 0.5.0 | 796 |
| [libtess-ts](https://www.npmjs.com/package/libtess-ts) | 0.1.0 | 638 |
| [@polydera/trueform](https://www.npmjs.com/package/@polydera/trueform) | 0.10.10 | 319 |
| [triangle-wasm](https://www.npmjs.com/package/triangle-wasm) | 1.0.0 | 247 |

| crates.io | Tested version | Downloads in seven days |
|---|---|---:|
| [spade](https://crates.io/crates/spade) | 2.15.1 | 809,388 |
| [lyon_tessellation](https://crates.io/crates/lyon_tessellation) | 1.0.23 | 494,249 |
| [earcutr](https://crates.io/crates/earcutr) | 0.5.0 | 306,986 |
| [earcut](https://crates.io/crates/earcut) | 0.4.12 | 264,437 |
| [i_triangle](https://crates.io/crates/i_triangle) | 0.53.0 | 23,041 |
| [cdt](https://crates.io/crates/cdt) | 0.1.0 | 3,793 |
| [tess2-rust](https://crates.io/crates/tess2-rust) | 1.2.2 | 1,033 |
| [polyclip](https://crates.io/crates/polyclip) | 0.0.7 | 383 |
| [ghx_constrained_delaunay](https://crates.io/crates/ghx_constrained_delaunay) | 0.3.0 | 8 |
| [libtess](https://crates.io/crates/libtess) | 0.1.0 | — |

The [npm downloads API](https://github.com/npm/registry/blob/main/docs/download-counts.md) gives one count per day. For [crates.io](https://crates.io/data-access), we summed the daily counts of the listed versions and the aggregate for all remaining versions. The libtess response had no observations for this week
