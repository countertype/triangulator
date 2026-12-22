# triangulator-ts

Triangulate polygons with holes, touching contours, overlaps and self-intersections in TypeScript. No runtime dependencies.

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

The package ships ES modules and declarations. Both the default and named `triangulate` exports accept readonly arrays and typed arrays.

## API

`triangulate(data, holeIndices?, dim = 2, rule = 'nonzero')`

| Argument | Meaning |
|---|---|
| `data` | Flat array or typed array of complete vertices, finite x and y first |
| `holeIndices` | First vertex of each additional contour. Omit or pass `null` for one contour |
| `dim` | Coordinates per vertex, at least 2 |
| `rule` | `'nonzero'` or `'evenodd'` |

Returns `Triangulation<T> | null`, where `T` is the input array type. The package also exports `FillRule` and `NumericArray`.

Each triple in `triangles` indexes `vertices`. The function returns the original coordinate array unless it adds intersections. In that case, `vertices` is a new `Float64Array` with the intersections appended and extra fields set to zero.

```ts
const bow = triangulate([0, 0, 4, 4, 0, 4, 4, 0]);
// Both triangles use vertex 4, the intersection at (2, 2)
```

Calls share scratch space. Finish one before starting another. The runtime needs `BigInt` for [exact replay](https://github.com/countertype/triangulator/blob/main/docs/README.md#rounding-and-pending-crossings). Intersections still round to binary64. The call can return `null` if points coincide after rounding or a triangle inverts.

## Fill rules

![The outline starts at vertex 0 and the hole at vertex 4. Eight triangles fill the frame.](https://raw.githubusercontent.com/countertype/triangulator/4231fc341a6c7ae95d2f7c41141589c7229bc441/docs/figures/hole.svg)

Contours close automatically. In the first example, `[4]` starts the hole at vertex 4. Both rules leave a hole because the squares wind in opposite directions.

- `'nonzero'` fills wherever the winding number is nonzero. Reverse the inner square and the center fills in.
- `'evenodd'` toggles the fill at each crossing. A third contour inside the hole becomes a filled island.

## Index-only triangulation

```ts
import { triangulateIndices } from 'triangulator-ts';

const indices = triangulateIndices([0, 0, 0, 4, 4, 4, 4, 0]);
if (indices) console.log(indices.length); // 6
```

`triangulateIndices(data, holeIndices?, dim = 2)` returns counterclockwise triples in a flat array indexing the original vertices. It returns `null` if the fan and planar sweep both decline, including when a crossing needs a new vertex.

Supply a simple outline with disjoint holes inside it. Either winding works. Omit repeated closing points. The function assumes valid contours, skips containment checks and doesn't support single-point holes as Steiner points.

## Constrained Delaunay triangulation

```ts
import cdt from 'triangulator-ts/cdt';

const mesh = cdt([0, 0, 8, 0, 8, 8, 0, 8, 2, 2, 6, 2, 6, 6, 2, 6], [4], 2, 'evenodd');
if (mesh) console.log(mesh.triangles.length / 3); // 8
```

`cdt` takes the same arguments and returns the same mesh type as `triangulate`. It fixes the boundary of the selected fill and [flips interior edges](https://github.com/countertype/triangulator/blob/main/docs/README.md#constrained-delaunay-triangulation). A contour inside a solid region can disappear under nonzero fill.

## Batches in Node.js

Keep all contours of a polygon in one job. Reuse the pool for independent polygons.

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

Each job takes `vertices` and optional `holes`, `dim` and `rule`. For Delaunay meshes, call `await pool.cdt(jobs)`. Workers load CDT on first use.

Results iterate in input order. `results.get(i)` returns a mesh or `null`. Its `Uint32Array` indices and `Float64Array` vertices can share storage within a batch. Later batches leave them intact. Use `.slice()` to keep just one array.

The first batch starts the workers. The default is the available parallelism capped at eight. Await each batch before starting another.

## Speed

Compiled TypeScript 0.0.10 triangulated 119,680 map polygons in 114.64 ms with nonzero fill (Node 22.22.1, Apple M2 Max).

[Illustrated guide](https://github.com/countertype/triangulator/blob/main/docs/README.md) | [Benchmarks and comparisons](https://github.com/countertype/triangulator/blob/main/benchmarks/README.md#sweep-order)

[Build and test](https://github.com/countertype/triangulator/blob/main/CONTRIBUTING.md) | [MIT license](LICENSE)
