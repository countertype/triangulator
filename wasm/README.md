# Triangulator for WebAssembly

Build the [Rust implementation](../rust/) as a standalone ES module or a raw WebAssembly binary for browsers and Node.js. Both profiles use SIMD and have no host imports

## Build

From the repository root with a recent stable Rust toolchain and Node.js 22 or newer

```sh
rustup target add wasm32-unknown-unknown
npm run build:wasm
npm run test:wasm
```

The generated files in `wasm/dist/` stay local. The regular JS and TS packages build independently

## Standalone module

```js
import triangulate from './wasm/dist/triangulator.js';

const {vertices, triangles} = triangulate([0, 0, 4, 4, 0, 4, 4, 0]);
// The triangles share vertex 4 at (2, 2)
```

The module embeds the binary and initializes it on import. Use `triangulator.compact.js` for the smaller build

## Separate binary

```js
import {createTriangulator} from './wasm/index.js';

const response = await fetch('./wasm/dist/triangulator.wasm');
const triangulate = createTriangulator(await response.arrayBuffer());
```

In Node.js, pass the bytes from `readFileSync` instead. The factory also accepts a compiled `WebAssembly.Module`. Each call to the factory creates an independent instance and workspace

## API

`triangulate(data, holeIndices, dim = 2, rule = 'nonzero')` is synchronous. Coordinates are flat with x and y first. Each hole index starts another contour. Choose `'nonzero'` or `'evenodd'` for overlapping and self-intersecting contours

The result is `{triangles, vertices}` or `null` on failure. Each triple of indices addresses the returned vertices. The index array is an independent JavaScript array. The original coordinates are returned by reference unless crossings add points, in which case a new `Float64Array` includes the input and the new points. Extra fields on added points are zero

Reuse one instance for successive polygons. Each call copies input coordinates into reusable WASM memory and copies out triangle indices before the next call can overwrite them. Rust and JavaScript can choose different valid diagonals

## Size

Bytes with rustc 1.92.0 and default gzip compression. The standalone modules include the loader and an embedded binary

| File | Raw | Gzip |
|---|---:|---:|
| `triangulator.wasm` | 105,969 | 39,344 |
| `triangulator.compact.wasm` | 81,579 | 30,876 |
| `triangulator.js` | 144,107 | 54,387 |
| `triangulator.compact.js` | 111,587 | 43,272 |

## Speed

Run `npm ci` and `npm run bench:wasm` from the repository root. The benchmark compares one call per polygon, including input copies and returning owned triangle lists. It checks indices and filled area before timing. It excludes module initialization, strip output and batching

Median milliseconds over 15 passes after four warmups on Node 25.5.0 (V8 14.1). The first four groups use the [JavaScript benchmark sample](../js/README.md#speed). The last row measures the entire fixture separately, including triangles and quadrilaterals. Both Triangulator builds use even-odd fill for these map polygons

| Group | Count | Earcut JS 3.2.5 | Triangulator JS | Earstrip WASM 0.5.0 | Triangulator compact | Triangulator WASM |
|---|---:|---:|---:|---:|---:|---:|
| Strictly convex, 5–80 vertices | 1,000 | 0.126 | **0.065** | 0.115 | 0.137 | 0.095 |
| Other single rings, 5–80 vertices | 1,000 | 0.834 | 0.639 | 0.493 | 0.754 | **0.475** |
| With holes, 5–80 vertices | 1,000 | 5.225 | 1.980 | 2.828 | 2.331 | **1.392** |
| All polygons, 81–512 vertices | 1,000 | 31.929 | 12.534 | 15.071 | 10.780 | **7.258** |
| Full tile fixture | 119,680 | 443.473 | 124.319 | 189.897 | 115.587 | **79.779** |
