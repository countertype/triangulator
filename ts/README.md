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

## Constrained Delaunay triangulation

The `/cdt` entry point accepts the same arguments and returns the same mesh type as `triangulate`. Import it separately so a standard build can omit the edge-flipping code and exact predicates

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

### Standard polygon triangulation

The comparison uses triangulator 0.0.8 and triangulator-ts 0.0.7 with Node 25.5.0 (V8 14.1) on an Apple M2 Max. Each cell gives the median of three process medians in milliseconds for the complete group, including input conversion and collection of indices. The first three groups have 5–80 vertices. The large group has 81–512 vertices, with or without holes. Compare rows within a table. Each table includes only inputs that passed the checks for every participating method

| Method | Convex (1,000) | Other rings (1,000) | Holes (1,000) | Large (1,000) |
|---|---:|---:|---:|---:|
| triangulator JS | 0.068 | 0.600 | 2.034 | 12.049 |
| triangulator TS | 0.066 | 0.612 | 1.925 | 12.095 |
| Earcut | 0.132 | 0.843 | 5.429 | 31.868 |
| libtess-ts | 1.655 | 4.699 | 12.651 | 58.735 |
| Delaunator | 1.263 | — | — | — |

### CDT and refinement

The triangulator JS and TS rows use the `/cdt` entry points. Rows marked `+ refine` include a separate call to Earcut’s `refine`. Delaunator alone fills the convex hull, so only the convex group gives an equivalent result. Constrainautor adds the polygon edges and the benchmark removes exterior faces

| Method | Convex (962) | Other rings (956) | Holes (826) | Large (409) |
|---|---:|---:|---:|---:|
| triangulator JS CDT | 0.230 | 1.553 | 4.087 | 8.467 |
| triangulator TS CDT | 0.231 | 1.439 | 4.207 | 8.306 |
| Earcut + refine | 0.365 | 1.690 | 6.698 | 16.524 |
| Delaunator + Constrainautor | 1.677 | 5.594 | 13.778 | 29.403 |
| poly2tri | 1.614 | 5.430 | 13.756 | 29.750 |
| cdt2d | 7.992 | 37.806 | 114.084 | 303.766 |
| Delaunator | 1.141 | — | — | — |

See the [full comparison](https://github.com/countertype/triangulator/blob/main/benchmarks/peers/README.md) for the adapters, exclusions, library versions and commands

## Development

From the monorepo root, run

```sh
npm ci
npm test -w ts
npm pack -w ts --dry-run
```

`npm run build -w ts` compiles the strict TypeScript sources in `src/` to `dist/` with declarations
and source maps. Tests exercise the package exports, type inference, fill rules, crossings,
shared vertices and the switch between fixed and growable storage. Seeded random cases are
checked against an independent area calculation. Run `npm test` at the root to also compare meshes with JavaScript on the shared fixtures

## License

MIT. See [LICENSE](LICENSE)
