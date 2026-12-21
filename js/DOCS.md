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

At y = 1 the line passes through one filled interval, from x = 0 to x = 6. At y = 3 it passes through two, from 0 to 2 and from 4 to 6. The change happens at the two corners of the notch, 5 and 4

There are two useful orders for these vertices. **Contour order** tells us which edges to draw. Vertex 0 connects to 1, then 1 to 2, and eventually 7 back to 0. **Sweep order** tells us when to visit each vertex. The sweep takes the smallest y first, breaking ties by x

```text
contour    0  1  2  3  4  5  6  7
sweep      0  1  5  4  7  6  3  2
```

This convention also gives a horizontal edge a beginning and an end. The sweep visits 5 before 4 even though the contour runs from 4 to 5

### Following the boundary

An edge becomes *active* at its first endpoint in sweep order and leaves the active list at its second. The sweep keeps the active edges in order from left to right. A filled interval and the part of the polygon being built above it form a *region*

Each region has a *chain*. Read from left to right, it lists the vertices along the boundary that still needs to be triangulated. Just after vertex 1, the chain is `[0, 1]`

At vertex 5, the two edges of the notch begin inside this region. The sweep connects 5 to the most recent vertex on the chain, 1. Since the visit to 1, both sides of the region have been straight and uninterrupted. The segment between 1 and 5 lies inside the region. The diagonal from 1 to 5 belongs to both sides of the split. On the left, the sweep can now take off triangle `[0, 1, 5]`. On the right, the new chain starts with `[5, 1]`

| Vertex just visited | Left chain | Right chain | Triangle emitted |
|---|---|---|---|
| 5 | `[0, 5]` | `[5, 1]` | `[0, 1, 5]` |
| 4 | `[0, 5]` | `[4, 1]` | `[4, 5, 1]` |
| 7 | `[7, 5]` | `[4, 1]` | `[7, 0, 5]` |
| 6 | closed | `[4, 1]` | `[7, 5, 6]` |
| 3 | closed | `[3, 1]` | `[3, 4, 1]` |
| 2 | closed | closed | `[3, 1, 2]` |

The first two triangles cover 8 of the 12 square units above the notch. The sweep can move on because the two chains in the second row, `[0, 5]` and `[4, 1]`, record exactly where the unfinished parts begin

When the sweep reaches vertices 7 and 3, triangles `[7, 0, 5]` and `[3, 4, 1]` reach back above the notch and fill the remaining space. The six triangles cover 24 square units in all, the area of the outer rectangle minus the 2 by 3 opening

### When a corner can be removed

Suppose the right end of a chain is `[…, a, b]` and the next vertex is `v`. The signed double area of the triangle is

```text
(b.x − a.x)(v.y − b.y) − (b.y − a.y)(v.x − b.x)
```

For the first triangle above, this gives `6 × 2 − 0 × (−4) = 12`. The area is 6

A positive value means the corner at `b` is convex on the side the sweep is filling. The sweep emits the triangle, replaces the two sides through `b` with the diagonal from `a` to `v`, and tests the next corner inward. At the left end the sign test is reversed

A negative value at the right end leaves an inward bend. At zero the three vertices are collinear. In both cases the sweep keeps `b` on the chain. Removing it could leave an edge from `a` to `v` facing two shorter edges that meet at `b`. This T-junction preserves the filled area but leaves the neighboring triangles without a shared edge

In [planar-fixed.js](src/planar-fixed.js) this loop is called `push`. Only the end that received a vertex needs attention. The other corners have already been tested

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

Take a line through the middle of both squares. Starting at the far left, the winding number is zero. Add one when a contour edge runs down across the line and subtract one when it runs up

```text
x                   0         2         6         8
edge direction      ↑         ↑         ↓         ↓
winding        0    │   −1    │   −2    │   −1    │    0
nonzero             ├─────────────────────────────┤
even-odd            ├─────────┤         ├─────────┤
```

The center has winding −2. It belongs to the solid square under nonzero fill and lies outside under even-odd fill. The two meshes have areas 64 and 48 respectively. Reversing the inner contour brings the winding in the center back to zero under either rule

An edge can therefore change the winding without changing the fill. In `solid`, the inner square contributes no boundary to the mesh. Its four vertices are still in the returned coordinate array

The frame also shows what happens when two regions join. At the top of the hole, one interval splits into two, just as it did at the notch. At the bottom of the hole, the gap closes. The sweep extends both chains to the meeting point and joins them, keeping one copy of the point

## Choosing a path through the code

[The entry point](src/index.js) first checks whether a single contour admits a direct triangulation. Otherwise it tries a planar sweep. If that sweep cannot account for the geometry or the requested fill, the crossing sweep starts again from the input. Only a completed attempt supplies the result

### A single contour

[fan.js](src/fan.js) handles triangles and quadrilaterals directly. In a convex quadrilateral either diagonal is interior, so the shorter one is used. In a concave quadrilateral the diagonal must meet the inward corner

For a longer ring, the code counts turns in each direction. With one inward corner, the code tries a *fan*, connecting that vertex to every nonadjacent vertex. With all turns alike, any vertex is a candidate

A star drawn by joining every second point of a pentagon also turns the same way at every corner. To distinguish it from a convex ring, the code follows the rays from the candidate vertex to successive vertices. Each successive pair must enclose a triangle with the contour’s orientation, and the rays must stay within one revolution. This checks that the fan covers the contour without folding over itself

For a convex ring the code can choose a different set of diagonals once it has established simplicity. It cuts off alternate vertices, then repeats with every second survivor. The stride doubles at each round. For 5 through 128 vertices the pattern is cached by vertex count. Each ring still goes through the geometric checks and each caller receives its own index array

### Two fans sharing a diagonal

A ring with more than one inward corner may still divide into two fans. For 7 through 12 vertices the code records the inward corners as bits, one per vertex. It considers diagonals that leave at most one inward corner strictly between the endpoints on each side. A corner at either endpoint can change its angle when the ring is divided

The search pairs each vertex with the one halfway around the ring, rounding down when the vertex count is odd. An octagon has four such diagonals. A heptagon has seven, each dividing the outline into arcs of three and four edges. Each candidate has to pass two geometric checks

1. The vertices along one side of the ring must lie strictly on one side of the line through the diagonal. Those on the other side must lie strictly across it. This keeps the interiors of the two fans separate
2. The rays of each fan must advance in contour order without completing a revolution. The test also rejects a triangle if twice its area is at most 1/128 of the sum of its two squared spoke lengths. Both quantities scale with the square of the coordinates, so the cutoff is independent of the units

If a candidate passes, its two sets of triangles meet along the diagonal and together follow the original outline. If none passes, the planar sweep takes over, as in the notch example

### A planar sweep

The two planar implementations follow the same event rules. At an ordinary vertex, the number of incident edges ending there determines the operation

| Ending | Starting | Effect |
|---:|---:|---|
| 0 | 2 | Open a region if the point lies in an empty interval, or split a filled interval as at vertex 5 |
| 1 | 1 | Replace the incoming edge and extend the chain on that side |
| 2 | 0 | Close the region between the edges, or merge the regions on either side of a gap |

Several vertices can occupy the same point. A hole might touch its outer contour at one corner. The function `point` treats coincident vertices as one event. It gathers the contiguous run of ending edges, orders the starting edges by direction and updates all the intervening regions together

Two conditions allow this sweep to proceed. First, the active edges must remain in order. A vertex must lie strictly between its outside neighbors, and the edges that meet there must agree with the order in which they arrive. If two edges cross between events, the list still has them in their old order. The sweep can detect the reversal when it reaches an endpoint on the wrong side of its neighbor

Second, filled and empty intervals must alternate. For nonzero fill the sweep checks that the directions of the two boundaries of a filled interval cancel. The inner square in `solid` fails that check. Even without a crossing, the full winding calculation is needed there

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

In [crossing.js](src/crossing.js), the next event is the earlier of the next input vertex and the first pending intersection. At an isolated crossing, the two edges become neighbors before they exchange places. This gives the sweep a way to find crossings without testing every pair

When two edges become neighbors, `checkCrossing` looks ahead to whichever edge ends first. If its endpoint lies on the wrong side of the other edge, the pair must cross. The sweep puts the intersection in a priority queue. If the endpoint lies on the other edge, the endpoint itself is the event

Here the diagonals become neighbors after vertex 3. Their crossing comes before either bottom corner. At vertex 4 the upper region closes and a new region opens below it. Both triangles use the same index for the crossing

If three or more edges meet, processing the pairs separately could create several vertices at one point. The sweep collects the events at the same coordinates and checks adjacent lines for a common intersection. It then calls `handlePoint` once for the group

The handler splits the edges that pass through the point, orders the outgoing pieces by direction and recomputes the winding from the interval on the left. The winding at the far side must agree with the unchanged interval on the right. Wherever the fill changes, a region has a boundary

The sweep reuses an input vertex at the intersection when one is available. Otherwise it appends the new point after the original vertices. This is why the triangle indices address `result.vertices`. If the input has more than two coordinates per vertex, new points have zeros in the extra fields. An application that needs colors, texture coordinates or heights at crossings will need to choose how to interpolate them

## Representation and cost

The implementation keeps contour indices, sweep positions and chain positions separate. In the planar sweeps, `ORDER[k]` identifies the vertex at sweep position `k`, and `RANK[v]` gives the position of vertex `v`. The larger sweep also uses the high bit of `ORDER` to mark a coincident successor. Neither sweep rearranges the caller’s coordinates

- [planar-fixed.js](src/planar-fixed.js) handles up to 128 vertices across all contours. It inserts vertices into sweep order while reading the coordinates. Each region has a fixed row of byte-sized indices with room to extend at either end
- [planar.js](src/planar.js) handles larger inputs. It packs integer coordinates into a 32-bit sort key when the coordinate range permits it. Otherwise it groups vertices by height and finishes the ordering with comparisons of the original coordinates. If insertion would require too many moves, a comparison sort finishes the work. Chains occupy slices of a shared array and can move to larger slices as they grow

In both sweeps, `LEFT` and `RIGHT` link neighboring active edges. The fixed sweep searches from the left edge of the drawing. The larger sweep remembers a nearby edge in each vertical strip of the bounding box. These hints affect where a search begins. The same side tests decide where it ends

The function `side` uses the same signed area calculation as `push`. With an edge oriented in sweep order, a negative result places the edge to the left of the vertex and a positive result places it to the right. This lets the sweep locate the interval containing the vertex without computing the x coordinate where each edge meets the sweep line

The crossing sweep can borrow the planar order if the vertex set is unchanged. Removing a repeated closing vertex, consecutive duplicates or a contour with fewer than three remaining vertices requires sorting the surviving indices again. The crossing sweep stores active edges in an array and chains as linked nodes, so a split can reconnect the chain at its most recent vertex

The fan check takes linear time. A planar sweep can spend quadratic time walking the active list or copying chains. In the crossing sweep, inserting and removing edges can shift much of the active array. A set of segments can itself have quadratically many intersections, each of which may need a new vertex

### Choosing diagonals

In the larger planar sweep, a newly formed triangle may share an edge with the last triangle from the preceding push. If the pair forms a convex quadrilateral, an in-circle test chooses the locally Delaunay diagonal. The change affects just those two triangles. The algorithm makes no global guarantee about minimum angles, and a narrow part of the input can still produce thin triangles

### Constrained Delaunay triangulation

The [CDT entry point](src/cdt.js) records which triangles share an edge. Each unfinished segment has a slot beside the chain. When a push cuts off several corners, it produces one triangle per corner in chain order. The sweep can therefore pair their sides in one pass, leaving the last diagonal on the chain. At a split, both chains refer to a common slot until a triangle on each side has been emitted

A simple quadrilateral needs at most one diagonal. A short ring of integer points may also be visible from its first vertex. In that case successive triangles already share a spoke, so their adjacency follows directly from their order

The sweep waits to flip edges until it has finished using the chains. For crossing contours, winding can remove edges or introduce new vertices. This path pairs edges after the fill has been resolved by grouping corners with the same vertex index

A flip replaces the diagonal of two adjacent triangles when the opposite vertex lies strictly inside the other triangle’s circumcircle. On a tie either diagonal is legal. After a flip, only the four outer sides of the pair have new opposite vertices, so only those sides need another check. Boundary edges never enter the initial worklist

With integer coordinates spanning at most 4,096 units per axis, the determinant terms fit exactly in binary64. For other inputs, a floating-point filter resolves clear signs. Near a tie a second pass recovers first-order rounding errors. Any remaining ambiguity goes to an exact determinant on the stored coordinates using `BigInt`. This avoids alternately rejecting both diagonals of a nearly cocircular quadrilateral. See the [predicate references](https://github.com/countertype/triangulator#delaunay-edge-legalization)

### Rounding and pending crossings

The computed coordinates of an intersection can fall slightly off either line. The sweep advances the start of each remaining edge piece in `UP`, while `TOP` and `LO` keep the original endpoints for line tests. This avoids using one rounded intersection to define the line for the next

A queued crossing may be out of date by the time it comes up. The sweep checks that the edges are still adjacent and that neither has split since the pair was queued. If the neighboring edges clearly bracket the point, their positions locate the event. An uncertain result sends the sweep back to a search. The margin used in `clearSide` only affects that choice

The calculations use floating-point arithmetic. Nearly coincident lines and large differences in coordinate scale can still lead to inconsistent decisions. If the sweep cannot reconcile the edges or winding at an event, it can return `null`. A successful call can also return an empty triangle array, for example when two identical contours cancel under even-odd fill

## Working with the implementation

Synchronous calls reuse module-level working memory. Let a call finish before entering the same instance again. The [Node worker pool](README.md#batches-in-nodejs) gives each worker its own instance. Keep contours that contribute to the same fill together in one job

To trace a case, pause at the end of `push` and inspect `chains.subarray(rLo[r], rHi[r])` for the current region `r`. In the notch example, the two calls at vertex 5 show the split. For a shared corner, start in `point` instead. The same example on either side of the 128-vertex threshold exercises both implementations

From the repository root, `npm test -w js` builds `js/dist/triangulator.js` and `js/dist/triangulator-cdt.js` and exercises both modules. `npm test` also compares JavaScript and TypeScript results under both fill rules. The [benchmarks](https://github.com/countertype/triangulator/blob/main/benchmarks/README.md) describe the timing and triangle quality measurements

The [sources and acknowledgments](https://github.com/countertype/triangulator#sources) give the background to the sweep and to the treatment of self-intersections
