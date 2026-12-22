# triangulator

Triangulate closed contours in plain JavaScript with no dependencies. Contours can form holes, touch, overlap or self-intersect

```sh
npm install triangulator
```

```js
import triangulate from 'triangulator';

// The inner square starts at vertex 4 and winds in the opposite direction
const {triangles, vertices} = triangulate([0, 0, 10, 0, 10, 10, 0, 10, 2, 2, 2, 8, 8, 8, 8, 2], [4]);

// Each triple in triangles indexes vertices
```

For a standalone ES module, copy the [license](https://github.com/countertype/triangulator/blob/main/LICENSE) and either [triangulator.js](https://github.com/countertype/triangulator/blob/main/standalone/triangulator.js) or [triangulator-cdt.js](https://github.com/countertype/triangulator/blob/main/standalone/triangulator-cdt.js)

The [standalone directory](https://github.com/countertype/triangulator/tree/main/standalone) also offers `triangulator.min.js` and `triangulator-cdt.min.js`. Both are self-contained ES modules. If your application uses a bundler, keep importing from `triangulator` or `triangulator/cdt`.

## API

TypeScript declarations are included for `triangulator`, `triangulator/cdt` and `triangulator/batch`

```js
triangulate(data, holeIndices, dim = 2, rule = 'nonzero')
```

| Argument | Meaning |
|---|---|
| `data` | flat array of vertex coordinates, `dim` numbers per vertex, x and y first |
| `holeIndices` | vertex index at which each contour after the first starts. Omit it or pass `null` for one contour |
| `dim` | number of coordinates per vertex, at least 2 |
| `rule` | `'nonzero'` (default) or `'evenodd'` |

Each contour closes automatically. Supply complete vertices with finite x and y coordinates. The function returns `{triangles, vertices}` on success or `null` on failure

- `triangles` is a plain array of vertex indices, three per triangle
- `vertices` is `data` itself if no new points are needed. Otherwise it is a new `Float64Array` containing the original vertices followed by the new intersection points. Extra coordinates of new points are zero. Always index the returned `vertices`

```js
const bow = triangulate([0, 0, 4, 4, 0, 4, 4, 0]);
// Both triangles use vertex 4, the intersection at (2, 2)
```

Calls share working memory. Let each call finish before starting another

The ES modules require a runtime with `BigInt` support. When rounding makes a crossing ambiguous, the sweep can retry with exact event ordering. This costs extra time and memory. Output coordinates are still binary64. If distinct events round to the same position or the retry cannot preserve triangle orientation, the call returns `null`.

## Index-only triangulation

Use `triangulateIndices` when the triangle indices must refer to an existing vertex buffer.

```js
import { triangulateIndices } from 'triangulator';

const indices = triangulateIndices([0, 0, 0, 4, 4, 4, 4, 0]);
if (indices) console.log(indices.length); // 6
```

`triangulateIndices(data, holeIndices?, dim = 2)` accepts a simple outline and disjoint holes inside it. Either winding works. Omit repeated closing points. The result is a flat array of counterclockwise index triples. Only x and y are used, and the indices count vertices regardless of stride.

The function tries a fan and the planar sweep with even-odd fill. It returns `null` if those paths decline, including when a crossing would require another vertex. It does not support single-point holes as Steiner points. Use `triangulate` when you need winding rules or added intersections.

## Constrained Delaunay triangulation

The `/cdt` entry point accepts the same arguments and returns the same mesh type as `triangulate`. Import it separately so a standard build can omit the edge-flipping code and in-circle predicates

```js
import cdt from 'triangulator/cdt';

const mesh = cdt([0, 0, 8, 0, 8, 8, 0, 8, 2, 2, 6, 2, 6, 6, 2, 6], [4], 2, 'evenodd');
if (mesh) console.log(mesh.triangles.length / 3); // 8
```

The fill rule determines which edges are constrained. A contour wholly inside a solid region can disappear under nonzero fill. The sweep adds points at crossings as needed. Interior edge flips preserve the resulting boundary. Close numerical decisions use a correction for rounding error and, if necessary, exact arithmetic with `BigInt` on the stored coordinates. Intersections are still rounded to binary64

## Batches in Node.js

For large sets of independent polygons, reuse a worker pool from the optional `triangulator/batch` entry point. Keep all contours of a polygon in one job

```js
import {BatchTriangulator} from 'triangulator/batch';

const pool = new BatchTriangulator(4);
try {
    const results = await pool.triangulate([
        {vertices: [0, 0, 4, 4, 0, 4, 4, 0], rule: 'evenodd'},
        {vertices: [0, 0, 8, 0, 8, 8, 0, 8, 2, 2, 6, 2, 6, 6, 2, 6], holes: [4]}
    ]);
    for (const mesh of results) {
        if (mesh) console.log(mesh.triangles.length / 3);
    }
} finally {
    await pool.close();
}
```

Use `await pool.cdt(jobs)` for constrained Delaunay meshes. The same pool can alternate between methods. Workers load CDT on first use

Each job takes `vertices` and optional `holes`, `dim` and `rule` with the same defaults as the synchronous API.
`results.get(i)` returns the mesh for input `i`, or `null` if it failed. Results iterate in input order.
Each mesh has `Uint32Array` indices and `Float64Array` vertices. These views can share storage within a batch.
Later batches leave earlier results intact. Copy a view with `.slice()` to retain just that array

The default worker count is the available parallelism capped at eight. Await each batch before starting another.
The first call starts workers. Small or one-off jobs can be faster with the synchronous API

## Fill rules

- `'nonzero'` (default) fills regions where the total winding is nonzero. Opposite windings cancel
- `'evenodd'` toggles the fill each time a ray crosses a contour, regardless of direction

In the square example, the contours wind in opposite directions, so both rules leave a hole. Reverse the inner contour and only `'evenodd'` leaves a hole

[How triangulation works](https://github.com/countertype/triangulator/blob/main/js/DOCS.md) · [Sources](https://github.com/countertype/triangulator#sources)

## Speed

On an Apple M2 Max with Node 22.22.1, triangulator 0.0.10 triangulated 119,680 integer map polygons in 115.94 ms. This is the median of 17 passes after four warmups, using nonzero fill and a fresh output for each polygon.

With even-odd fill on the same fixture, the [JavaScript throughput benchmark](https://github.com/countertype/triangulator/blob/main/benchmarks/README.md#javascript-throughput-on-map-polygons) measured 109.9 ms for triangulator and 449.2 ms for Earcut 3.2.5.

See the [sweep benchmarks](https://github.com/countertype/triangulator/blob/main/benchmarks/README.md#sweep-order) for the commands and fractional inputs. The [library comparisons](https://github.com/countertype/triangulator/blob/main/benchmarks/peers/README.md) report earlier releases on matched samples, including CDT.

## Development

Run these commands from the monorepo root. Importing the JavaScript package requires no build

```sh
npm ci
npm test -w js                       # check readable and minified modules and both fill rules
npm run build -w js                  # build standalone modules and type declarations
npm run bench                        # one JavaScript sample run
node benchmarks/bench-small.mjs      # single rings by vertex count
npm run bench:crossing               # self-intersections against libtess-ts
npm run bench:batch -- 8             # serial calls and eight workers
```

The build generates `js/src/precise.js` from `ts/src/precise.ts`, refreshes the JS modules in `standalone/` and writes local copies to `js/dist/`. Rolldown runs only at build time. The npm entry points still use `src/` directly.

Use `npm run bench -- 5`
or `npm run bench:crossing -- 5` to change the number of timed passes

## License

MIT. See [LICENSE](LICENSE)
