# triangulator-wasm

Polygon triangulation for browsers and Node.js, compiled from [Triangulator’s Rust implementation](https://github.com/countertype/triangulator/tree/main/rust). Supports holes, shared vertices, overlaps and self-intersections. Both builds use WebAssembly SIMD and have zero runtime dependencies

```sh
npm install triangulator-wasm
```

```js
import triangulate from 'triangulator-wasm';

const mesh = triangulate([0, 0, 4, 4, 0, 4, 4, 0]);
if (mesh) {
    console.log(mesh.triangles); // two triangles sharing vertex 4
    console.log(mesh.vertices.slice(8)); // Float64Array [2, 2]
}
```

## Choose a build

The default entry point favors speed. For a smaller download, change just the import

```js
import triangulate from 'triangulator-wasm/compact';
```

Each entry point embeds one binary and initializes it synchronously on import. No fetch, worker or Rust installation is needed. The runtime must allow WebAssembly compilation and support SIMD. In a browser with a Content Security Policy, check that the policy allows WebAssembly compilation

## API

```js
triangulate(data, holeIndices, dim = 2, rule = 'nonzero')
```

| Argument | Meaning |
|---|---|
| `data` | Flat numeric array or typed array with x and y first |
| `holeIndices` | Starting vertex index of each additional contour. Omit it or pass `null` for a single contour |
| `dim` | Number of coordinates per vertex, at least 2 |
| `rule` | `'nonzero'` fills where winding is nonzero. `'evenodd'` fills where winding is odd |

Each contour closes automatically. For a hole under nonzero fill, wind its contour in the opposite direction from the outer contour

```js
const outer = [0, 0, 10, 0, 10, 10, 0, 10];
const inner = [2, 2, 8, 2, 8, 8, 2, 8];
// Both contours wind the same way. Even-odd leaves a hole
const mesh = triangulate([...outer, ...inner], [4], 2, 'evenodd');
```

Returns `{triangles, vertices}` or `null` on failure. Each consecutive triple in `triangles` indexes `vertices`

- `triangles` is a plain JavaScript array owned by the caller
- `vertices` is the original input by reference unless intersections add points. In that case a new `Float64Array` contains the input followed by the new points, with zeroes in extra coordinate fields

Calls reuse WASM memory. Later calls leave earlier results intact. The JavaScript and Rust implementations can choose different valid diagonals

TypeScript declarations are included. Both builds export the default function, the named `triangulate` function and the types `FillRule`, `NumericArray`, `Triangulation` and `Triangulator`

## Load a binary separately

Import `triangulator-wasm/loader` to avoid loading either embedded binary. The package exports `triangulator-wasm/triangulator.wasm` and `triangulator-wasm/triangulator.compact.wasm` as assets. The loader accepts bytes or a compiled `WebAssembly.Module`. Create a separate instance for each independent workspace

In Node.js, resolve the asset from the installed package

```js
import {readFileSync} from 'node:fs';
import {createTriangulator} from 'triangulator-wasm/loader';

const url = new URL(import.meta.resolve('triangulator-wasm/triangulator.wasm'));
const triangulate = createTriangulator(readFileSync(url));
```

In a browser, serve the selected binary at your own URL with the `application/wasm` MIME type

```js
import {createTriangulator} from 'triangulator-wasm/loader';

const module = await WebAssembly.compileStreaming(fetch('/assets/triangulator.wasm'));
const triangulate = createTriangulator(module);
```

## Size

Sizes and timings below use the unreleased build from this repository. Sizes are in bytes with rustc 1.92.0 and default gzip compression. The standalone modules include the loader and an embedded binary

| File | Raw | Gzip |
|---|---:|---:|
| `triangulator.wasm` | 107,666 | 40,247 |
| `triangulator.compact.wasm` | 84,647 | 31,917 |
| `triangulator.js` | 146,371 | 55,553 |
| `triangulator.compact.js` | 115,679 | 44,652 |

## Speed

The benchmark compares one call per polygon, including input copies and returning owned triangle lists. It checks indices and filled area before timing. It excludes module initialization, strip output and batching

Median milliseconds over 15 passes after four warmups on Node 25.5.0 (V8 14.1). The first four groups use the [JavaScript benchmark sample](https://github.com/countertype/triangulator/tree/main/js#speed). The last row measures the entire fixture separately, including triangles and quadrilaterals. All Triangulator variants use even-odd fill. The TS column measures the compiled ES module. Both WASM columns for Triangulator include copying coordinates into the module and returning an independent index array

| Group | Count | Earcut JS 3.2.5 | Triangulator JS 0.0.5 | Triangulator TS 0.0.5 | Earstrip WASM 0.5.0 | Compact WASM (unreleased) | Triangulator WASM (unreleased) |
|---|--:|--:|--:|--:|--:|--:|--:|
| Strictly convex, 5–80 vertices | 1,000 | 0.128 | **0.068** | **0.068** | 0.116 | 0.135 | 0.094 |
| Other single rings, 5–80 vertices | 1,000 | 0.826 | 0.579 | 0.579 | 0.488 | 0.705 | **0.425** |
| With holes, 5–80 vertices | 1,000 | 5.235 | 1.963 | 1.950 | 2.842 | 2.294 | **1.417** |
| All polygons, 81–512 vertices | 1,000 | 30.781 | 12.100 | 12.206 | 14.546 | 10.545 | **6.824** |
| Full tile fixture | 119,680 | 441.019 | 121.279 | 120.657 | 191.122 | 113.639 | **77.756** |

## Development

From the [repository root](https://github.com/countertype/triangulator), use a recent stable Rust toolchain and Node.js 22 or newer

```sh
rustup target add wasm32-unknown-unknown
npm ci
npm run build:wasm
npm run test:wasm
npm run bench:wasm
npm pack -w wasm
```

The build writes the two ES modules and two binaries to `wasm/dist/`. Tests compare both profiles and install the packed tarball into a temporary project to check imports and TypeScript declarations

## License

MIT. See [LICENSE](https://github.com/countertype/triangulator/blob/main/LICENSE)
