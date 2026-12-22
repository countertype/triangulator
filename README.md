# triangulator

Polygon tessellation for JavaScript, TypeScript, WebAssembly and Rust. It handles holes, shared vertices, overlaps and self-intersections. Choose nonzero or even-odd fill to determine which regions to triangulate

| Implementation | Package | Documentation |
| --- | --- | --- |
| JavaScript | [`triangulator`](https://www.npmjs.com/package/triangulator) [![triangulator on npm](https://img.shields.io/npm/v/triangulator.svg?label=npm)](https://www.npmjs.com/package/triangulator) | [API and JS benchmarks](js/README.md) |
| TypeScript | [`triangulator-ts`](https://www.npmjs.com/package/triangulator-ts) [![triangulator-ts on npm](https://img.shields.io/npm/v/triangulator-ts.svg?label=npm)](https://www.npmjs.com/package/triangulator-ts) | [Typed API and benchmarks](ts/README.md) |
| WebAssembly | [`triangulator-wasm`](https://www.npmjs.com/package/triangulator-wasm) [![triangulator-wasm on npm](https://img.shields.io/npm/v/triangulator-wasm.svg?label=npm)](https://www.npmjs.com/package/triangulator-wasm) | [API and WASM benchmarks](wasm/README.md) |
| Rust | [`triangulator`](https://crates.io/crates/triangulator) [![triangulator on crates.io](https://img.shields.io/crates/v/triangulator.svg?label=crates.io)](https://crates.io/crates/triangulator) | [API and native benchmarks](rust/README.md) |

Each package has its own release cycle and zero runtime dependencies. See the [changelog](CHANGELOG.md) for release notes

To use a [standalone ES module](standalone/README.md), copy the [license](LICENSE) and one of [triangulator.js](standalone/triangulator.js), [triangulator-cdt.js](standalone/triangulator-cdt.js) or [triangulator-wasm.js](standalone/triangulator-wasm.js). The WASM file embeds its binary. The [npm package](wasm/README.md#load-a-binary-separately) also lets you load the binary separately

For existing vertex buffers, the JS and TS packages export [`triangulateIndices`](js/README.md#index-only-triangulation). Its [standalone module](standalone/triangulator-indices.js) contains only the fan and planar sweep code.

## Fill rules

Each contour closes automatically from its last vertex to its first. The fill rule determines which regions become triangles

- **Nonzero** (default) fills a region when the total winding around it is nonzero. Opposite windings cancel
- **Even-odd** toggles the fill each time a ray crosses a contour, regardless of direction

For a square inside another square, both rules leave a hole when the squares wind in opposite directions. If they wind in the same direction, nonzero fills the center and even-odd leaves a hole

## The algorithm

`triangulator` chooses between triangle fans and sweeps based on the geometry of the input

In a convex contour, any vertex can serve as the center of a fan. If a simple contour has just one inward corner, also called a reflex vertex, a fan from that corner covers the contour

A short contour with several inward corners can sometimes be split into [two fans sharing a diagonal](js/DOCS.md#two-fans-sharing-a-diagonal). The diagonal must separate the two sides of the contour, and each fan must cover its side without folding over itself. Rust and WASM try this split when the input consists of packed xy pairs

The planar sweep visits vertices in order of y, then x. Each filled interval keeps a chain of vertices along its unfinished boundary. As the chain grows, the sweep cuts off triangles where new corners become convex

If the edges cross or the fill requires tracking winding numbers, the crossing sweep takes over. It splits edges where they meet and gives each intersection a single vertex, reusing an input vertex when possible

For example, the contour `(0,0) → (4,4) → (0,4) → (4,0)` crosses at `(2,2)`. Both triangles use the new point at index 4. JS, TS and WASM return an extended coordinate array. Rust writes the extra coordinates to a separate buffer. The [full docs](js/DOCS.md) follow the sweep through a notch, a hole and a crossing

When rounding makes the order of crossings ambiguous, the algorithm can repeat the sweep with exact arithmetic. The output still uses double precision. If the mesh cannot be represented, JS, TS and WASM return `null`. Rust returns `None` or `false`, depending on the entry point. A successful mesh with no triangles means the selected fill is empty.

## Constrained Delaunay triangulation

Import `triangulator/cdt` in JavaScript or `triangulator-ts/cdt` in TypeScript. In Rust, call `polygon.cdt()`. These entry points use the standard fill rules and mesh formats. Only the boundary of the selected fill is constrained. See [how CDT works](js/DOCS.md#constrained-delaunay-triangulation) for the edge and precision checks

## Performance

Time to triangulate 119,680 vector-tile polygons on an Apple M2 Max.

| Implementation | Version | Nonzero | Even-odd |
|---|---|---:|---:|
| [JavaScript](benchmarks/README.md#javascript-and-typescript) | 0.0.10 | 115.94 ms | 109.90 ms |
| [TypeScript](benchmarks/README.md#sweep-order) | 0.0.9 | 113.68 ms | — |
| [Rust](benchmarks/README.md#rust) | 0.0.9 | 47.265 ms | — |
| [WebAssembly](benchmarks/README.md#webassembly) | 0.0.7 | — | 82.964 ms |

A dash means no timing is reported. Rust reuses output buffers. The web builds return fresh indices. [Benchmark methods](benchmarks/README.md) · [Other libraries](benchmarks/peers/README.md)

## Development

Use Node.js 22.12 or newer, npm and a recent stable Rust toolchain. Run from the repository root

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

JavaScript can be imported directly from `js/src/index.js`. Edit the exact crossing scheduler in `ts/src/precise.ts`. The JS build generates `js/src/precise.js` and the readable and minified standalone JS modules. The JS package also ships the minified files in `dist/` for direct browser imports. For Rust alone, `cargo test --manifest-path rust/Cargo.toml` needs no Node setup

[Shared fixtures](fixtures/README.md) supply the same tile polygons, regression cases and seeded random contours across implementations. See [benchmarks](benchmarks/README.md) for the measurements and commands

## Packaging

```sh
npm pack -w js
npm pack -w ts
npm pack -w wasm
cargo package --manifest-path rust/Cargo.toml
```

The root is private. Each command builds one distribution without publishing it. See the [release checklist](RELEASING.md) for version checks and publishing commands.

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
- [libtess](https://crates.io/crates/libtess), the Rust port of the GLU tessellator used in the [native comparisons](benchmarks/rust.md#rust-libraries)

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
