# triangulator

Triangulate polygons with holes, touching edges, overlaps and self-intersections. No runtime dependencies.

```sh
npm install triangulator
```

```js
import triangulate from 'triangulator';

// A bow tie. The two diagonals cross at (2, 2).
const mesh = triangulate([0, 0, 4, 4, 0, 4, 4, 0]);

if (mesh) {
    console.log(mesh.triangles); // [0, 3, 4, 2, 4, 1]
    console.log(mesh.vertices);  // Float64Array [0, 0, 4, 4, 0, 4, 4, 0, 2, 2]
}
```

Each triple indexes the returned vertices. Here both triangles use vertex 4, the new intersection. If you need indices into an existing buffer, use [`triangulateIndices`](js/README.md#index-only-triangulation) in JavaScript or TypeScript.

| Implementation | Package | Documentation |
| --- | --- | --- |
| JavaScript | [`triangulator`](https://www.npmjs.com/package/triangulator) [![triangulator on npm](https://img.shields.io/npm/v/triangulator.svg?label=npm)](https://www.npmjs.com/package/triangulator) | [JavaScript API](js/README.md) |
| TypeScript | [`triangulator-ts`](https://www.npmjs.com/package/triangulator-ts) [![triangulator-ts on npm](https://img.shields.io/npm/v/triangulator-ts.svg?label=npm)](https://www.npmjs.com/package/triangulator-ts) | [TypeScript API](ts/README.md) |
| WebAssembly | [`triangulator-wasm`](https://www.npmjs.com/package/triangulator-wasm) [![triangulator-wasm on npm](https://img.shields.io/npm/v/triangulator-wasm.svg?label=npm)](https://www.npmjs.com/package/triangulator-wasm) | [WebAssembly API](wasm/README.md) |
| Rust | [`triangulator`](https://crates.io/crates/triangulator) [![triangulator on crates.io](https://img.shields.io/crates/v/triangulator.svg?label=crates.io)](https://crates.io/crates/triangulator) | [Rust API](rust/README.md) |

[Standalone ES modules](standalone/README.md) | [Changelog](CHANGELOG.md)

## Fill rules

Contours close automatically. For two overlapping squares, the fill rule decides whether to triangulate the overlap.

| Winding of the squares | Nonzero (default) | Even-odd |
|---|---|---|
| Same direction | Filled once | Empty |
| Opposite directions | Empty | Empty |

Nonzero fills wherever the winding number is nonzero. Even-odd fills wherever it's odd. For a hole under either rule, wind the inner contour opposite to the outer one.

## The algorithm

Triangulator combines triangle fans and sweeps. For a single contour it first looks for a direct triangulation. The planar sweep handles more complicated outlines and holes.

When edges cross, the crossing sweep counts how many times the outline winds around each region. The sweep resolves intersections and overlaps as it triangulates. It splits edges at intersections and keeps a boundary only where the fill changes. Under nonzero fill, two overlapping squares wound the same way can form a single mesh without a seam through the overlap.

[Follow the sweep through a notch](js/DOCS.md#a-polygon-with-a-notch) or see [how intersections are handled](js/DOCS.md#intersections).

## Constrained Delaunay triangulation

Use `triangulator/cdt`, `triangulator-ts/cdt` or Rust’s `polygon.cdt()` to [flip interior edges](js/DOCS.md#constrained-delaunay-triangulation) while preserving the boundary of the fill.

## Performance

Time to triangulate 119,680 vector-tile polygons on an Apple M2 Max.

| Implementation | Version | Nonzero | Even-odd |
|---|---|---:|---:|
| [JavaScript](benchmarks/README.md#javascript-and-typescript) | 0.0.10 | 115.94 ms | 109.90 ms |
| [TypeScript](benchmarks/README.md#sweep-order) | 0.0.9 | 113.68 ms | — |
| [Rust](benchmarks/README.md#rust) | 0.0.9 | 47.265 ms | — |
| [WebAssembly](benchmarks/README.md#webassembly) | 0.0.7 | — | 82.964 ms |

A dash means no timing is reported. Rust reuses output buffers. The web builds return fresh indices. [Benchmark methods](benchmarks/README.md) | [Other libraries](benchmarks/peers/README.md)

## Development

[Build and test](CONTRIBUTING.md) | [Packaging](CONTRIBUTING.md#packaging) | [Releases](RELEASING.md)

## Sources

Eric Veach’s [libtess sweep](https://fossies.org/linux/www/old/amaya-fullsrc-11.4.4.tgz/Mesa/src/glu/sgi/libtess/sweep.c) at Silicon Graphics inspired the treatment of self-intersections and winding.

<details>
<summary>References and acknowledgments</summary>

### Triangulation during the sweep

- M. R. Garey, D. S. Johnson, F. P. Preparata, R. E. Tarjan. *Triangulating a simple polygon.* Information Processing Letters 7(4), 1978, 175–179
- S. Hertel, K. Mehlhorn. *Fast triangulation of the plane with respect to simple polygons.* Information and Control 64(1–3), 1985, 52–76

### Detecting and reporting intersections

- M. I. Shamos, D. Hoey. *Geometric intersection problems.* 17th Annual Symposium on Foundations of Computer Science, 1976, 208–215
- J. L. Bentley, T. A. Ottmann. *Algorithms for reporting and counting geometric intersections.* IEEE Transactions on Computers C-28(9), 1979, 643–647

### Triangle quality

[Edelsbrunner, Tan and Waupotitsch (1992)](https://doi.org/10.1137/0913058) on minimizing the largest angle informed our [local diagonal checks](js/DOCS.md#choosing-diagonals).

### Delaunay edge legalization

- [Lawson (1972)](https://doi.org/10.1016/0012-365X(72)90093-3) on edge flips and [Domiter and Žalik (2008)](https://doi.org/10.1080/13658810701492241) on legalization during a sweep.
- [Delaunator](https://github.com/mapbox/delaunator) and [Earcut’s refinement pass](https://github.com/mapbox/earcut#refinetriangles-vertices-dimensions--2) for paired edges and the stack of pending checks.
- [Fan et al., gCDT (2026)](https://doi.org/10.1145/3799902.3811042) for separating triangulation from legalization and choosing precision from coordinate bounds.
- [Shewchuk (1997)](https://doi.org/10.1007/PL00009321) for floating-point error bounds and [Trueform](https://github.com/polydera/trueform/blob/9c39e59e9ded5a0c5941026930601a882f99aefe/include/trueform/topology/cdt/build_delaunay_topology.hpp) for predicate selection in Rust.

</details>

## License

[MIT](LICENSE). The [Earcut fixtures](fixtures/README.md) retain their [ISC license](LICENSE_THIRD_PARTY).
