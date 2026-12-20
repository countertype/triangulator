# Polygon library comparisons

Times are median milliseconds for the number of polygons in each column. The first three groups have 5–80 vertices. The large group has 81–512 vertices, with or without holes. Compare rows within a table. Each table includes only inputs that passed the checks for every participating method

Each group starts with 1,000 equally spaced map polygons in fixture order, excluding repeated coordinates. All methods run on an Apple M2 Max. The benchmark rotates the starting method over four warmups and nine measured passes. The input order stays fixed. Each call triangulates one polygon

Standard triangulation checks index bounds and total area. CDT and refinement also require the triangle count for unsimplified contours, nondegenerate faces, each boundary segment once, paired interior edges and a locally legal Delaunay diagonal for every interior edge. The verifier accepts either diagonal on a cocircular tie. The native verifier uses integer determinants and the web verifier uses adaptive predicates. A different triangle count can reflect boundary simplification even when the area agrees

## JavaScript, compiled TypeScript and WebAssembly

Node 25.5.0, V8 14.1. The timer includes format conversion, per-call copies and collection of triangle indices. Initialization and validation happen outside the timer. Each method receives the same flat coordinates and hole offsets

### Standard triangulation on V8

| Method | Convex (1,000) | Other rings (1,000) | Holes (1,000) | Large (1,000) |
|---|---:|---:|---:|---:|
| triangulator JS | 0.151 | 0.795 | 2.028 | 12.498 |
| triangulator TS | 0.136 | 0.737 | 2.016 | 12.130 |
| Earcut | 0.182 | 0.856 | 5.220 | 31.291 |
| libtess-ts | 1.774 | 4.515 | 12.086 | 57.732 |
| Delaunator | 1.455 | — | — | — |
| triangulator WASM | 0.166 | 0.541 | 1.435 | 7.051 |
| triangulator WASM compact | 0.200 | 0.810 | 2.353 | 10.692 |
| Earstrip | 0.182 | 0.558 | 2.890 | 14.878 |

### CDT and refinement on V8

The triangulator JS and TS packages do not export CDT. The `+ refine` rows include a separate call to Earcut’s `refine`. Delaunator alone fills the convex hull, so only the convex group gives an equivalent result. Constrainautor adds the polygon edges and the benchmark removes exterior faces

The two triangulator WASM CDT rows use experimental builds of the Rust implementation. The published WASM entry points do not expose CDT. The Earstrip row includes Earcut’s JavaScript refinement pass

| Method | Convex (962) | Other rings (954) | Holes (823) | Large (395) |
|---|---:|---:|---:|---:|
| triangulator JS + refine | 0.342 | 1.779 | 4.715 | 9.595 |
| triangulator TS + refine | 0.317 | 1.886 | 4.353 | 9.522 |
| Earcut + refine | 0.382 | 1.794 | 6.770 | 15.956 |
| Delaunator + Constrainautor | 1.670 | 5.698 | 13.391 | 27.861 |
| poly2tri | 1.841 | 5.387 | 13.810 | 28.060 |
| cdt2d | 8.690 | 37.624 | 111.528 | 288.737 |
| Delaunator | 1.194 | — | — | — |
| triangulator WASM CDT | 0.347 | 0.949 | 2.316 | 4.881 |
| triangulator WASM compact CDT | 0.418 | 1.224 | 3.303 | 6.950 |
| Earstrip + refine | 0.365 | 1.584 | 5.355 | 10.453 |
| Triangle WASM | 3.073 | 6.870 | 15.010 | 29.120 |
| Trueform WASM | 25.130 | 38.923 | 57.629 | 73.537 |

The CDT checks excluded 94 Earcut inputs by triangle count. On the original input coordinates, 788 poly2tri outputs and 49 Trueform outputs had at least one interior edge that failed the in-circle check. Exclusions overlap. These results apply to the tested adapters and data

The [web adapters](web.mjs) mark all boundary edges for Constrainautor, Triangle and Trueform. Triangle also needs a point inside each hole. Trueform returns its own point numbering, which is mapped back to the input before validation. The WASM comparison measures small independent calls, including the cost of moving data across the JS boundary

## Native Rust

Rust 1.92.0, release profile, one thread. Inputs are prepared in the format each library expects. Timings include producing a triangle list and any work needed to remove exterior faces. The [native adapters](../../rust/comparisons/examples/bench_peers.rs) reuse output storage where supported. i_triangle uses prepared input with its earcut option enabled. GHX uses clockwise outer boundaries. Spade uses bulk loading followed by a traversal from the convex hull that toggles parity across constraints

### Standard triangulation in Rust

| Method | Convex (1,000) | Other rings (1,000) | Holes (999) | Large (990) |
|---|---:|---:|---:|---:|
| triangulator | 0.051 | 0.284 | 0.989 | 4.802 |
| earcut | 0.085 | 0.724 | 4.148 | 14.663 |
| earcutr | 0.351 | 1.321 | 5.942 | 32.858 |
| lyon_tessellation | 0.407 | 1.334 | 4.206 | 19.386 |
| i_triangle | 0.059 | 0.823 | 2.787 | 11.726 |
| libtess | 0.404 | 1.184 | 3.305 | 13.920 |
| tess2-rust | 2.837 | 6.522 | 15.952 | 67.038 |
| polyclip | 3.009 | 5.376 | 11.295 | 38.379 |

Eleven Lyon inputs did not pass the strict index and area check. The test uses the returned single-precision coordinates and requires equality with the integer tile area

### CDT and refinement in Rust

| Method | Convex (1,000) | Other rings (995) | Holes (935) | Large (897) |
|---|---:|---:|---:|---:|
| triangulator CDT | 0.217 | 0.656 | 2.032 | 9.663 |
| earcut + refine | 0.221 | 1.163 | 5.511 | 20.812 |
| earcutr + refine | 0.495 | 1.799 | 7.589 | 37.041 |
| Spade | 2.114 | 5.733 | 14.031 | 61.413 |
| i_triangle | 0.239 | 1.534 | 4.791 | 20.189 |
| cdt | 2.639 | 6.267 | 13.560 | 50.875 |
| ghx_constrained_delaunay | 1.970 | 4.693 | 9.794 | 37.556 |
| polyclip | 3.168 | 6.855 | 13.773 | 47.490 |
| tess2-rust | 2.859 | 7.446 | 16.449 | 68.866 |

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

The package READMEs emphasize widely downloaded implementations. This comparison also includes smaller libraries with different algorithms or execution models. Delaunator is a point-set reference. For polygon boundaries we also measure it with Constrainautor. The JS and TS packages are version 0.0.5. Rust and WASM were built from this branch, including the experimental WASM CDT configuration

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
