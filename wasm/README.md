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

Sizes in bytes for the current source build with rustc 1.92.0 and default gzip compression. Each standalone ES module includes the loader and its binary, so only one file is needed

| File | Raw | Gzip |
|---|---:|---:|
| `triangulator.wasm` | 106,533 | 40,444 |
| `triangulator.compact.wasm` | 86,987 | 33,542 |
| `triangulator.js` | 146,705 | 56,388 |
| `triangulator.compact.js` | 120,645 | 46,921 |

## Speed

### Sustained throughput

The benchmark measures one call per polygon, including input copies and an independent array of triangle indices. It checks indices and area before timing. Both triangulator builds use even-odd fill

Times are median milliseconds per group on Node 25.5.0 (V8 14.1) on an Apple M2 Max. The benchmark rotates call order over four warmups and 15 measured passes. Each pass repeats the four samples 64, 16, 4 and 1 times respectively and divides elapsed time by the repeat count. The full fixture runs separately and includes triangles and quadrilaterals

| Group | Count | triangulator WASM | Compact WASM | Earstrip WASM 0.5.0 |
|---|---:|---:|---:|---:|
| Convex, 5–80 vertices | 1,000 | 0.071 | 0.118 | 0.116 |
| Other single rings, 5–80 vertices | 1,000 | 0.413 | 0.657 | 0.494 |
| With holes, 5–80 vertices | 1,000 | 1.309 | 2.085 | 2.782 |
| Large, 81–512 vertices | 1,000 | 6.992 | 9.895 | 14.855 |
| Full fixture | 119,680 | 75.169 | 105.377 | 191.029 |

### Startup

The [startup benchmark](https://github.com/countertype/triangulator/blob/main/benchmarks/README.md#webassembly-startup) loads one build per fresh Node process. Times are milliseconds, reported as the median of three runs of 15 processes per build. The first 1,000 convex polygons include the first call. Total time starts at import and ends after the last polygon

| Build | Import | First call | First 1,000 after import | Total |
|---|---:|---:|---:|---:|
| triangulator WASM | 1.499 | 0.204 | 1.375 | 2.912 |
| Compact WASM | 1.831 | 0.188 | 1.006 | 2.842 |
| Earstrip WASM 0.5.0 | 2.784 | 0.544 | 1.516 | 4.334 |

The loader reserves space for 32 vertices and 30 triangles during initialization. For a convex ring of 5–32 packed xy pairs, the fan test lets V8 defer compiling both sweeps. For 5–8 vertices, the loader can return the verified index pattern directly. Each result owns its array

### Constrained Delaunay triangulation

The triangulator WASM CDT rows use experimental builds of the Rust implementation. The published WASM entry points do not expose CDT

These times are median milliseconds per group across three processes with nine timed passes each. Each group includes only polygons that passed all four methods’ checks. The [comparison notes](https://github.com/countertype/triangulator/blob/main/benchmarks/peers/README.md#webassembly) describe the checks and adapters

| Method | Convex (1,000) | Other rings (998) | Holes (995) | Large (958) |
|---|---:|---:|---:|---:|
| triangulator WASM CDT | 0.765 | 1.737 | 5.561 | 23.882 |
| triangulator WASM compact CDT | 1.042 | 2.358 | 7.773 | 33.512 |
| Trueform WASM | 49.328 | 63.624 | 108.341 | 295.161 |
| Triangle WASM | 6.337 | 14.295 | 34.935 | 138.732 |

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

The build writes the two ES modules and two binaries to `wasm/dist/`. Tests compare both profiles and install the packed tarball into a temporary project to check imports and TypeScript declarations

## License

MIT. See [LICENSE](https://github.com/countertype/triangulator/blob/main/LICENSE)
