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

For a standalone ES module, copy [triangulator.js](https://github.com/countertype/triangulator/blob/main/standalone/triangulator.js) or [triangulator-cdt.js](https://github.com/countertype/triangulator/blob/main/standalone/triangulator-cdt.js)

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

## Constrained Delaunay triangulation

The `/cdt` entry point accepts the same arguments and returns the same mesh type as `triangulate`. Import it separately so a standard build can omit the edge-flipping code and exact predicates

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

### Standard polygon triangulation

Node 25.5.0, V8 14.1 on an Apple M2 Max. Each cell gives the median of three process medians in milliseconds for the complete group, including input conversion and collection of indices. The first three groups have 5–80 vertices. The large group has 81–512 vertices, with or without holes. Compare rows within a table. Each table includes only inputs that passed the checks for every participating method

| Method | Convex (1,000) | Other rings (1,000) | Holes (1,000) | Large (1,000) |
|---|---:|---:|---:|---:|
| triangulator JS | 0.076 | 0.590 | 1.906 | 12.047 |
| triangulator TS | 0.077 | 0.586 | 1.908 | 12.154 |
| Earcut | 0.131 | 0.841 | 5.237 | 31.385 |
| libtess-ts | 1.625 | 4.604 | 12.200 | 58.717 |
| Delaunator | 1.257 | — | — | — |

### CDT and refinement

The triangulator JS and TS rows use the new `/cdt` entry points. Rows marked `+ refine` include a separate call to Earcut’s `refine`. Delaunator alone fills the convex hull, so only the convex group gives an equivalent result. Constrainautor adds the polygon edges and the benchmark removes exterior faces

| Method | Convex (962) | Other rings (956) | Holes (826) | Large (409) |
|---|---:|---:|---:|---:|
| triangulator JS CDT | 0.243 | 1.396 | 3.950 | 8.578 |
| triangulator TS CDT | 0.270 | 1.378 | 3.812 | 8.515 |
| Earcut + refine | 0.381 | 1.618 | 6.622 | 15.850 |
| Delaunator + Constrainautor | 1.568 | 5.425 | 12.777 | 28.444 |
| poly2tri | 1.601 | 5.314 | 13.218 | 29.348 |
| cdt2d | 7.819 | 37.483 | 113.078 | 297.769 |
| Delaunator | 1.117 | — | — | — |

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
| triangulator, current source | 27,538 | 11,631 |
| triangulator/cdt, current source | 30,052 | 12,500 |
| earcut 3.2.5 | 7,398 | 3,149 |
| libtess-ts 0.1.0 | 22,870 | 8,941 |

## Development

Run these commands from the monorepo root. Importing the JavaScript package requires no build

```sh
npm ci
npm test -w js                       # check both standalone modules and fill rules
npm run build -w js                  # build standalone modules and type declarations
npm run bench                        # one JavaScript sample run
node benchmarks/bench-small.mjs      # single rings by vertex count
npm run bench:crossing               # self-intersections against libtess-ts
npm run bench:batch -- 8             # serial calls and eight workers
```

The build refreshes the standalone modules in `standalone/` and writes local copies to `js/dist/`. The npm package uses the ES modules in `src/` directly

The sample and crossing benchmarks print the installed libtess-ts version. Use `npm run bench -- 5`
or `npm run bench:crossing -- 5` to change the number of timed passes

## License

MIT. See [LICENSE](LICENSE)
