# triangulator-wasm

Polygon triangulation for browsers and Node.js, compiled from [triangulator’s Rust implementation](https://github.com/countertype/triangulator/tree/main/rust). Supports holes, shared vertices, overlaps and self-intersections. The package has no runtime dependencies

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

You can also copy [triangulator-wasm.js](https://github.com/countertype/triangulator/blob/main/standalone/triangulator-wasm.js) directly into your project and import it from `./triangulator-wasm.js`

The module embeds the binary and initializes it synchronously on import. The runtime must support WebAssembly SIMD and allow WebAssembly compilation. To fetch or cache the binary independently, [load it separately](#load-a-binary-separately)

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

TypeScript declarations are included. The module exports the default function, the named `triangulate` function and the types `FillRule`, `NumericArray`, `Triangulation` and `Triangulator`

When rounding makes a crossing ambiguous, the sweep can retry with exact event ordering. This costs extra time and memory. Output coordinates are still binary64. If distinct events round to the same position or the retry cannot preserve triangle orientation, the call returns `null`.

## Load a binary separately

Import `triangulator-wasm/loader` to use the binary exported as `triangulator-wasm/triangulator.wasm`. The loader accepts bytes or a compiled `WebAssembly.Module`. Create a separate instance for each independent workspace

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

## Triangle quality

For inputs above 128 vertices, the planar sweep can remember a thin triangle and check its diagonal when the neighboring triangle appears. On the 1,247 map polygons in this size range, the share of triangles with an angle below 1° fell from 7.96% in 0.0.5 to 5.54% in 0.0.6. Both versions produced 614,069 triangles

## Size

Sizes in bytes for the 0.0.7 npm build with rustc 1.92.0 and default gzip compression. Compressed sizes can vary slightly between builds. The standalone ES module includes the loader and its binary, so only one file is needed

| File | Raw | Gzip |
|---|---:|---:|
| `triangulator.wasm` | 161,933 | 58,668 |
| `triangulator.js` | 220,573 | 81,185 |

## Speed

WebAssembly 0.0.7 triangulated 119,680 map polygons in 82.964 ms, including input and output copies (Node 22.22.1, Apple M2 Max).

[Benchmarks and comparisons](https://github.com/countertype/triangulator/blob/main/benchmarks/README.md#webassembly)

## Development

From the [repository root](https://github.com/countertype/triangulator), use a recent stable Rust toolchain and Node.js 22 or newer

```sh
rustup target add wasm32-unknown-unknown
npm ci
npm run build:wasm
npm run test:wasm
npm run bench:wasm
npm run bench:wasm:startup
npm pack -w wasm
```

The build writes `triangulator.js` and `triangulator.wasm` to `wasm/dist/` and refreshes `standalone/triangulator-wasm.js`. Tests compare the standalone file, the npm module and the separately loaded binary and install the packed tarball into a temporary project to check imports and TypeScript declarations

## License

MIT. See [LICENSE](https://github.com/countertype/triangulator/blob/main/LICENSE)
