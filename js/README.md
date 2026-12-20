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

## API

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

### Standard polygon triangulation

Node 25.5.0, V8 14.1 on an Apple M2 Max. Timings include input conversion and collection of indices. Times are median milliseconds for the number of polygons in each column. The first three groups have 5–80 vertices. The large group has 81–512 vertices, with or without holes. Compare rows within a table. Each table includes only inputs that passed the checks for every participating method

| Method | Convex (1,000) | Other rings (1,000) | Holes (1,000) | Large (1,000) |
|---|---:|---:|---:|---:|
| triangulator JS | 0.151 | 0.795 | 2.028 | 12.498 |
| triangulator TS | 0.136 | 0.737 | 2.016 | 12.130 |
| Earcut | 0.182 | 0.856 | 5.220 | 31.291 |
| libtess-ts | 1.774 | 4.515 | 12.086 | 57.732 |
| Delaunator | 1.455 | — | — | — |

### CDT and refinement

The triangulator JS and TS packages do not export CDT. The `+ refine` rows include a separate call to Earcut’s `refine`. Delaunator alone fills the convex hull, so only the convex group gives an equivalent result. Constrainautor adds the polygon edges and the benchmark removes exterior faces

| Method | Convex (962) | Other rings (954) | Holes (823) | Large (395) |
|---|---:|---:|---:|---:|
| triangulator JS + refine | 0.342 | 1.779 | 4.715 | 9.595 |
| triangulator TS + refine | 0.317 | 1.886 | 4.353 | 9.522 |
| Earcut + refine | 0.382 | 1.794 | 6.770 | 15.956 |
| Delaunator + Constrainautor | 1.670 | 5.698 | 13.391 | 27.861 |
| poly2tri | 1.841 | 5.387 | 13.810 | 28.060 |
| cdt2d | 8.690 | 37.624 | 111.528 | 288.737 |
| Delaunator | 1.194 | — | — | — |

See the [full comparison](https://github.com/countertype/triangulator/blob/main/benchmarks/peers/README.md) for the adapters, exclusions, library versions and commands

The [small ring comparison](https://github.com/countertype/triangulator/blob/main/benchmarks/README.md#small-single-rings) breaks down timings by vertex count

### Input that crosses itself

This separate benchmark uses 20,000 random polygons, most of which cross themselves. Times are milliseconds per group, best of 15 passes on Node 25.5.0. Every pass includes all inputs, including calls that throw

| Vertices | Fill rule | Count | libtess-ts 0.1.0 | triangulator 0.0.5 |
|---|---|--:|--:|--:|
| Up to 12 | even-odd | 18,347 | 87.0 | **42.3** |
| Up to 12 | nonzero | 18,347 | 88.9 | **42.5** |
| 13 or more | even-odd | 1,653 | 750.1 | **265.6** |
| 13 or more | nonzero | 1,653 | 818.9 | **256.2** |

Both fill rules passed every area check in triangulator. For polygons with 13 or more vertices, libtess-ts threw 46 exceptions and failed two area checks per fill rule

### Size

Sizes in bytes for browser ES modules bundled and minified with esbuild 0.27.2, then compressed with Node’s default gzip settings. The bundles export the default function for triangulator and Earcut, and `GluTesselator` and `GLU_TESS` for libtess-ts

| | minified | gzipped |
|---|--:|--:|
| triangulator 0.0.5 | 26,879 | 11,370 |
| earcut 3.2.5 | 7,398 | 3,149 |
| libtess-ts 0.1.0 | 22,870 | 8,941 |

## Development

Run these commands from the monorepo root. Importing the JavaScript package requires no build

```sh
npm ci
npm test -w js                       # rebuild the standalone module and check both fill rules
npm run build -w js                  # generate js/dist/triangulator.js locally
npm run bench                        # one JavaScript sample run
node benchmarks/bench-small.mjs      # single rings by vertex count
npm run bench:crossing               # self-intersections against libtess-ts
npm run bench:batch -- 8             # serial calls and eight workers
```

The sample and crossing benchmarks print the installed libtess-ts version. Use `npm run bench -- 5`
or `npm run bench:crossing -- 5` to change the number of timed passes

## License

MIT. See [LICENSE](LICENSE)
