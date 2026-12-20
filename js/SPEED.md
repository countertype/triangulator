# Triangulation

Import the source directly from the repository root. Run `npm run build -w js` to generate the standalone ES module at `js/dist/triangulator.js`. Git ignores this file

```js
import triangulate from './js/src/index.js';

const {vertices, triangles} = triangulate([0, 0, 2, 2, 0, 2, 2, 0]);
```

The example crosses at (1, 1). The crossing sweep appends that point to the returned vertices. Always use the returned vertex array with the triangle indices. Calls reuse scratch memory and must not overlap

## Choosing a sweep

1. For a single contour, `fan.js` tries to prove it can triangulate directly
2. The dispatcher selects one planar sweep by the vertex count across all contours. Both accept holes and shared vertices. They check the order of neighboring edges as they triangulate. Under nonzero fill they also check whether winding and parity agree
3. If the selected sweep declines, `crossing.js` handles intersections, overlapping edges and winding changes that require the full algorithm

## Reusing triangle patterns and crossing events

After the convexity and simplicity checks, rings with 5 through 128 vertices reuse a triangle pattern keyed by vertex count. Each call returns its own copy. Larger convex rings use the same doubling stride without retaining the result

The crossing sweep advances an edge in its original slot and keeps the original line for geometric tests. Each queued pair records the split counter. If either edge has split since then, the event is stale even if the pair is adjacent again. A live pair supplies its position directly when the outer neighbors clearly bracket it. Near a tie, the sweep searches the active list and collects coincident edges as before

## Node batches

`node benchmarks/bench-batch.mjs 8` compares serial calls with eight persistent Node workers. The first tile batch includes worker startup. The warm comparison reports medians of nine passes after two warmups, including a fresh copy of the inputs into shared buffers. It checks the meshes against serial results outside the timer. The batch timer ends when all workers return, before iteration creates individual typed-array views

Median milliseconds on Node 25.5.0 (V8 14.1) with triangulator 0.0.4 and nonzero fill

| Input | Count | Serial JS | 8 workers | Speedup |
|---|--:|--:|--:|--:|
| Map polygons | 119,680 | 134.54 | 34.25 | 3.93x |
| Random contours | 20,000 | 310.37 | 65.98 | 4.70x |

The first map batch took 182.80 ms including worker startup. Reuse the pool for subsequent batches

The worker module is shared by the two packages. The TypeScript build copies the adapter and its declarations alongside the compiled triangulator. Each worker loads its package’s own implementation. The synchronous entry points and standalone file never import worker code

## Maintaining the planar sweeps

Edit `js/src/planar-fixed.js` and `js/src/planar.js` directly. Both process events in (y, x) order. A regular vertex extends a chain, a start opens or splits a region, and an end closes or merges regions. The point handler groups events at identical coordinates. When changing a geometric predicate or event rule, check the corresponding code in both files

Each chain occupies a disjoint range. A split copies the suffix before changing the original chain, then pushes one vertex onto each side. A merge appends the surviving entries from its neighbor. These copies are usually short, so both sweeps use direct loops. The push walks inward, emits triangles and writes the incoming vertex once at its final position

At a shared point, the ranks of all coincident vertices form a consecutive run. An active edge ends there exactly when its lower endpoint belongs to that run. Both sweeps use this to find incoming edges

For nonzero fill, each outside interval has winding zero as long as the planar sweep remains valid. The left edge of a filled interval determines its winding. The next edge must run in the opposite direction to return to zero. A failed check sends the polygon to the full sweep

The two memory layouts keep V8's fixed-array optimizations on the common path even after a large polygon has been processed

- Through 128 vertices, the fixed sweep insertion-sorts while loading. It keeps sorted y coordinates next to the permutation so most comparisons need only one array read. It scans from the left fence and gives each region a row of byte-sized vertex indices. The row bounds are documented beside `STRIDE`. Each event packs the vertex and predecessor into one byte each, followed by two bits indicating which edges end there. Raising `SIZE` above 256 requires wider event fields and chain entries
- Above 128 vertices, the dispatcher uses the general sweep. It grows reusable buffers, uses radix sorting for integer keys that fit in 32 bits, and bins other coordinates by height. It uses search hints and relocates chains as they outgrow their slots

## Reusing sweep order

Height bins give the insertion sort a head start. The scatter preserves input order within each bin, and the final comparisons use the original y and x coordinates. If insertion moves more than four entries per vertex on average across the input, a comparison sort finishes the job. This bounds the cost of long horizontal runs or highly clustered coordinates

Both planar sweeps establish stable vertex order before processing events. On a decline the dispatcher immediately passes that order to the crossing sweep, which strips the coincident flag while copying. If the crossing loader removes any vertices, it sorts the remaining indices itself. The planar buffers belong to the current call only

## Diagonal selection

Convex quadrilaterals use the shorter diagonal. In the general planar sweep, a push can reuse the last triangle from the preceding push when the two share a diagonal. If the pair forms a convex quadrilateral, an in-circle test picks the locally Delaunay diagonal. A flip changes one index in the previous triangle and one in the triangle being emitted. The sweep keeps no adjacency table and makes no second pass

The general sweep counts all four radix digits while building the keys. It writes the inverse permutation and flags coincident vertices together, then packs the predecessor and two edge flags into each event in sweep order

## Checks and timings

From the root, run `node benchmarks/evaluate-fast.mjs` to benchmark before testing, or run `node js/test/check-fast.mjs` and `node benchmarks/bench-sweeps.mjs` separately. The tests cover both fill rules, shared corners, interleaved capacities and extra vertex dimensions

The benchmark reports median milliseconds per pass after four warmups, rotating method order. Pass an odd number of rounds to change the default of seven. The tiles row measures the entire fixture in its original order. The crossing row measures synthetic bow ties separately. Timings use even-odd fill

`benchmarks/baseline/index.mjs` preserves the previous five-stage dispatcher for comparisons. Its ring, bounded and planar modules are outside the main import path. The first table counts which stage finishes each input in that baseline and how often the new dispatcher needs the crossing sweep. The second compares the baseline, two versions omitting one stage, the old unbounded planar sweep with fan and crossing, fan with crossing only, and the new dispatcher (fast)

Median milliseconds for the default seven measured passes on Node 25.5.0. The baseline shares the current fan and crossing implementations

| Input | Count | Five stages | Fan and crossing | Current dispatcher |
|---|--:|--:|--:|--:|
| Map polygons | 119,680 | 142.584 | 238.650 | 117.108 |
| Bow ties | 1,000 | 4.418 | 3.325 | 3.800 |
