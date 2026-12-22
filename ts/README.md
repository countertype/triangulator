# triangulator-ts

A standalone TypeScript implementation of polygon triangulation, with no runtime dependencies.
Contours can touch, overlap or cross themselves. The package ships ES modules and TypeScript
declarations

```sh
npm install triangulator-ts
```

```ts
import triangulate, {type FillRule} from 'triangulator-ts';

const points = new Float64Array([
    0, 0, 10, 0, 10, 10, 0, 10, // outline
    2, 2, 2, 8, 8, 8, 8, 2      // hole, opposite winding
]);
const rule: FillRule = 'nonzero';
const mesh = triangulate(points, [4], 2, rule);

if (mesh) {
    const {triangles, vertices} = mesh;
    // Each triple contains vertex indices. Read the first triangle's x coordinates
    const xs = triangles.slice(0, 3).map(i => vertices[2 * i]);
}
```

## API

```ts
triangulate(data, holeIndices?, dim = 2, rule = 'nonzero')
```

- `data` is a flat numeric array, readonly array or typed array. Each vertex starts with x and y
- `holeIndices` gives the vertex index where each subsequent contour starts. Omit it or pass
  `null` for one contour. The last vertex of each contour connects back to its first
- `dim` is the number of coordinates per vertex, at least 2. Only x and y determine the geometry
- `rule` accepts `'nonzero'` (default) or `'evenodd'`

The default and named `triangulate` exports are the same function. The result type is
`Triangulation<T> | null`, where `T` is the input coordinate container. Check for `null` before
reading the result. The package also exports the types `NumericArray` and `FillRule`

Always index the returned `vertices` using `triangles`. If no new points are needed,
`vertices` is the original input. Otherwise it is a `Float64Array` with the input followed by
new intersection points. Extra coordinates of new points are zero

```ts
const bow = triangulate([0, 0, 4, 4, 0, 4, 4, 0]);
// Both triangles use vertex 4, the intersection at (2, 2)
```

Scratch storage is reused across calls. Calls must finish before the next starts

The ES modules require a runtime with `BigInt` support. When rounding makes a crossing ambiguous, the sweep can retry with exact event ordering. This costs extra time and memory. Output coordinates are still binary64. If distinct events round to the same position or the retry cannot preserve triangle orientation, the call returns `null`.

## Index-only triangulation

Use `triangulateIndices` when the triangle indices must refer to an existing vertex buffer.

```ts
import { triangulateIndices } from 'triangulator-ts';

const indices = triangulateIndices([0, 0, 0, 4, 4, 4, 4, 0]);
if (indices) console.log(indices.length); // 6
```

`triangulateIndices(data, holeIndices?, dim = 2)` accepts a simple outline and disjoint holes inside it. Either winding works. Omit repeated closing points. The result is a flat array of counterclockwise index triples. Only x and y are used, and the indices count vertices regardless of stride.

Contours close automatically. The function tries a fan and the planar sweep with even-odd fill. It returns `null` if those paths decline, including when a crossing would require another vertex. It assumes valid polygon boundaries and does not check hole containment. It does not support single-point holes as Steiner points. Use `triangulate` when you need winding rules or added intersections.

## Constrained Delaunay triangulation

The `/cdt` entry point accepts the same arguments and returns the same mesh type as `triangulate`. Import it separately so a standard build can omit the edge-flipping code and in-circle predicates

```ts
import cdt from 'triangulator-ts/cdt';

const mesh = cdt([0, 0, 8, 0, 8, 8, 0, 8, 2, 2, 6, 2, 6, 6, 2, 6], [4], 2, 'evenodd');
if (mesh) console.log(mesh.triangles.length / 3); // 8
```

The fill rule determines which edges are constrained. A contour wholly inside a solid region can disappear under nonzero fill. The sweep adds points at crossings as needed. Interior edge flips preserve the resulting boundary. Close numerical decisions use a correction for rounding error and, if necessary, exact arithmetic with `BigInt` on the stored coordinates. Intersections are still rounded to binary64

## Batches in Node.js

For large sets of independent polygons, reuse a worker pool from the optional `triangulator-ts/batch` entry point. Keep all contours of a polygon in one job

```ts
import {BatchTriangulator} from 'triangulator-ts/batch';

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

[Algorithm](https://github.com/countertype/triangulator#the-algorithm) · [Sources](https://github.com/countertype/triangulator#sources)

## Speed

On an Apple M2 Max with Node 22.22.1, triangulator-ts 0.0.9 triangulated 119,680 integer map polygons in 113.68 ms. This is the median of 17 passes after four warmups, using nonzero fill and a fresh output for each polygon.

See the [sweep benchmarks](https://github.com/countertype/triangulator/blob/main/benchmarks/README.md#sweep-order) for the commands and fractional inputs. The [library comparisons](https://github.com/countertype/triangulator/blob/main/benchmarks/peers/README.md) report earlier releases on matched samples, including CDT.

## Development

From the monorepo root, run

```sh
npm ci
npm test -w ts
npm pack -w ts --dry-run
node benchmarks/bench-paths.mjs --ts
```

`npm run build -w ts` compiles the strict TypeScript sources in `src/` to `dist/` with declarations
and source maps. Tests exercise the package exports, type inference, fill rules, crossings,
shared vertices and the switch between fixed and growable storage. Seeded random cases are
checked against an independent area calculation. Run `npm test` at the root to also compare meshes with JavaScript on the shared fixtures

## License

MIT. See [LICENSE](LICENSE)
