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

### Sustained throughput

The benchmark uses triangulator-wasm 0.0.7 and measures one call per polygon, including input copies and an independent array of triangle indices. It checks indices and area before timing. Calls to `triangulator` use even-odd fill

Times are median milliseconds per group on Node 22.22.1 (V8 12.4) on an Apple M2 Max. The benchmark rotates call order over four warmups and 15 measured passes. Each pass repeats the four samples 64, 16, 4 and 1 times respectively and divides elapsed time by the repeat count. The full fixture runs separately and includes triangles and quadrilaterals

| Group | Count | triangulator WASM | Earstrip WASM 0.5.0 |
|---|---:|---:|---:|
| Convex, 5–80 vertices | 1,000 | 0.075 | 0.120 |
| Other single rings, 5–80 vertices | 1,000 | 0.456 | 0.502 |
| With holes, 5–80 vertices | 1,000 | 1.419 | 2.772 |
| Large, 81–512 vertices | 1,000 | 7.342 | 15.006 |
| Full fixture | 119,680 | 82.964 | 190.500 |

### Startup

The [startup benchmark](https://github.com/countertype/triangulator/blob/main/benchmarks/README.md#webassembly-startup) loads one build per fresh Node process. Times are milliseconds, reported as the median of three runs of 15 processes per build. The first 1,000 convex polygons include the first call. Total time starts at import and ends after the last polygon

| Build | Import | First call | First 1,000 after import | Total |
|---|---:|---:|---:|---:|
| triangulator WASM | 1.947 | 0.150 | 0.969 | 2.888 |
| Earstrip WASM 0.5.0 | 2.982 | 0.496 | 1.512 | 4.429 |

The loader reserves space for 32 vertices and 30 triangles during initialization. For a convex ring of 5–32 packed xy pairs, the fan test lets V8 defer compiling both sweeps. For 5–8 vertices, the loader can return the verified index pattern directly. Each result owns its array

### Constrained Delaunay triangulation

The triangulator WASM CDT row uses the experimental build at `f539506`. The published WASM entry points do not expose CDT

These times are median milliseconds per group across three processes with nine timed passes each. Each group includes only polygons that passed all three methods’ checks. The [comparison notes](https://github.com/countertype/triangulator/blob/main/benchmarks/peers/README.md#webassembly) describe the checks and adapters

| Method | Convex (1,000) | Other rings (998) | Holes (995) | Large (958) |
|---|---:|---:|---:|---:|
| triangulator WASM CDT | 0.340 | 1.074 | 3.747 | 14.175 |
| Trueform WASM | 28.352 | 43.623 | 74.580 | 210.978 |
| Triangle WASM | 2.987 | 7.691 | 19.594 | 81.087 |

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
