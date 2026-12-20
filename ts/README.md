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

Run `npm run bench:wasm` from the repository root with the Rust `wasm32-unknown-unknown` target installed. The compiled TypeScript package and the JavaScript package process the same flat arrays under even-odd fill. Each column shows median milliseconds for the whole group on Node 25.5.0 (V8 14.1), with four warmups and 15 measured passes

| Group | Count | JavaScript 0.0.5 | TypeScript 0.0.5 |
|---|--:|--:|--:|
| Strictly convex, 5–80 vertices | 1,000 | 0.068 | 0.068 |
| Other single rings, 5–80 vertices | 1,000 | 0.579 | 0.579 |
| With holes, 5–80 vertices | 1,000 | 1.963 | 1.950 |
| All polygons, 81–512 vertices | 1,000 | 12.100 | 12.206 |
| Full tile fixture | 119,680 | 121.279 | 120.657 |

The first four groups exclude repeated coordinates. The last row times all map polygons in fixture order. See the [full comparison](https://github.com/countertype/triangulator/blob/main/wasm/README.md#speed) for the WebAssembly builds and other libraries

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
