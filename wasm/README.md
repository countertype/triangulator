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

Sizes are in bytes with rustc 1.92.0 and default gzip compression. The standalone modules include the loader and an embedded binary

| File | Raw | Gzip |
|---|---:|---:|
| `triangulator.wasm` | 107,708 | 40,343 |
| `triangulator.compact.wasm` | 84,492 | 31,876 |
| `triangulator.js` | 146,427 | 56,052 |
| `triangulator.compact.js` | 115,471 | 44,595 |

## Speed

The benchmark compares one call per polygon, including input copies and returning owned triangle lists. It checks indices and filled area before timing. It excludes module initialization, strip output and batching

Median milliseconds over 15 passes after four warmups on Node 25.5.0 (V8 14.1). The first four groups use the [JavaScript benchmark sample](https://github.com/countertype/triangulator/tree/main/js#speed). The last row measures the entire fixture separately, including triangles and quadrilaterals. All triangulator variants use even-odd fill. The TS column measures the compiled ES module. Both WASM columns for triangulator include copying coordinates into the module and returning an independent index array

| Group | Count | Earcut JS 3.2.5 | triangulator JS 0.0.5 | triangulator TS 0.0.5 | Earstrip WASM 0.5.0 | Compact WASM 0.0.2 | triangulator WASM 0.0.2 |
|---|--:|--:|--:|--:|--:|--:|--:|
| Strictly convex, 5–80 vertices | 1,000 | 0.126 | 0.070 | **0.069** | 0.117 | 0.134 | 0.094 |
| Other single rings, 5–80 vertices | 1,000 | 0.820 | 0.579 | 0.578 | 0.495 | 0.719 | **0.430** |
| With holes, 5–80 vertices | 1,000 | 5.244 | 1.920 | 1.948 | 2.837 | 2.354 | **1.460** |
| All polygons, 81–512 vertices | 1,000 | 31.064 | 12.436 | 12.199 | 14.919 | 10.438 | **6.855** |
| Full tile fixture | 119,680 | 441.216 | 119.927 | 119.886 | 189.717 | 112.556 | **77.418** |

### CDT and refinement

The two triangulator WASM CDT rows use experimental builds of the Rust implementation. The published WASM entry points do not expose CDT. The Earstrip row includes Earcut’s JavaScript refinement pass

Times are median milliseconds for the number of polygons in each column. The first three groups have 5–80 vertices. The large group has 81–512 vertices, with or without holes. Compare rows within a table. Each table includes only inputs that passed the checks for every participating method

| Method | Convex (962) | Other rings (954) | Holes (823) | Large (395) |
|---|---:|---:|---:|---:|
| triangulator WASM CDT | 0.347 | 0.949 | 2.316 | 4.881 |
| triangulator WASM compact CDT | 0.418 | 1.224 | 3.303 | 6.950 |
| Earstrip + refine | 0.365 | 1.584 | 5.355 | 10.453 |
| Triangle WASM | 3.073 | 6.870 | 15.010 | 29.120 |
| Trueform WASM | 25.130 | 38.923 | 57.629 | 73.537 |

See the [full comparison](https://github.com/countertype/triangulator/blob/main/benchmarks/peers/README.md) for the adapters, exclusions, library versions and commands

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
