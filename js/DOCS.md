# How triangulator works

The sweep maintains a boundary chain for each filled interval on the scanline. At a vertex, an interval can open, split, merge or close. Each change gives the sweep a chance to cut triangles from the ends of the chain

## A polygon with a notch

The numbers on the outline are vertex indices. In these drawings, y increases down the page

```text
      x = 0     2     4     6

y = 0     0─────────────────1
          │                 │
    1     │                 │
          │                 │
    2     │     5─────4     │
          │     │     │     │
    3     │     │     │     │
          │     │     │     │
    4     │     │     │     │
          │     │     │     │
    5     7─────6     3─────2
```

```js
import triangulate from 'triangulator';

const outline = [
    0, 0,  6, 0,  6, 5,  4, 5,
    4, 2,  2, 2,  2, 5,  0, 5
];
const mesh = triangulate(outline);
```

At y = 1 the filled interval runs from x = 0 to x = 6. At y = 3 the notch divides it into two intervals, from 0 to 2 and from 4 to 6

**Contour order** tells us which vertices share an edge. **Sweep order** tells us when to visit them, first by y, then by x

```text
contour    0  1  2  3  4  5  6  7
sweep      0  1  5  4  7  6  3  2
```

The difference matters on horizontal edges. The contour runs from 4 to 5 along the top of the notch, but the sweep reaches 5 first

### Following the boundary

An edge becomes *active* at its first endpoint in sweep order and leaves the active list at its second. The sweep keeps the active edges in order from left to right. A filled interval and the part of the polygon being built above it form a *region*

Each region has a *chain*. Read from left to right, it lists the vertices along the boundary that still needs to be triangulated. Just after vertex 1, the chain is `[0, 1]`

At vertex 5, both edges of the notch begin inside the region. Since the last event at vertex 1, both sides have continued in straight lines. We can therefore split the region along the diagonal from 1 to 5

The two new chains share that diagonal. On the left, cutting off triangle `[0, 1, 5]` leaves `[0, 5]`. On the right, the chain begins with `[5, 1]`

| Vertex just visited | Left chain | Right chain | Triangle emitted |
|---|---|---|---|
| 5 | `[0, 5]` | `[5, 1]` | `[0, 1, 5]` |
| 4 | `[0, 5]` | `[4, 1]` | `[4, 5, 1]` |
| 7 | `[7, 5]` | `[4, 1]` | `[7, 0, 5]` |
| 6 | closed | `[4, 1]` | `[7, 5, 6]` |
| 3 | closed | `[3, 1]` | `[3, 4, 1]` |
| 2 | closed | closed | `[3, 1, 2]` |

The first two triangles cover only 8 of the 12 square units above the notch. The chains `[0, 5]` and `[4, 1]` mark where the unfinished parts begin

At vertices 7 and 3, triangles `[7, 0, 5]` and `[3, 4, 1]` reach back above the notch to fill the remaining space. All six triangles together cover 24 square units, the outer rectangle minus the 2 by 3 opening

### When a corner can be removed

Suppose the right end of a chain is `[…, a, b]` and the next vertex is `v`. The signed double area of the triangle is

```text
(b.x − a.x)(v.y − b.y) − (b.y − a.y)(v.x − b.x)
```

For the first triangle above, this gives `6 × 2 − 0 × (−4) = 12`. The area is 6

A positive value means the corner at `b` is convex on the side the sweep is filling. The sweep emits the triangle, replaces the two sides through `b` with the diagonal from `a` to `v`, and tests the next corner inward. At the left end the sign test is reversed

A negative value at the right end leaves an inward bend, so the chain keeps `b`. At zero, the vertices are collinear. Removing `b` would preserve the area but could leave a T-junction where a neighboring triangle still uses `b`

In [planar.js](src/planar.js) this loop is called `push`. Only the end that received a vertex needs attention. The other corners have already been tested

## Deciding which intervals to fill

Consider two nested squares whose contours run in the same direction

```js
const squares = [
    0, 0,  8, 0,  8, 8,  0, 8,
    2, 2,  6, 2,  6, 6,  2, 6
];
const solid = triangulate(squares, [4], 2, 'nonzero');
const frame = triangulate(squares, [4], 2, 'evenodd');
```

The `4` marks the first vertex of the second contour. Each contour closes on itself. Whether the inner square leaves a hole depends on the fill rule

Along a horizontal line through both squares, the winding number starts at zero on the far left. Each downward edge adds one and each upward edge subtracts one

```text
x                   0         2         6         8
edge direction      ↑         ↑         ↓         ↓
winding        0    │   −1    │   −2    │   −1    │    0
nonzero             ├─────────────────────────────┤
even-odd            ├─────────┤         ├─────────┤
```

At the center the winding number is −2. Nonzero fill includes the center, giving an area of 64. Even-odd fill leaves a hole, giving an area of 48. Reversing the inner contour brings the winding number at the center back to zero, so both rules leave a hole

An edge can therefore change the winding without changing the fill. In `solid`, the inner square contributes no boundary to the mesh, though its four vertices remain in the returned coordinate array

The frame also shows what happens when two regions join. At the top of the hole, one interval splits into two, just as it did at the notch. At the bottom of the hole, the gap closes. The sweep extends both chains to the meeting point and joins them, keeping one copy of the point

## Choosing a path through the code

The notch illustrates the planar sweep. For a single contour, [`triangulate`](src/index.js) first tries to find a set of diagonals directly. The planar pass selects its workspace by total vertex count. If the edge order or fill calls for the crossing sweep, the original input and the vertex order pass to it together

### A single contour

[fan.js](src/fan.js) handles triangles and quadrilaterals directly. In a convex quadrilateral either diagonal is interior, so the shorter one is used. In a concave quadrilateral the diagonal must meet the inward corner

For a longer ring, count the turns in each direction and the runs of rising edges. If every turn has the same strict sign, each revolution of the edge directions ends one rising run. A horizontal edge at the top ends the run just as a descending edge would. One run establishes convexity. Joining every second vertex of a regular pentagon draws a star that turns the same way at every corner but has two rising runs

A ring with one inward corner suggests a *fan* from that corner to every nonadjacent vertex. Follow the rays from the corner to the others in contour order. Each pair of consecutive rays must form a triangle with the contour’s orientation, and the whole sequence must span less than one revolution

For a convex ring, we can choose diagonals that avoid a long fan of thin triangles. Cutting off alternate vertices leaves a smaller convex ring. Repeating the operation doubles the stride each time. The resulting pattern depends only on the vertex count, so `fan.js` uses array literals for 5–8 vertices and caches the pattern for 9–128 vertices. Each ring still passes the geometric checks and each caller receives its own index array

### Two fans sharing a diagonal

A diagonal can turn a ring with several inward corners into two pieces that each admit a fan. The angles at the endpoints change when the ring splits, so only the corners strictly between them count. Each of the two arcs may have at most one inward corner of its own

With four inward corners, two must be the endpoints of the diagonal. The other two must lie on different arcs. In contour order, the only candidates join the first corner to the third or the second to the fourth. With more than four, the search stops here

With two or three inward corners, the search tries balanced splits. It pairs each vertex with the one halfway around the contour, rounding down for odd sizes. An octagon has four such diagonals. A heptagon has seven, each dividing the outline into arcs of three and four edges

For the split to work, the two arcs must lie strictly on opposite sides of the line through the diagonal. Each fan must also pass the ray test above. If both checks succeed, the fans meet along the diagonal and together follow the original outline. If no split works, the planar sweep takes over, as it did for the notch

The [diagonal search](src/fan.js) covers rings with 7–16 vertices. A bit per vertex records the inward corners so each arc can be checked with a mask. To avoid thin triangles, the split also requires twice each triangle’s area to exceed 1/128 of the sum of its two squared spoke lengths. Both sides of this comparison scale with the square of the coordinates

### A planar sweep

Both workspaces follow the same event rules. At an ordinary vertex, the number of incident edges ending there determines the operation

| Ending | Starting | Effect |
|---:|---:|---|
| 0 | 2 | Open a region if the point lies in an empty interval, or split a filled interval as at vertex 5 |
| 1 | 1 | Replace the incoming edge and extend the chain on that side |
| 2 | 0 | Close the region between the edges, or merge the regions on either side of a gap |

Where a hole touches its outer contour, several vertices can occupy the same point. The general sweep’s [`point` function](src/planar.js) handles them as one event, gathering the contiguous run of ending edges and ordering the starting edges by direction before updating the regions between them

Consider two squares that meet at a corner, with one entirely above the other. The two edges arriving at the corner close a filled interval. The two leaving it open another in the same gap. Once the sweep verifies the order of the edges, it can replace one pair with the other directly. If a hole closes at the corner, the surrounding regions may need to merge instead

Two conditions keep the planar sweep valid

- **Active edges stay in order.** Edges that meet at a vertex must arrive in the order recorded in the active list. A crossing between events reverses two edges without updating the list. An endpoint on the wrong side of its neighbor reveals the reversal
- **Filled and empty intervals alternate.** Under nonzero fill, the directions of the two edges bounding a filled interval must cancel. The inner square in `solid` fails this check. Even without a crossing, we need the full winding calculation there

### Intersections

A bow tie has four input vertices and a fifth point where its two diagonals cross

```text
(0,0) 0───────────3 (4,0)
        ╲       ╱
          ╲   ╱
            4 (2,2)
          ╱   ╲
        ╱       ╲
(0,4) 2───────────1 (4,4)
```

```js
const bow = triangulate([0, 0, 4, 4, 0, 4, 4, 0]);
// bow.triangles = [0, 3, 4, 2, 4, 1]
// bow.vertices  = Float64Array [0, 0, 4, 4, 0, 4, 4, 0, 2, 2]
```

Just after vertex 3, the two diagonals are neighbors. They cross before either reaches a bottom corner. At the crossing, vertex 4 closes the upper region and opens the lower one. Both triangles use the same index for that point

An isolated crossing always brings the two edges together in the active list before they exchange places. That observation lets [`crossing.js`](src/crossing.js) find crossings by checking neighboring pairs

For each new pair of neighbors, `checkCrossing` looks ahead to the endpoint that comes first in sweep order. If it lies on the far side of the other edge, the intersection goes into a priority queue. If it lies on the edge, the endpoint itself is the event. The sweep visits the earliest pending crossing or input vertex next

Three edges meeting at one point can produce several pairwise crossings. To give them a single vertex, the sweep groups events at the same coordinates, checks adjacent lines for a common intersection and calls `handlePoint` once for the group

At that point, the handler splits any edges passing through it and orders the outgoing pieces by direction. Starting with the winding number on the left, it works across the outgoing edges. Each change in fill marks a region boundary. The final winding number must agree with the unchanged interval on the right

An existing input vertex at the intersection supplies its index. Otherwise the new point follows the original vertices, as vertex 4 does in `bow.vertices`. New points have zeros in any fields beyond x and y. Applications that store colors, texture coordinates or heights can choose how to interpolate those values

On nested contours, opening each ring shifts many of the same edges. `moveEdges` copies the block at once and records where the cached positions may have become stale. Simple vertex updates verify the edge IDs at those positions. A failed lookup or a grouped event makes the sweep refresh the affected positions before it continues.

With nonzero fill, opening a ring can change the winding from 1 to 2 and back to 1. All three gaps belong to the same region, so the sweep only updates the active edges. If the fill changes, the same region update handles an isolated pair and a group of edges meeting at one point.

### Rounding and pending crossings

A computed intersection can fall slightly off either line. If we used the rounded point to define the next segment, a small error could change the location of the next crossing. The sweep keeps the original endpoints in `TOP` and `LO` for line tests. Splitting an edge changes its generation, which invalidates queued crossings for the old piece

By the time a queued crossing comes up, another event may have separated the edges or split one of them. The sweep checks both conditions before using the event. If the neighboring edges clearly bracket the point, their positions locate it. Otherwise the sweep searches for it. The margin in `clearSide` affects only that choice

If rounding places a proper crossing outside its possible interval, the sweep discards its partial mesh and reuses the input order. It can also retry after an inconsistent arrival range, a repeated synthetic point or an incomplete chain. The [replay scheduler](src/precise.js) compares intersections before rounding, using integer coordinates and `BigInt` for uncertain decisions. Both schedulers use the same region operations.

Replay rounds each new vertex to binary64. It can reuse the rounded height of the next crossing when deciding whether an input vertex comes first. Rounding preserves order against a representable input height unless the two heights tie. On a tie the scheduler compares the exact coordinates.

Rounded heights never decrease. To catch two vertices rounding to the same location, replay keeps a set of occupied x coordinates at the current height. It includes input vertices on both sides of the sweep cursor. Once the height changes, replay can discard that set. A later repair can revisit an earlier height, so it checks the full list of vertices.

If a face loses its orientation, the scheduler can try the other adjacent representable values bracketing a crossing on that face. It checks all face signs before accepting a change. Colliding positions or an unresolved inversion can cause a decline.

Nearly coincident lines and large differences in coordinate scale can still lead to inconsistent decisions. If the sweep cannot reconcile the edges or winding at an event, it can return `null`. An empty triangle array has a different meaning. Two identical contours under even-odd fill, for example, cancel exactly

## Choosing diagonals

In a convex quadrilateral, the shorter diagonal can leave a narrow angle. Consider these four vertices in contour order

```js
import cdt from 'triangulator/cdt';

const quad = [0, 0,  6, 0,  4, 4,  0, 1];
triangulate(quad).triangles; // [0, 1, 2,  0, 2, 3]
cdt(quad).triangles;         // [1, 2, 3,  1, 3, 0]
```

The ordinary quadrilateral test chooses `0–2`. Its squared length is 32, compared with 37 for `1–3`

The circle through vertices 0, 1 and 2 has center `(3, 1)` and squared radius 10. Vertex 3 at `(0, 1)` has squared distance 9 from the center. It lies strictly inside the circle, so the *in-circle test* favors `1–3`

Replacing one diagonal with the other is an *edge flip*. The four outer edges stay in place, so the two triangles cover exactly the same region. If all four vertices lie on the circle, either diagonal is legal

For inputs above 128 vertices, the general planar sweep remembers the last triangle emitted in each region. When a vertex cuts several corners from a chain, only the final triangle leaves a diagonal on that chain. Its middle index in the output identifies the opposite vertex. Triangles emitted in other regions leave this record intact

If the saved triangle shares the segment being cut, the sweep checks that the quadrilateral is convex and applies the in-circle test. A later triangle in the same region can replace the record before its neighbor appears, so some diagonals never get tested. The records reuse the space that held the sorting keys

### Constrained Delaunay triangulation

The [CDT entry point](src/cdt.js) applies the in-circle test throughout the mesh. The edges bounding the selected fill are *constraints* and must stay in place. In the nested squares example, the inner square is a constraint under even-odd fill. Under nonzero fill it disappears into the interior

A flip makes the new diagonal legal, but each of the four surrounding edges now faces a different vertex. Those are the only edges that need another check. Repeating this process until the worklist is empty is called *edge legalization*. A narrow part of the polygon can still force thin triangles

Finding the opposite vertex requires knowing which triangles share an edge. Often their order of construction tells us

- In a fan, consecutive triangles share a spoke. A short ring of integer points can take this path when its first vertex sees the entire ring
- During a planar sweep, each triangle cut from a chain leaves a diagonal for the next one. A slot beside each chain segment records the corresponding triangle side. At a split, both chains refer to the same slot until a triangle has appeared on each side
- At a crossing, the fill rule can remove a boundary and the intersection can introduce a vertex. Once the fill is resolved, grouping triangle corners by vertex lets the algorithm pair edges by their other endpoint

The notch illustrates why legalization waits for the sweep to finish. At vertex 5, only one triangle uses the diagonal `1–5`. Its neighbor appears at vertex 4

### Precision near a tie

When four points lie very close to a circle, rounding can make each diagonal appear to need a flip. The sign of the in-circle determinant decides which diagonal to keep

For integer coordinates spanning at most 4,096 units per axis, the determinant terms fit exactly in binary64. Otherwise a floating-point error bound settles clear cases. Near a tie, a second pass recovers first-order rounding errors. If the sign is still uncertain, `BigInt` gives the exact determinant for the stored coordinates. For an intersection, those coordinates may already have been rounded. See the [predicate references](https://github.com/countertype/triangulator#delaunay-edge-legalization)

## Representation and cost

In the notch example, vertex 5 comes third in sweep order. The planar sweep records this as `ORDER[2] = 5` and `RANK[5] = 2`, leaving the caller’s coordinates in contour order. The general loop also uses the high bit of `ORDER` to mark a coincident successor

For up to 128 vertices across all contours, [`orderSmall`](src/planar.js) sorts one 32-bit word per vertex. Seven bits hold the original index. That leaves 13 bits for a signed y offset and 12 bits for an unsigned x offset, with the first vertex near the center of both ranges. The sweep uses this order only if decoding every offset recovers the original coordinate exactly

If any coordinate falls outside that grid, the upper 25 bits of each word hold a prefix of the height relative to the first vertex. Subtracting a common origin helps preserve small differences in a drawing translated far from zero. Equal prefixes can still hide distinct coordinates. Within each group of ties, insertion sort compares the original y and x values. Equal points retain their input order. The same storage then holds the events for the sweep

If all vertices are distinct, each chain fits in a fixed row of byte-sized indices. If any vertices coincide, the general loop uses the order already computed to handle all incident edges at each point together

For larger inputs, [`planar.js`](src/planar.js) numbers integer grid cells from left to right, one row at a time. When the grid fits in 32 bits, the sweep sorts these cell numbers one byte at a time. Each byte has 256 possible values, so four histograms use 1,024 counters. The highest cell number determines how many passes are needed.

For fractional coordinates or a wider grid, the sweep uses the same counting loop once with one height bin per vertex. It then compares the original coordinates to resolve ties. If insertion would require too many moves, a comparison sort finishes the job. Both paths borrow the event array until the sweep builds the edges. Each chain is a doubly linked list stored in typed arrays.

Consider a long chain along one side of a row of holes. Every hole splits the region at the top and joins it again at the bottom. Copying the chain at each split would move the same vertices over and over. Instead, the split duplicates just the vertex where the diagonal begins. Each chain keeps one copy, and the nodes to the right stay in place. When the regions merge, one link joins the chains at their common endpoint

In both planar loops, `LEFT` and `RIGHT` link neighboring active edges. The fixed sweep searches from the left. The general sweep remembers a nearby edge in each vertical strip of the bounding box. This changes where a search begins. The same signed area test determines where it ends

Each planar region has exactly two boundaries. For region `r`, the left edge stores `r` and the right edge stores its bitwise complement `~r`. The sign identifies the side, including for region zero. The general sweep marks a retired edge with `RIGHT[e] = -1` and uses `LEFT[e]` to redirect any search that still points to it.

For an edge oriented in sweep order, a negative result from `side` places the edge to the left of the vertex and a positive result places it to the right. This locates the vertex between two edges without computing either edge’s x coordinate on the scanline

The crossing sweep inherits the planar order. A repeated closing vertex, consecutive duplicates or a contour with fewer than three remaining vertices can leave gaps in that order. The crossing sweep marks skipped vertices with `PREV[i] = -1` and filters them out of the sorted order. While orienting the remaining edges it borrows `POS` to record which vertices it has seen. Once the sweep starts, `POS` caches positions in the active list.

Moving a range of active edges can invalidate many positions. Ordinary vertices check their cached slot against the active list. Before a grouped event or queued crossing uses those positions, the sweep updates just the suffix that may have moved.

For example, if the notch outline ends with another copy of vertex 0, the two copies come first in sweep order. Dropping the second copy leaves the same order as in the [original example](#a-polygon-with-a-notch)

The fan check takes linear time. The general planar sweep uses linear space for chains. Walking the active list can still take quadratic time. In the crossing sweep, inserting or removing one edge can shift much of the active array. The output itself can grow quadratically if many pairs of segments cross

## Working with the implementation

To follow the notch example in a debugger, pause at the end of `push` inside `fixedWorkspace` in [`planar.js`](src/planar.js). Inspect `chains.subarray(rLo[r], rHi[r])` for region `r` and compare the two calls at vertex 5 with the [chain table](#following-the-boundary). For a shared corner, start in `point`

Synchronous calls reuse module-level working memory. Let each call finish before entering the same instance again. The [Node worker pool](README.md#batches-in-nodejs) gives each worker its own instance. Keep contours that contribute to the same fill together in one job

The source for [exact replay](https://github.com/countertype/triangulator/blob/main/ts/src/precise.ts) lives in the TypeScript workspace. Run `npm run build -w js` after editing it. From the repository root, `npm test -w js` checks the generated source and the readable and minified standalone JS modules. Run `npm test` to compare JavaScript and TypeScript meshes under both fill rules

The [benchmarks](https://github.com/countertype/triangulator/blob/main/benchmarks/README.md) describe the timing and triangle quality measurements. The [sources and acknowledgments](https://github.com/countertype/triangulator#sources) give the background to the sweep and the treatment of self-intersections
