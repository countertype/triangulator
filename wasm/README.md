# triangulator-wasm

Polygon triangulation for browsers and Node.js, compiled from [triangulator’s Rust implementation](https://github.com/countertype/triangulator/tree/main/rust). Supports holes, shared vertices, overlaps and self-intersections. Both builds use WebAssembly SIMD and have zero runtime dependencies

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

Sizes for version 0.0.2 are in bytes with rustc 1.92.0 and default gzip compression. The standalone modules include the loader and an embedded binary

| File | Raw | Gzip |
|---|---:|---:|
| `triangulator.wasm` | 107,708 | 40,343 |
| `triangulator.compact.wasm` | 84,492 | 31,876 |
| `triangulator.js` | 146,427 | 56,052 |
| `triangulator.compact.js` | 115,471 | 44,595 |

## Speed

The benchmark measures one call per polygon, including input copies and an independent array of triangle indices. It checks indices and area before timing. Both triangulator builds use even-odd fill

Times are median milliseconds per group on Node 25.5.0 (V8 14.1) on an Apple M2 Max. The benchmark rotates call order over four warmups and 15 measured passes. Each pass repeats the four samples 64, 16, 4 and 1 times respectively and divides elapsed time by the repeat count. The full fixture runs separately and includes triangles and quadrilaterals

| Group | Count | triangulator WASM | Compact WASM | Earstrip WASM 0.5.0 |
|---|---:|---:|---:|---:|
| Convex, 5–80 vertices | 1,000 | 0.093 | 0.137 | 0.115 |
| Other single rings, 5–80 vertices | 1,000 | 0.442 | 0.722 | 0.494 |
| With holes, 5–80 vertices | 1,000 | 1.429 | 2.351 | 2.837 |
| Large, 81–512 vertices | 1,000 | 6.845 | 10.472 | 14.637 |
| Full fixture | 119,680 | 78.144 | 113.663 | 190.259 |

### Constrained Delaunay triangulation

The triangulator WASM CDT rows use experimental builds of the Rust implementation. The published WASM entry points do not expose CDT

These times are median milliseconds per group across three processes with nine timed passes each. Each group includes only polygons that passed all four methods’ checks. The [comparison notes](https://github.com/countertype/triangulator/blob/main/benchmarks/peers/README.md#webassembly) describe the checks and adapters

| Method | Convex (1,000) | Other rings (998) | Holes (995) | Large (958) |
|---|---:|---:|---:|---:|
| triangulator WASM CDT | 0.561 | 1.642 | 5.239 | 21.806 |
| triangulator WASM compact CDT | 0.681 | 2.332 | 7.345 | 30.472 |
| Trueform WASM | 38.094 | 57.604 | 98.358 | 270.271 |
| Triangle WASM | 4.739 | 12.522 | 31.982 | 126.660 |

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
