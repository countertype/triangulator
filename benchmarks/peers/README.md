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
| triangulator JS | 0.076 | 0.590 | 1.906 | 12.047 |
| triangulator TS | 0.077 | 0.586 | 1.908 | 12.154 |
| Earcut | 0.131 | 0.841 | 5.237 | 31.385 |
| libtess-ts | 1.625 | 4.604 | 12.200 | 58.717 |
| Delaunator | 1.257 | — | — | — |

### CDT and refinement on V8

The JS and TS rows use the `/cdt` entry points. Earcut runs its own refinement pass. Constrainautor inserts the boundary edges into Delaunator’s triangulation and the adapter removes exterior faces

| Method | Convex (962) | Other rings (956) | Holes (826) | Large (409) |
|---|---:|---:|---:|---:|
| triangulator JS CDT | 0.243 | 1.396 | 3.950 | 8.578 |
| triangulator TS CDT | 0.270 | 1.378 | 3.812 | 8.515 |
| Earcut + refine | 0.381 | 1.618 | 6.622 | 15.850 |
| Delaunator + Constrainautor | 1.568 | 5.425 | 12.777 | 28.444 |
| poly2tri | 1.601 | 5.314 | 13.218 | 29.348 |
| cdt2d | 7.819 | 37.483 | 113.078 | 297.769 |
| Delaunator | 1.117 | — | — | — |

The CDT checks excluded 94 Earcut inputs by triangle count. On the original input coordinates, 788 poly2tri outputs had at least one interior edge that failed the in-circle check. Exclusions overlap

## WebAssembly

The [web adapters](web.mjs) include the cost of moving data between JavaScript and WebAssembly on every call. Separate benchmarks measure [startup in fresh processes](../README.md#webassembly-startup) and [throughput on the full fixture](../README.md#webassembly-comparison)

### Standard WebAssembly triangulation

| Method | Convex (1,000) | Other rings (1,000) | Holes (1,000) | Large (1,000) |
|---|---:|---:|---:|---:|
| triangulator WASM | 0.078 | 0.423 | 1.378 | 6.723 |
| triangulator WASM compact | 0.125 | 0.672 | 2.158 | 9.745 |
| Earstrip WASM | 0.117 | 0.503 | 2.898 | 14.838 |

### WebAssembly CDT

The triangulator WASM CDT rows use experimental builds of the Rust implementation. The published WASM entry points do not expose CDT. The adapters mark all boundary edges for Triangle and Trueform. Triangle also needs a point inside each hole. Trueform returns its own point numbering, which the adapter maps back to the input before validation

| Method | Convex (1,000) | Other rings (998) | Holes (995) | Large (958) |
|---|---:|---:|---:|---:|
| triangulator WASM CDT | 0.765 | 1.737 | 5.561 | 23.882 |
| triangulator WASM compact CDT | 1.042 | 2.358 | 7.773 | 33.512 |
| Trueform WASM | 49.328 | 63.624 | 108.341 | 295.161 |
| Triangle WASM | 6.337 | 14.295 | 34.935 | 138.732 |

On the original input coordinates, 49 Trueform outputs had at least one interior edge that failed the in-circle check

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

The package READMEs emphasize widely downloaded implementations. This comparison also includes smaller libraries with different algorithms or execution models. Delaunator is a point-set reference. For polygon boundaries we also measure it with Constrainautor. The comparison uses triangulator 0.0.6 for JavaScript, TypeScript and Rust and triangulator-wasm 0.0.3 for standard WebAssembly triangulation. The two WASM CDT profiles are benchmark builds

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
