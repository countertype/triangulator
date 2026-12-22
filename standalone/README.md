# Standalone ES modules

Each file contains everything you need to turn polygons into triangles. No package manager or build step required

![A lowercase e shown as a Bézier outline, the default triangulation and a solid black letter](../docs/figures/letter-e.svg)

Copy [triangulator.js](triangulator.js) and the [MIT license](../LICENSE) into your project

```js
import triangulate from './triangulator.js';

const square = [0, 0, 4, 0, 4, 4, 0, 4];
const mesh = triangulate(square);
if (mesh) console.log(mesh.triangles.length / 3); // 2
```

Each group of three indices in `mesh.triangles` identifies a triangle in `mesh.vertices`

## Which file to use

| Module | Minified | Use |
|---|---|---|
| [triangulator.js](triangulator.js) | [minified](triangulator.min.js) | General use, including holes, overlaps and self-intersections |
| [triangulator-indices.js](triangulator-indices.js) | [minified](triangulator-indices.min.js) | [Indices into an existing vertex buffer](../js/README.md#index-only-triangulation) |
| [triangulator-cdt.js](triangulator-cdt.js) | [minified](triangulator-cdt.min.js) | [Constrained Delaunay triangulation](../js/README.md#constrained-delaunay-triangulation) |
| [triangulator-wasm.js](triangulator-wasm.js) | — | [Standard triangulation in WebAssembly](../wasm/README.md) |
| [triangulator-wasm-cdt.js](triangulator-wasm-cdt.js) | — | [Constrained Delaunay in WebAssembly](../wasm/README.md#constrained-delaunay-triangulation) |

Minified files have the same exports as the readable versions. Standard JS and CDT require `BigInt`. The index-only module works without it. Each WASM module embeds its own binary and initializes on import. Both require SIMD and permission to compile WebAssembly

[API](../js/README.md#api) | [How it works](../docs/README.md) | [Regenerate the files](../CONTRIBUTING.md)
