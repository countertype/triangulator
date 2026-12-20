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

### JavaScript libraries on a common sample

The benchmark samples 4,000 polygons from a fixture of 119,680 map tile polygons. Each library starts with the same flat coordinates and hole indices. Timings include converting the input to the library’s format and collecting flat triangle indices

Times are milliseconds per 1,000 polygons. Lower is better. We ran `npm run bench` in three fresh Node 25.5.0 processes (V8 14.1). Each process recorded the best of 15 passes after two warmups. Each cell shows the median of those three results

| Polygon group | Count | earcut | libtess-ts | poly2tri | cdt2d | Delaunator | triangulator 0.0.5 |
|---|--:|--:|--:|--:|--:|--:|--:|
| Strictly convex contours, 5–80 vertices | 1,000 | 0.14 | 1.58 | 1.76 | 9.28 | 1.27 | **0.08** |
| Other single contours, 5–80 vertices | 1,000 | 0.82 | 4.14 | 5.77 | 43.48 | — | **0.71** |
| Polygons with holes, 5–80 vertices | 1,000 | 5.15 | 11.47 | 16.81 | 151.38 | — | **2.06** |
| All polygons, 81–512 vertices | 1,000 | 30.12 | 55.44 | 83.75 | 933.83 | — | **11.40** |

The [small single rings benchmark](https://github.com/countertype/triangulator/blob/main/benchmarks/README.md#small-single-rings) breaks down the timings by vertex count

After excluding polygons with repeated coordinates, the benchmark selects 1,000 evenly spaced entries per group in fixture order. Before timing, it checks that all indices are in bounds and the total triangle area matches the polygon area minus its holes

- [poly2tri](https://github.com/r3mi/poly2tri.js) 1.5.0 and [cdt2d](https://github.com/mikolalysenko/cdt2d) 1.0.0
  perform constrained Delaunay triangulation. The benchmark supplies each contour directly or as boundary edges and requests interior triangles. It measures time without scoring triangle quality
- [Delaunator](https://github.com/mapbox/delaunator) 5.0.1 triangulates a point set up to its convex hull. Only the strictly convex group guarantees the same filled region without boundary constraints. A dash means the library was excluded from that group
- [earcut](https://github.com/mapbox/earcut) 3.2.5 uses ear clipping. [libtess-ts](https://github.com/countertype/libtess-ts) 0.1.0 uses a sweep and also handles self-intersections

### Input that crosses itself

This separate benchmark uses 20,000 random polygons, most of which cross themselves. Times are milliseconds per group, best of 15 passes on Node 25.5.0. Every pass includes all inputs, including calls that throw

| Vertices | Fill rule | Count | libtess-ts 0.1.0 | triangulator 0.0.5 |
|---|---|--:|--:|--:|
| Up to 12 | even-odd | 18,347 | 87.0 | **42.3** |
| Up to 12 | nonzero | 18,347 | 88.9 | **42.5** |
| 13 or more | even-odd | 1,653 | 750.1 | **265.6** |
| 13 or more | nonzero | 1,653 | 818.9 | **256.2** |

Triangulator passed all area checks under both fill rules. For polygons with 13 or more vertices, libtess-ts threw 46 exceptions and failed two area checks per fill rule

### Size

Sizes in bytes for browser ES modules bundled and minified with esbuild 0.27.2, then compressed with Node’s default gzip settings. The bundles export the default function for Triangulator and Earcut, and `GluTesselator` and `GLU_TESS` for libtess-ts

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
