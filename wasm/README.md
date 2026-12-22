# triangulator-wasm

Triangulate polygons with holes, shared vertices, overlaps and self-intersections in browsers and Node.js. Compiled from [Rust](https://github.com/countertype/triangulator/tree/main/rust) with no runtime dependencies

```sh
npm install triangulator-wasm
```

![Two triangles share vertex 4 where the bow tie crosses itself](https://raw.githubusercontent.com/countertype/triangulator/4231fc341a6c7ae95d2f7c41141589c7229bc441/docs/figures/bow-tie.svg)

```js
import triangulate from 'triangulator-wasm';

const mesh = triangulate([0, 0, 4, 4, 0, 4, 4, 0]);
if (mesh) {
    console.log(mesh.triangles); // two triangles sharing vertex 4
    console.log(mesh.vertices.slice(8)); // Float64Array [2, 2]
}
```

The package and [standalone module](https://github.com/countertype/triangulator/blob/main/standalone/triangulator-wasm.js) load the embedded binary synchronously on import. Both require WebAssembly SIMD and permission to compile WebAssembly. You can also [load the binary separately](#load-a-binary-separately)

## API

`triangulate(data, holeIndices?, dim = 2, rule = 'nonzero')`

| Argument | Meaning |
|---|---|
| `data` | Flat array or typed array of complete vertices, finite x and y first |
| `holeIndices` | Starting vertex index of each additional contour. Omit it or pass `null` for a single contour |
| `dim` | Number of coordinates per vertex, at least 2 |
| `rule` | `'nonzero'` fills where winding is nonzero. `'evenodd'` fills where winding is odd |

Contours close automatically. Wind holes opposite to their outlines under nonzero fill. For even-odd fill either direction works

```js
const outer = [0, 0, 10, 0, 10, 10, 0, 10];
const inner = [2, 2, 8, 2, 8, 8, 2, 8];
// Both contours wind the same way. Even-odd leaves a hole
const mesh = triangulate([...outer, ...inner], [4], 2, 'evenodd');
```

Returns `{triangles, vertices}` or `null` on failure. Each triple in `triangles` indexes the returned `vertices`. This is the original input unless a crossing adds a point. Then it's a new `Float64Array` with intersections appended and extra fields set to zero

Calls reuse WASM memory. Each result owns its index array and survives later calls. The sweep can retry ambiguous crossings with exact ordering, but the final coordinates must still fit in binary64

TypeScript declarations include the default and named `triangulate` exports and the types `FillRule`, `NumericArray`, `Triangulation` and `Triangulator`

## Constrained Delaunay triangulation

```js
import cdt from 'triangulator-wasm/cdt';

const mesh = cdt([0, 0, 6, 0, 4, 4, 0, 1]);
// The two triangles share diagonal 1–3
```

`cdt` takes the same arguments and returns the same mesh type as `triangulate`. It preserves the boundary of the fill and [flips interior edges](https://github.com/countertype/triangulator/blob/main/docs/README.md#constrained-delaunay-triangulation)

Each import loads only its own binary. Importing both creates two independent workspaces. For direct browser use, copy [triangulator-wasm-cdt.js](https://github.com/countertype/triangulator/blob/main/standalone/triangulator-wasm-cdt.js)

## Load a binary separately

`createTriangulator` accepts bytes or a compiled `WebAssembly.Module`. Use `triangulator-wasm/triangulator.wasm` for standard triangulation or `triangulator-wasm/triangulator-cdt.wasm` for CDT

In Node.js, read the installed binary

```js
import {readFileSync} from 'node:fs';
import {createTriangulator} from 'triangulator-wasm/loader';

const url = new URL(import.meta.resolve('triangulator-wasm/triangulator.wasm'));
const triangulate = createTriangulator(readFileSync(url));
```

In a browser, serve the file as `application/wasm`

```js
import {createTriangulator} from 'triangulator-wasm/loader';

const module = await WebAssembly.compileStreaming(fetch('/assets/triangulator.wasm'));
const triangulate = createTriangulator(module);
```

## Size

Bytes for 0.0.8 with rustc 1.92.0 and default gzip compression. Each JS file includes its loader and binary

| File | Raw | Gzip |
|---|---:|---:|
| `triangulator.wasm` | 161,933 | 58,668 |
| `triangulator.js` | 220,571 | 81,180 |
| `triangulator-cdt.wasm` | 146,936 | 53,023 |
| `triangulator-cdt.js` | 200,559 | 73,979 |

## Speed

WebAssembly 0.0.7 triangulated 119,680 map polygons in 81.893 ms, including input and output copies (Node 22.22.1, Apple M2 Max)

[Illustrated guide](https://github.com/countertype/triangulator/blob/main/docs/README.md) | [Benchmarks and comparisons](https://github.com/countertype/triangulator/blob/main/benchmarks/README.md#webassembly)

[Build and test](https://github.com/countertype/triangulator/blob/main/CONTRIBUTING.md#webassembly) | [MIT license](https://github.com/countertype/triangulator/blob/main/LICENSE)
