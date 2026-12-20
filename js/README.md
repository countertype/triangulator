# triangulator

Triangulate closed contours in plain JavaScript with no dependencies. Contours can form holes, touch, overlap or self-intersect

```sh
npm install triangulator
```

```js
import triangulate from 'triangulator';

// a square with a square hole: flat x, y coordinates, and the vertex index where the hole starts
const {triangles, vertices} = triangulate([0, 0, 10, 0, 10, 10, 0, 10, 2, 2, 2, 8, 8, 8, 8, 2], [4]);

// triangles: [i, j, k, i, j, k, ...], three indices into `vertices` per triangle
```

## API

```js
triangulate(data, holeIndices, dim = 2, rule = 'nonzero')
```

| argument | |
|---|---|
| `data` | flat array of vertex coordinates, `dim` numbers per vertex, x and y first |
| `holeIndices` | vertex index at which each contour after the first starts; `null` or omitted for one contour |
| `dim` | numbers per vertex in `data` |
| `rule` | `'nonzero'` (default) or `'evenodd'` |

Returns `{triangles, vertices}`, or `null` for fewer than three vertices or a coordinate that is not a finite number

- `triangles` is a plain array of vertex indices, three per triangle
- `vertices` is `data` itself if no new points are needed. Otherwise it is a new `Float64Array` containing the original vertices followed by the new intersection points. Always index the returned `vertices`

```js
const bow = triangulate([0, 0, 4, 4, 0, 4, 4, 0]);
// Both triangles use vertex 4, the intersection at (2, 2)
```

Calls share working memory, so a call must finish before the next one starts. That is always true in ordinary synchronous use

## Fill rules

- `'nonzero'` (default) fills regions where the total winding is nonzero. Opposite windings cancel
- `'evenodd'` toggles the fill each time a ray crosses a contour, regardless of direction

In the square example, the contours wind in opposite directions, so both rules leave a hole. Reverse the inner contour and only `'evenodd'` leaves a hole

[Algorithm](https://github.com/countertype/triangulator#the-algorithm) · [Sources](https://github.com/countertype/triangulator#sources)

## Speed

### JavaScript libraries on a common sample

The benchmark samples 4,000 polygons from a fixture of 119,680 map tile polygons. Each library starts with the same flat coordinates and hole indices. Timings include converting the input to the library’s format and collecting flat triangle indices

Each cell shows milliseconds for 1,000 polygons. Lower is better. The benchmark used Node 25.5.0 (V8 14.1) and recorded the best of 15 passes after two warmups

| Polygon group | Count | earcut | libtess-ts | poly2tri | cdt2d | Delaunator | triangulator |
|---|---:|---:|---:|---:|---:|---:|---:|
| Strictly convex contours, 5–80 vertices | 1,000 | 0.14 | 1.59 | 1.80 | 9.10 | 1.21 | **0.11** |
| Other single contours, 5–80 vertices | 1,000 | 0.89 | 4.20 | 5.65 | 43.09 | — | **0.66** |
| Polygons with holes, 5–80 vertices | 1,000 | 5.25 | 11.53 | 17.11 | 150.75 | — | **2.19** |
| All polygons, 81–512 vertices | 1,000 | 30.23 | 56.10 | 83.68 | 932.61 | — | **11.39** |

After excluding polygons with repeated coordinates, the benchmark selects 1,000 evenly spaced entries per group in fixture order. Before timing, it checks that all indices are in bounds and the total triangle area matches the polygon area minus its holes

- [poly2tri](https://github.com/r3mi/poly2tri.js) 1.5.0 and [cdt2d](https://github.com/mikolalysenko/cdt2d) 1.0.0
  perform constrained Delaunay triangulation. The benchmark supplies each contour directly or as boundary edges and requests interior triangles. It measures time without scoring triangle quality
- [Delaunator](https://github.com/mapbox/delaunator) 5.0.1 triangulates a point set up to its convex hull. Only the strictly convex group guarantees the same filled region without boundary constraints. A dash means the library was excluded from that group
- [earcut](https://github.com/mapbox/earcut) 3.2.5 uses ear clipping. [libtess-ts](https://github.com/countertype/libtess-ts) 0.1.0 uses a sweep and also handles self-intersections

### Input that crosses itself

This separate benchmark uses 20,000 random polygons, most of which cross themselves. Times are milliseconds per group, best of 15 passes on Node 25.5.0. Every pass includes all inputs, including calls that throw

| Vertices | Fill rule | Count | libtess-ts 0.1.0 | triangulator |
|---|---|---:|---:|---:|
| Up to 12 | even-odd | 18,347 | 87.0 | **58.5** |
| Up to 12 | nonzero | 18,347 | 91.2 | **58.9** |
| 13 or more | even-odd | 1,653 | 771.1 | **459.8** |
| 13 or more | nonzero | 1,653 | 788.2 | **440.8** |

### Size

| | minified | gzipped |
|---|--:|--:|
| triangulator | 25.2 KB | 10.3 KB |
| earcut 3.2.5 | 9.7 KB | 4.2 KB |
| libtess-ts 0.1.0 | 24.7 KB | |

[SPEED.md](https://github.com/countertype/triangulator/blob/main/js/SPEED.md) has further details

## Development

Run these commands from the monorepo root. Importing the JavaScript package requires no build

```sh
npm ci
npm test -w js                       # rebuild the standalone module and check both fill rules
npm run build -w js                  # generate js/single/triangulator.js locally
npm run bench                        # JavaScript sample
npm run bench:crossing               # self-intersections against libtess-ts
```

Both benchmarks print the installed libtess-ts version. Use `npm run bench -- 5`
or `npm run bench:crossing -- 5` to change the number of timed passes

## License

MIT. See [LICENSE](LICENSE)
