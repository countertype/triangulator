# Benchmarks

[JavaScript and TypeScript](#javascript-and-typescript) | [Rust](#rust) | [WebAssembly](#webassembly) | [Small polygons](#small-polygons) | [Sweep order](#sweep-order) | [Commands](#reproduce-the-benchmarks)

Milliseconds on an Apple M2 Max. Each column covers 1,000 [map polygons](../fixtures/README.md) unless noted. The first three groups have 5–80 vertices, the large group 81–512. Lower is faster

<a id="javascript-throughput-on-map-polygons"></a>

## JavaScript and TypeScript

On all 119,680 polygons, triangulator took 109.94 ms (107.91 ms minified) and Earcut 3.2.5 took 449.54 ms

| Method | Convex | Other rings | Holes | Large |
|---|---:|---:|---:|---:|
| triangulator JS | 0.057 | 0.606 | 1.957 | 12.306 |
| triangulator TS | 0.058 | 0.599 | 1.935 | 12.294 |
| Earcut | 0.133 | 0.849 | 5.492 | 32.936 |
| libtess-ts | 1.751 | 4.663 | 12.773 | 60.622 |
| Delaunator | 1.317 | — | — | — |

Delaunator fills the convex hull, so only the convex sample is comparable

### CDT and refinement

JS 0.0.8 and TS 0.0.7 on Node 25.5.0 (`f539506`).

| Method | Convex (962) | Other rings (956) | Holes (826) | Large (409) |
|---|---:|---:|---:|---:|
| triangulator JS CDT | 0.230 | 1.553 | 4.087 | 8.467 |
| triangulator TS CDT | 0.231 | 1.439 | 4.207 | 8.306 |
| Earcut + refine | 0.365 | 1.690 | 6.698 | 16.524 |
| Delaunator + Constrainautor | 1.677 | 5.594 | 13.778 | 29.403 |
| poly2tri | 1.614 | 5.430 | 13.756 | 29.750 |
| cdt2d | 7.992 | 37.806 | 114.084 | 303.766 |
| Delaunator | 1.141 | — | — | — |

## Rust

On all 119,680 polygons, triangulator 0.0.9 took 46.41 ms and the earcut crate 0.4.12 took 215.97 ms. The [Rust comparison](../rust/examples/bench_lean.rs) uses even-odd fill on one thread, reuses buffers and sums the best of 15 passes per polygon group

| Method | Convex | Other rings | Holes (999) | Large (990) |
|---|---:|---:|---:|---:|
| triangulator | 0.044 | 0.292 | 0.951 | 4.626 |
| earcut | 0.078 | 0.643 | 4.206 | 14.503 |
| earcutr | 0.324 | 1.273 | 5.934 | 32.302 |
| i_triangle | 0.051 | 0.681 | 2.762 | 11.537 |
| polyclip | 2.775 | 5.405 | 11.237 | 37.895 |
| tess2-rust | 2.755 | 6.393 | 15.526 | 66.266 |
| lyon_tessellation | 0.396 | 1.418 | 4.367 | 19.099 |
| libtess | 0.399 | 1.180 | 3.327 | 13.493 |

### CDT and refinement

| Method | Convex | Other rings (995) | Holes (935) | Large (897) |
|---|---:|---:|---:|---:|
| triangulator CDT | 0.220 | 0.707 | 2.071 | 9.697 |
| earcut + refine | 0.224 | 1.209 | 5.580 | 20.602 |
| earcutr + refine | 0.469 | 1.864 | 7.517 | 36.368 |
| i_triangle | 0.233 | 1.442 | 4.543 | 19.738 |
| polyclip | 3.267 | 6.791 | 13.530 | 46.999 |
| tess2-rust | 2.926 | 7.385 | 16.233 | 67.845 |
| Spade | 2.053 | 5.995 | 13.570 | 60.301 |
| cdt | 2.705 | 6.346 | 13.225 | 50.904 |
| ghx_constrained_delaunay | 2.033 | 4.670 | 9.672 | 37.726 |

<a id="webassembly-comparison"></a>

## WebAssembly

On all 119,680 polygons, triangulator took 74.56 ms and Earstrip 0.5.0 took 194.33 ms, including copies in and out of WASM

| Method | Convex | Other rings | Holes | Large |
|---|---:|---:|---:|---:|
| triangulator WASM | 0.079 | 0.396 | 1.270 | 6.370 |
| Earstrip WASM | 0.120 | 0.505 | 2.835 | 15.060 |

<a id="webassembly-startup"></a>

### Startup

| Build | Import | First call | First 1,000 after import | Total |
|---|---:|---:|---:|---:|
| triangulator WASM | 1.937 | 0.161 | 1.011 | 2.949 |
| Earstrip WASM 0.5.0 | 2.976 | 0.505 | 1.523 | 4.529 |

### CDT

<details>
<summary>CDT</summary>

This comparison used the experimental build at `f539506` on Node 25.5.0.

| Method | Convex (1,000) | Other rings (998) | Holes (995) | Large (958) |
|---|---:|---:|---:|---:|
| triangulator WASM CDT | 0.340 | 1.074 | 3.747 | 14.175 |
| Trueform WASM | 28.352 | 43.623 | 74.580 | 210.978 |
| Triangle WASM | 2.987 | 7.691 | 19.594 | 81.087 |

## Small polygons

The [README comparison](../README.md#by-polygon-size) takes its holes and 81–512 columns from the Holes and Large columns above, divided by the polygon count. The 513+ column times all 192 fixture polygons above 512 vertices, which have 514–12,864 vertices and all have holes. Its first four columns include every single ring with 3–16 vertices in fixture order. The four groups contain 39,163, 32,290, 17,143 and 8,432 polygons respectively

The [JS and WASM runner](bench-small.mjs) checks indices and area before timing. Each process alternates the libraries over four warmups and 15 measured passes, repeating each group to time at least 16,000 calls per pass. The table reports the median of three process medians. For Rust we divide the [best group times](../rust/examples/bench_lean.rs) over 15 passes by the polygon counts

## Sweep order

Nonzero fill, median of 17 passes after four warmups. The fractional sample scales each coordinate by 0.123

| Workload | Polygons | JS | TS | Rust |
|---|---:|---:|---:|---:|
| Integer vector tiles, all sizes | 119,680 | 114.69 | 114.64 | 47.265 |
| Fractional tiles, 129+ vertices | 1,247 | 53.61 | 54.46 | 23.475 |
| Figure eights, 16–128 vertices | 3,000 | 31.16 | 31.16 | 20.580 |
| Figure eights, 129–368 vertices | 700 | 22.95 | 22.85 | 9.826 |
| Closed figure eights, 501 vertices | 200 | 13.19 | 12.30 | 5.677 |
| Touching squares, 112 vertices | 1,000 | 5.86 | 5.89 | 1.435 |
| Touching squares, 1,024 vertices | 100 | 5.62 | 5.54 | 1.564 |

<a id="command-line"></a>

## Reproduce the benchmarks

Run from the repository root with Node 22.22.1 and rustc 1.92.0

```sh
npm ci
npm run build -w ts
rustup target add wasm32-unknown-unknown
npm run build:wasm

# Standard comparisons
for i in 1 2 3; do node benchmarks/peers/web.mjs --standard; done
for i in 1 2 3; do npm run bench:peers:rust; done

# Small polygons
for i in 1 2 3; do
    node benchmarks/bench-small.mjs
    node benchmarks/bench-small.mjs --wasm
done

# Full fixture and startup
for start in 0 1 2; do node benchmarks/bench-throughput.mjs "$start"; done
(cd rust && cargo run --release --example bench_lean -- 15)
npm run bench:wasm
npm run bench:wasm:startup

# Sweep order
node benchmarks/bench-paths.mjs
node benchmarks/bench-paths.mjs --ts
npm run fixtures
(cd rust && cargo run --release --example bench_paths)

# Include web CDT
npm ci --prefix benchmarks/peers --ignore-scripts
for i in 1 2 3; do npm run bench:peers:web; done
```

The [web](peers/web.mjs) and [Rust](../rust/comparisons/examples/bench_peers.rs) tables report the median of three process medians, each with four warmups and nine measured passes in rotating order. Each group includes only polygons that passed every participating method’s checks. We check indices and area before timing. CDT also checks triangle count, nondegenerate faces, edge pairing, boundaries and local Delaunay legality

The [full JS fixture](bench-throughput.mjs) uses the same timing schedule. The [WASM fixture](bench-wasm.mjs) uses 15 timed passes. Both use even-odd fill. Startup measures import through the first 1,000 convex polygons in 15 fresh processes per build, repeated three times

See the [web lockfile](../package-lock.json), [CDT dependencies](peers/package-lock.json) and [Rust dependencies](../rust/comparisons/Cargo.toml) for versions. The [Earcut fixture](../fixtures/README.md) includes Earcut 3.2.5.

[Implementation history](history.md) | [Native comparisons](rust.md) | [Skia](skia.md)
