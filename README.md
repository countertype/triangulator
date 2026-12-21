# triangulator

Polygon tessellation for JavaScript, TypeScript, WebAssembly and Rust. It handles holes, shared vertices, overlaps and self-intersections. Choose nonzero or even-odd fill to determine which regions to triangulate

| Implementation | Package | Documentation |
| --- | --- | --- |
| JavaScript | [`triangulator`](https://www.npmjs.com/package/triangulator) [![triangulator on npm](https://img.shields.io/npm/v/triangulator.svg?label=npm)](https://www.npmjs.com/package/triangulator) | [API and JS benchmarks](js/README.md) |
| TypeScript | [`triangulator-ts`](https://www.npmjs.com/package/triangulator-ts) [![triangulator-ts on npm](https://img.shields.io/npm/v/triangulator-ts.svg?label=npm)](https://www.npmjs.com/package/triangulator-ts) | [Typed API and benchmarks](ts/README.md) |
| WebAssembly | [`triangulator-wasm`](https://www.npmjs.com/package/triangulator-wasm) [![triangulator-wasm on npm](https://img.shields.io/npm/v/triangulator-wasm.svg?label=npm)](https://www.npmjs.com/package/triangulator-wasm) | [API and WASM benchmarks](wasm/README.md) |
| Rust | [`triangulator`](https://crates.io/crates/triangulator) [![triangulator on crates.io](https://img.shields.io/crates/v/triangulator.svg?label=crates.io)](https://crates.io/crates/triangulator) | [API and native benchmarks](rust/README.md) |

Each package has its own release cycle and zero runtime dependencies. See the [changelog](CHANGELOG.md) for release notes

To use a [standalone ES module](standalone/README.md), copy [triangulator.js](standalone/triangulator.js), [triangulator-cdt.js](standalone/triangulator-cdt.js) or [triangulator-wasm.js](standalone/triangulator-wasm.js). The WASM file embeds its binary. The [npm package](wasm/README.md#load-a-binary-separately) also lets you load the binary separately

## Fill rules

Each contour closes automatically from its last vertex to its first. The fill rule determines which regions become triangles

- **Nonzero** (default) fills a region when the total winding around it is nonzero. Opposite windings cancel
- **Even-odd** toggles the fill each time a ray crosses a contour, regardless of direction

For a square inside another square, both rules leave a hole when the squares wind in opposite directions. If they wind in the same direction, nonzero fills the center and even-odd leaves a hole

## The algorithm

The number of vertices and the turns along the outline determine whether `triangulator` can triangulate a contour directly. Otherwise it tracks filled intervals along a scanline and emits triangles as it sweeps

In a convex contour, any vertex can serve as the center of a fan. If a simple contour has just one inward corner, also called a reflex vertex, a fan from that corner covers the contour

A short contour with several inward corners can sometimes be split into [two fans sharing a diagonal](js/DOCS.md#two-fans-sharing-a-diagonal). The diagonal must separate the two sides of the contour, and each fan must cover its side without folding over itself. Rust and WASM try this split when the input consists of packed xy pairs

The planar sweep visits vertices in order of y, then x. Each filled interval keeps a chain of vertices along its unfinished boundary. As the chain grows, the sweep cuts off triangles where new corners become convex

If the edges cross or the fill requires tracking winding numbers, the crossing sweep takes over. It splits edges where they meet and gives each intersection a single vertex, reusing an input vertex when possible

For example, the contour `(0,0) → (4,4) → (0,4) → (4,0)` crosses at `(2,2)`. Both triangles use the new point at index 4. JS, TS and WASM return an extended coordinate array. Rust writes the extra coordinates to a separate buffer. The [illustrated guide](js/DOCS.md) follows the sweep through a notch, a hole and a crossing

## Constrained Delaunay triangulation

Import `triangulator/cdt` in JavaScript or `triangulator-ts/cdt` in TypeScript. In Rust, call `polygon.cdt()`. These entry points use the standard fill rules and mesh formats. Only the boundary of the selected fill is constrained. See [how CDT works](js/DOCS.md#constrained-delaunay-triangulation) for the edge and precision checks

The [native CDT benchmark](rust/README.md#native-cdt) at `f539506` measured **66.42 ms** for 117,005 polygons on an Apple M2 Max, including edge legalization

## Performance

The [library comparisons](benchmarks/peers/README.md) cover standard triangulation and constrained Delaunay output separately for [JavaScript and compiled TypeScript](benchmarks/peers/README.md#javascript-and-compiled-typescript), [WebAssembly](benchmarks/peers/README.md#webassembly) and [native Rust](benchmarks/peers/README.md#native-rust)

The [WebAssembly benchmarks](benchmarks/README.md#webassembly-comparison) use triangulator-wasm 0.0.6 with Node 25.5.0 (V8 14.1) on an Apple M2 Max. The [startup measurement](benchmarks/README.md#webassembly-startup) includes import and the first 1,000 convex polygons. The full fixture covers 119,680 map polygons after warmup. Both timings include input and output copies and use one call per polygon

| Implementation | Import and first 1,000 (ms) | Full fixture (ms) |
|---|---:|---:|
| triangulator WASM | 2.988 | 77.190 |
| Earstrip WASM 0.5.0 | 4.483 | 192.474 |

[Native Rust and C++](rust/README.md#speed) reuse output buffers. In a [separate CPU comparison](benchmarks/skia.md) on the same map fixture, triangulator processed 5.2× as many polygons per second as Skia m124’s Ganesh triangulator with both writing float vertex lists. [Node workers](benchmarks/README.md#node-worker-batches) and [Rust batches](rust/README.md#parallel-batches) process independent polygons in parallel

## Development

Use Node.js 22 or newer, npm and a recent stable Rust toolchain. Run from the repository root

```sh
npm ci
npm run build       # refresh standalone JS files and build declarations and TypeScript
npm test            # JS and TS tests, then exact mesh comparisons
npm run test:rust   # export fixtures, run Cargo tests and the geometry checks
rustup target add wasm32-unknown-unknown
npm run build:wasm  # refresh standalone/triangulator-wasm.js
npm run test:wasm   # build WASM, verify the geometry and test the npm tarball
npm run test:all    # all suites
```

JavaScript can be imported directly from `js/src/index.js`. The generated files in `js/dist/`, `ts/dist/` and `wasm/dist/` stay local. For Rust alone, `cargo test --manifest-path rust/Cargo.toml` needs no Node setup

[Shared fixtures](fixtures/README.md) supply the same tile polygons, regression cases and seeded random contours across implementations. See [benchmarks](benchmarks/README.md) for the measurements and commands

## Packaging

```sh
npm pack -w js
npm pack -w ts
npm pack -w wasm
cargo package --manifest-path rust/Cargo.toml
```

The root is private. Each command builds one distribution without publishing it. Select the intended npm workspace for each release, for example `npm publish -w wasm --access public`

## Sources

### Triangulation during the sweep

Each region keeps a chain of pending vertices. The sweep cuts triangles from the ends of the chain as it encounters new vertices

- M. R. Garey, D. S. Johnson, F. P. Preparata, R. E. Tarjan. *Triangulating a simple polygon.* Information Processing Letters 7(4), 1978, 175–179
- S. Hertel, K. Mehlhorn. *Fast triangulation of the plane with respect to simple polygons.* Information and Control 64(1–3), 1985, 52–76

### Detecting and reporting intersections

The planar sweep checks the order of neighboring edges. The crossing sweep queues intersections between neighbors as events

- M. I. Shamos, D. Hoey. *Geometric intersection problems.* 17th Annual Symposium on Foundations of Computer Science, 1976, 208–215
- J. L. Bentley, T. A. Ottmann. *Algorithms for reporting and counting geometric intersections.* IEEE Transactions on Computers C-28(9), 1979, 643–647

### Self-intersections and fill rules

Eric Veach’s work on **libtess**, the GLU tessellator at Silicon Graphics, inspired how triangulator handles self-intersections. The sweep splits edges where they cross and uses winding numbers to decide which regions to fill

- Eric Veach. [`libtess/sweep.c`](https://fossies.org/linux/www/old/amaya-fullsrc-11.4.4.tgz/Mesa/src/glu/sgi/libtess/sweep.c), Silicon Graphics, July 1994
- [libtess](https://crates.io/crates/libtess), the Rust port of the GLU tessellator used in the [native comparisons](rust/README.md#rust-libraries)

### Triangle quality

[Edelsbrunner, Tan and Waupotitsch (1992)](https://doi.org/10.1137/0913058) study triangulations that minimize the largest angle. Their work informed our investigation of local improvements during the planar sweep

For ordinary triangulation of larger polygons, the JavaScript, TypeScript, Rust and WebAssembly implementations can [flip a diagonal](js/DOCS.md#choosing-diagonals) as soon as the triangle on its other side appears. The sweep checks selected diagonals to reduce thin triangles

### Delaunay edge legalization

[Domiter and Žalik (2008)](https://doi.org/10.1080/13658810701492241) describe legalization during a sweep. For constrained Delaunay triangulation, triangulator records the neighboring triangle along each unfinished edge and defers flips until the sweep ends. This keeps the chains intact and lets legalization begin without rebuilding adjacency

- [Lawson (1972)](https://doi.org/10.1016/0012-365X(72)90093-3) describes diagonal flips. [Delaunator](https://github.com/mapbox/delaunator) and [Earcut’s refinement pass](https://github.com/mapbox/earcut#refinetriangles-vertices-dimensions--2) informed the use of flat triangle indices, paired edges and a stack of pending checks
- [Fan et al., gCDT (2026)](https://doi.org/10.1145/3799902.3811042) inspired the separation of triangulation and legalization, local propagation after a flip and the use of coordinate bounds to choose arithmetic precision. triangulator works directly with the supplied coordinates
- [Shewchuk (1997)](https://doi.org/10.1007/PL00009321) describes how to use a floating-point error bound to decide when a geometric predicate needs more precision. The Rust CDT implementation also draws on [Trueform’s predicate selection](https://github.com/polydera/trueform/blob/9c39e59e9ded5a0c5941026930601a882f99aefe/include/trueform/topology/cdt/build_delaunay_topology.hpp). For uncertain signs it sums the determinant terms exactly using the binary representation of each coordinate

## License

[MIT](LICENSE). The [Earcut fixtures and benchmark code](fixtures/README.md) retain their ISC license. See [LICENSE_THIRD_PARTY](LICENSE_THIRD_PARTY) for the test and benchmark notices
