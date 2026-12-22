# triangulator

Triangulate polygons with holes, touching edges, overlaps and self-intersections. No runtime dependencies

![A lowercase e shown as a Bézier outline, the default triangulation and a solid black letter](docs/figures/letter-e.svg)

```sh
npm install triangulator
```

```js
import triangulate from 'triangulator';

const square = [0, 0, 4, 0, 4, 4, 0, 4];
const mesh = triangulate(square);
if (mesh) console.log(mesh.triangles.length / 3); // 2
```

Each triple in `mesh.triangles` indexes `mesh.vertices`. [Crossings](docs/README.md#intersections) can add vertices. For an existing vertex buffer, use [`triangulateIndices`](js/README.md#index-only-triangulation) in JS or TS

| Implementation | Package | Documentation |
| --- | --- | --- |
| JavaScript | [`triangulator`](https://www.npmjs.com/package/triangulator) [![triangulator on npm](https://img.shields.io/npm/v/triangulator.svg?label=npm)](https://www.npmjs.com/package/triangulator) | [JavaScript API](js/README.md) |
| TypeScript | [`triangulator-ts`](https://www.npmjs.com/package/triangulator-ts) [![triangulator-ts on npm](https://img.shields.io/npm/v/triangulator-ts.svg?label=npm)](https://www.npmjs.com/package/triangulator-ts) | [TypeScript API](ts/README.md) |
| WebAssembly | [`triangulator-wasm`](https://www.npmjs.com/package/triangulator-wasm) [![triangulator-wasm on npm](https://img.shields.io/npm/v/triangulator-wasm.svg?label=npm)](https://www.npmjs.com/package/triangulator-wasm) | [WebAssembly API](wasm/README.md) |
| Rust | [`triangulator`](https://crates.io/crates/triangulator) [![triangulator on crates.io](https://img.shields.io/crates/v/triangulator.svg?label=crates.io)](https://crates.io/crates/triangulator) | [Rust API](rust/README.md) |

[Illustrated guide](docs/README.md) | [Standalone ES modules](standalone/README.md) | [Changelog](CHANGELOG.md)

## Fill rules

Follow the outline of the *e*. It winds twice around the two orange patches where the crossbar overlaps the curve

![Triangles span the crossbar of the e under nonzero fill. Even-odd leaves a slit on the left and a triangular gap on the right](docs/figures/winding.svg)

Nonzero, (the default) fills those patches once. Even-odd cuts them out. [See what happens with nested contours](docs/README.md#nested-contours)

## The algorithm

`triangulator` combines fans and sweeps. A simple outline can often be cut into [one or two fans](docs/README.md#two-fans-sharing-a-diagonal). For more complex shapes, a [scanline](docs/README.md#a-polygon-with-a-notch) sweeps across the polygon, cutting triangles as it goes

When an outline [crosses itself](docs/README.md#intersections), the sweep uses the fill rule to decide which parts to cover. In the middle *e* above, the triangles go straight across the overlap

## Constrained Delaunay triangulation

Use `triangulator/cdt`, `triangulator-ts/cdt` or Rust’s `polygon.cdt()` to [flip interior edges](docs/README.md#constrained-delaunay-triangulation) while preserving the boundary of the fill

## Performance

Time to triangulate 119,680 vector-tile polygons on an Apple M2 Max

| Implementation | Version | Nonzero | Even-odd |
|---|---|---:|---:|
| [JavaScript](benchmarks/README.md#javascript-and-typescript) | 0.0.11 | 114.69 ms | 109.94 ms |
| [TypeScript](benchmarks/README.md#sweep-order) | 0.0.10 | 114.64 ms | — |
| [Rust](benchmarks/README.md#rust) | 0.0.9 | 47.265 ms | — |
| [WebAssembly](benchmarks/README.md#webassembly) | 0.0.7 | — | 81.893 ms |

A dash means no timing is reported. Rust reuses output buffers. The web builds return fresh indices. [Benchmarks and library comparisons](benchmarks/README.md)

## Development

[Build and test](CONTRIBUTING.md) | [Packaging](CONTRIBUTING.md#packaging) | [Releases](RELEASING.md)

## Sources

Eric Veach’s [libtess sweep](https://fossies.org/linux/www/old/amaya-fullsrc-11.4.4.tgz/Mesa/src/glu/sgi/libtess/sweep.c) at SGI inspired the treatment of self-intersections and winding

<details>
<summary>References and acknowledgments</summary>

### Triangulation during the sweep

- M. R. Garey, D. S. Johnson, F. P. Preparata, R. E. Tarjan. *Triangulating a simple polygon.* Information Processing Letters 7(4), 1978, 175–179
- S. Hertel, K. Mehlhorn. *Fast triangulation of the plane with respect to simple polygons.* Information and Control 64(1–3), 1985, 52–76

### Detecting and reporting intersections

- M. I. Shamos, D. Hoey. *Geometric intersection problems.* 17th Annual Symposium on Foundations of Computer Science, 1976, 208–215
- J. L. Bentley, T. A. Ottmann. *Algorithms for reporting and counting geometric intersections.* IEEE Transactions on Computers C-28(9), 1979, 643–647

### Triangle quality

[Edelsbrunner, Tan and Waupotitsch (1992)](https://doi.org/10.1137/0913058) on minimizing the largest angle informed our [local diagonal checks](docs/README.md#choosing-diagonals)

### Delaunay edge legalization

- [Lawson (1972)](https://doi.org/10.1016/0012-365X(72)90093-3) on edge flips and [Domiter and Žalik (2008)](https://doi.org/10.1080/13658810701492241) on legalization during a sweep
- [Delaunator](https://github.com/mapbox/delaunator) and [Earcut’s refinement pass](https://github.com/mapbox/earcut#refinetriangles-vertices-dimensions--2) for paired edges and the stack of pending checks
- [Fan et al., gCDT (2026)](https://doi.org/10.1145/3799902.3811042) for separating triangulation from legalization and choosing precision from coordinate bounds
- [Shewchuk (1997)](https://doi.org/10.1007/PL00009321) for floating-point error bounds and [Trueform](https://github.com/polydera/trueform/blob/9c39e59e9ded5a0c5941026930601a882f99aefe/include/trueform/topology/cdt/build_delaunay_topology.hpp) for predicate selection in Rust

</details>

## License

[MIT](LICENSE). The [Earcut fixtures](fixtures/README.md) retain their [ISC license](LICENSE_THIRD_PARTY)
