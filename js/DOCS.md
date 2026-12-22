# How triangulator works

Triangulator uses fans when it can. For more complicated outlines, a scanline sweeps down the polygon, cutting triangles from the boundary as it goes.

## A polygon with a notch

The numbers are vertex indices. The y axis points down.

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

At y = 1 the whole width is filled. At y = 3 the notch leaves two strips, from x = 0 to 2 and from x = 4 to 6.

The sweep visits vertices from top to bottom, breaking ties from left to right. Along the top of the notch it reaches 5 before 4, even though the outline runs the other way.

```text
contour    0  1  2  3  4  5  6  7
sweep      0  1  5  4  7  6  3  2
```

### Following the boundary

The sweep keeps the edges that cross the scanline in left-to-right order. Each filled interval has a *chain* of unfinished boundary vertices. Just below the top edge there's one chain, `[0, 1]`.

At vertex 5 the notch splits the fill. Both sides have run straight down since the last vertex, so we can draw a diagonal from 1 to 5. On the left we can already cut off triangle `[0, 1, 5]`. On the right the diagonal becomes the chain `[5, 1]`.

| Vertex just visited | Left chain | Right chain | Triangle emitted |
|---|---|---|---|
| 5 | `[0, 5]` | `[5, 1]` | `[0, 1, 5]` |
| 4 | `[0, 5]` | `[4, 1]` | `[4, 5, 1]` |
| 7 | `[7, 5]` | `[4, 1]` | `[7, 0, 5]` |
| 6 | closed | `[4, 1]` | `[7, 5, 6]` |
| 3 | closed | `[3, 1]` | `[3, 4, 1]` |
| 2 | closed | closed | `[3, 1, 2]` |

The first two triangles cover only 8 of the 12 square units above the notch. The triangles at vertices 7 and 3 reach back up to fill the gaps. The six triangles cover 24 square units in all.

### When a corner can be removed

Suppose the chain ends in `[…, a, b]` and we add `v` on the right. [`push`](src/planar.js) computes twice the signed area of the triangle.

```text
(b.x − a.x)(v.y − b.y) − (b.y − a.y)(v.x − b.x)
```

For `[0, 1, 5]` this gives `6 × 2 − 0 × (−4) = 12`, so the area is 6.

A positive result lets us cut off the triangle, replace `b` with `v` and test the next corner inward. A negative result means the chain bends inward. At zero the three points lie on a line. We keep `b` because a neighboring triangle may still need it. At the left end the sign test reverses.

## Deciding which intervals to fill

Here are two squares wound in the same direction. The second starts at vertex 4.

```js
const squares = [
    0, 0,  8, 0,  8, 8,  0, 8,
    2, 2,  6, 2,  6, 6,  2, 6
];
const solid = triangulate(squares, [4], 2, 'nonzero');
const frame = triangulate(squares, [4], 2, 'evenodd');
```

Read across the middle from left to right. Each upward edge subtracts one from the winding number and each downward edge adds one.

```text
x                   0         2         6         8
edge direction      ↑         ↑         ↓         ↓
winding        0    │   −1    │   −2    │   −1    │    0
nonzero             ├─────────────────────────────┤
even-odd            ├─────────┤         ├─────────┤
```

At the center the winding is −2. Nonzero fill gives a solid square of area 64. Even-odd fill gives a frame of area 48. Reverse the inner square and the winding returns to zero in the center. Both rules then give a frame.

**Only a change in fill creates a boundary.** In `solid`, crossing the inner square changes the winding but leaves both sides filled. Its four vertices remain in the coordinate array and the mesh can span the square without a seam.

In `frame`, the top of the hole splits a chain just like the notch did. At the bottom the chains meet again. The sweep joins them at their common endpoint.

## Choosing a path through the code

[`triangulate`](src/index.js) tries a direct triangulation for a single contour, then a planar sweep. The crossing sweep takes over if edges cross or if crossing a contour can leave both sides filled, as in the nested squares above.

### A single contour

[`fan.js`](src/fan.js) takes the shorter diagonal of a convex quadrilateral. In a concave one, the diagonal has to meet the inward corner.

For longer rings, checking the turns alone can be misleading. Draw a star by visiting every second vertex of a regular pentagon. Every turn has the same sign, yet the outline crosses itself. The star has two runs of rising edges. A strictly convex ring has just one.

On a convex ring, cutting off alternate corners leaves a smaller convex ring. Repeating this avoids a row of thin triangles radiating from one vertex. Rings of the same size can reuse the same index pattern.

With one inward corner we try a fan from that corner. The rays to successive vertices must turn consistently through less than a full revolution.

### Two fans sharing a diagonal

For 7–16 vertices, one diagonal can sometimes split the outline into two fans. Each side can have at most one inward corner between the endpoints. With four inward corners the diagonal must connect two of them, leaving one on each side. With five, this search stops.

The [search](src/fan.js) tries balanced splits for two or three inward corners. The two arcs must lie strictly on opposite sides of the diagonal. Each fan must pass the ray test and avoid thin triangles. Otherwise we fall back to the sweep.

### A planar sweep

At an ordinary vertex, count the edges that end there in sweep order.

| Ending | Starting | What happens |
|---:|---:|---|
| 0 | 2 | Open a region or split one, as at vertex 5 |
| 1 | 1 | Replace an edge and extend its chain |
| 2 | 0 | Close a region or join two across a closing gap |

When several vertices coincide, [`point`](src/planar.js) handles them together. Two squares touching at a corner can close one region and open another at the same point.

This sweep relies on the active edges staying in order and filled intervals alternating with empty ones. A crossing breaks the first condition. The nested squares under nonzero fill break the second.

### Intersections

A bow tie needs a fifth vertex.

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

Just after vertex 3 the diagonals are neighbors. They cross before either reaches a bottom corner. Vertex 4 closes the upper triangle and opens the lower one.

Edges about to cross must first become neighbors. [`checkCrossing`](src/crossing.js) checks each new neighboring pair and queues any crossing ahead. The sweep takes whichever comes first, the next input vertex or the next crossing.

Where several edges meet, `handlePoint` splits them, sorts the outgoing pieces by direction and updates the winding from left to right. All the pieces share one vertex. If there's already an input vertex there, the sweep uses its index. Otherwise it appends a point to `vertices` and sets any fields beyond x and y to zero.

### Rounding and pending crossings

A rounded intersection can lie slightly off both lines. Using it to compute the next crossing would carry that error forward. The sweep keeps the original endpoints for line tests and discards queued crossings when the edges have split or ceased to be neighbors.

If rounding makes the event order inconsistent, [exact replay](src/precise.js) starts over with the same input order. It uses `BigInt` to settle close comparisons before rounding intersections to binary64. If rounding turns a triangle inside out, replay can try an adjacent representable coordinate and recheck the mesh.

If the mesh still has inverted faces or distinct intersections collapse to one point, the call can return `null`. An empty triangle array means the fill is empty, as with two identical contours under even-odd fill.

## Choosing diagonals

The shorter diagonal can leave a thinner triangle. Try this quadrilateral.

```js
import cdt from 'triangulator/cdt';

const quad = [0, 0,  6, 0,  4, 4,  0, 1];
triangulate(quad).triangles; // [0, 1, 2,  0, 2, 3]
cdt(quad).triangles;         // [1, 2, 3,  1, 3, 0]
```

The ordinary triangulation takes `0–2`. Its squared length is 32, against 37 for `1–3`.

Now draw the circle through 0, 1 and 2. Its center is `(3, 1)` and its squared radius is 10. Vertex 3 lies inside, at squared distance 9. The Delaunay test therefore favors `1–3`. Switching diagonals is an *edge flip*. If all four points lie on the circle, either diagonal works.

For more than 128 vertices, the ordinary planar sweep checks some diagonals as it goes. It remembers only the last triangle in each region, so it can miss a pair if another triangle comes between them.

### Constrained Delaunay triangulation

[`cdt`](src/cdt.js) keeps the boundary of the fill fixed and checks every interior edge. In the [nested squares](#deciding-which-intervals-to-fill), the inner square is fixed in `frame` and disappears in `solid`.

The planar sweep records which triangles share an edge and leaves the diagonals in place until the sweep ends. At vertex 5 of the [notch](#following-the-boundary), diagonal `1–5` still belongs to an unfinished chain. Its second triangle arrives at vertex 4. For crossing contours, CDT pairs edges after resolving the fill.

After a flip, only the four sides of the quadrilateral have a new opposite vertex. Those edges go back on the stack for another check. Once the stack is empty, every unconstrained edge is locally Delaunay. A narrow boundary can still force thin triangles.

### Precision near a tie

For integer coordinates spanning at most 4,096 units per axis, the in-circle calculation fits exactly in binary64. Otherwise an error bound settles most cases. Near a tie, the [predicate](src/cdt.js) recovers rounding errors, then uses `BigInt` if the sign is still uncertain. The answer is exact for the stored coordinates, including any rounded intersections.

## Representation and cost

The sweep sorts indices so the caller's coordinates stay in contour order. Vertex 5 comes third in the notch, so `ORDER[2] = 5` and `RANK[5] = 2`.

- **Up to 128 vertices.** [`orderSmall`](src/planar.js) packs a sort key and the vertex index into 32 bits. If the coordinates don't fit exactly, it sorts by a height prefix and breaks ties using the original coordinates. Distinct points use fixed rows of byte-sized chain indices. Shared points take the general path.
- **Larger inputs.** The sweep sorts integer grid positions a byte at a time when the grid fits in 32 bits. Otherwise it groups vertices by height and sorts within each group. Chains are doubly linked lists in typed arrays.

The links matter for a row of holes. Each hole splits a chain and joins it again. Copying the chain at every split would move the same vertices repeatedly. Instead the sweep duplicates just the vertex at the split and reconnects the chains at the bottom.

The fan check takes linear time. Planar chains use linear space, but walking the active edges can take quadratic time. With crossings, even the number of output vertices can grow quadratically.

## Working with the implementation

To trace the notch, break at the end of `push` in [`fixedWorkspace`](src/planar.js). Compare `chains.subarray(rLo[r], rHi[r])` at vertex 5 with the [chain table](#following-the-boundary).

Synchronous calls share scratch space. Let each finish before starting another. The [worker pool](README.md#batches-in-nodejs) gives each worker its own instance. Keep contours that share a fill in the same job.

Edit [exact replay](../ts/src/precise.ts) in TypeScript. Run `npm run build -w js` to regenerate the JavaScript, then `npm test` to compare both implementations.

[Benchmarks](../benchmarks/README.md) | [Sources](../README.md#sources)
