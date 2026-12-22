# Standalone ES modules

Copy the module you need and the [MIT license](../LICENSE) into your project. Each module runs without dependencies or a build step.

| File | Minified | Use |
|---|---|---|
| [triangulator.js](triangulator.js) | [minified](triangulator.min.js) | Triangulate the filled region of one or more contours |
| [triangulator-indices.js](triangulator-indices.js) | [minified](triangulator-indices.min.js) | Return counterclockwise indices into an existing vertex buffer |
| [triangulator-cdt.js](triangulator-cdt.js) | [minified](triangulator-cdt.min.js) | Choose constrained Delaunay diagonals within the same region |
| [triangulator-wasm.js](triangulator-wasm.js) | — | Run the Rust triangulator using the embedded WebAssembly binary |

![Two triangles share vertex 4 where the bow tie crosses itself.](../docs/figures/bow-tie.svg)

```js
import triangulate from './triangulator.js';

const outline = [0, 0, 4, 4, 0, 4, 4, 0];
const mesh = triangulate(outline);
```

Both triangles use vertex 4, the crossing at `(2, 2)`. Read its coordinates from `mesh.vertices`.

The minified files have the same exports as the readable versions.

- Standard JS and CDT use [the same arguments](../js/README.md#api) and require `BigInt`.
- [`triangulateIndices`](../js/README.md#index-only-triangulation) returns a flat index array or `null`. The standalone version needs no `BigInt`.
- [WebAssembly](../wasm/README.md) initializes on import. It requires SIMD and permission to compile WebAssembly.

## Updating the files

Edit the [source files](../CONTRIBUTING.md), then regenerate the modules. Press `y` on GitHub to link to a specific revision.
