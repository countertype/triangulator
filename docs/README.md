# How triangulator works

[JavaScript](../js/README.md) | [TypeScript](../ts/README.md) | [Rust](../rust/README.md) | [WebAssembly](../wasm/README.md)

All four packages use the same geometric ideas. The examples use JavaScript. Triangle order and diagonal choices can vary.

`triangulator` tries [fans](#a-single-contour) first. When the shape needs a sweep, imagine sliding a ruler down the page. Its edge is the *scanline*.

## A polygon with a notch

Watch where the ruler crosses the shape. Above the notch there's one continuous strip. Below it there are two.

![The scanline covers the full width at y = 1. At y = 3 it crosses two separate legs.](figures/scanline.svg)

The numbers label vertices in the input. Each grid step is one unit. Here y increases down the page.

```js
import triangulate from 'triangulator';

const outline = [
    0, 0,  6, 0,  6, 5,  4, 5,
    4, 2,  2, 2,  2, 5,  0, 5
];
const mesh = triangulate(outline);
```

The outline goes from 4 to 5 across the notch. The sweep gets to 5 first because it reads each row from left to right.

### Following the boundary

Each strip has a *chain* of corners waiting to be joined. At the top there's just one chain, `[0, 1]`. When the scanline reaches 5, a diagonal from 1 to 5 splits the region in two.

Read across each row. The number marks the vertex just visited. Orange shows the new triangle. Blue triangles are already in place.

![Vertices 5 and 4 cut two triangles above the notch. Vertices 7 and 6 finish the left leg, then 3 and 2 finish the right.](figures/six-triangles.svg)

Notice the two white wedges above the notch after step two. The triangles at 7 and 3 reach back up to fill them.

### When a corner can be removed

Add `v` to the right end of a chain. On the left we can cut off `b` and join `a` to `v`. On the right the chain bends inward, so `b` stays.

![A convex corner closes a triangle along the blue diagonal. An inward corner stays on the chain.](figures/corner.svg)

The sweep checks the turn using twice the signed area.

```text
(b.x − a.x)(v.y − b.y) − (b.y − a.y)(v.x − b.x)
```

At the right end, a positive result cuts off the triangle. At the left end the sign reverses. At zero we keep the middle point because another triangle may need it.

## Deciding which intervals to fill

Two clockwise squares wind twice around their overlap, just like the [crossbar of the *e*](../README.md#fill-rules). Nonzero fills it. Even-odd leaves a gap.

![The two squares form a single mesh under nonzero fill. Even-odd leaves the overlap empty.](figures/overlap.svg)

Reverse one square and the windings cancel. Both rules now leave a gap.

### Nested contours

Think of an island in a lake. Walk toward the center. With even-odd fill, every shoreline switches between land and water.

![Three clockwise squares. Nonzero fills the whole square. Even-odd leaves an empty band around a filled island.](figures/nested.svg)

All three squares wind the same way, so nonzero fills the whole shape. Reverse just the middle square and both rules give you the island.

```js
const squares = [
    0, 0,  10, 0,  10, 10,  0, 10,
    2, 2,   8, 2,   8,  8,  2,  8,
    4, 4,   6, 4,   6,  6,  4,  6
];
const solid = triangulate(squares, [4, 8], 2, 'nonzero');
const island = triangulate(squares, [4, 8], 2, 'evenodd');
```

`[4, 8]` marks the start of each additional contour. The fill rule decides which ones become holes.

## Choosing a path through the code

A single contour can take a shortcut through a fan. The planar sweep handles holes and shared corners. Only the crossing sweep can add vertices.

### A single contour

The direct path takes the shorter diagonal of a convex quadrilateral. In a concave one, the diagonal has to meet the inward corner.

Connect every second corner of a pentagon and you get a star. Both outlines turn the same way at every corner.

![The pentagon has one continuous uphill run. The star has two separate uphill runs.](figures/turns.svg)

Follow the arrows and count the uphill stretches in orange. A strictly convex ring has one. The star has two.

### Two fans sharing a diagonal

Think of a folding fan. Every rib meets at the hinge. An inward corner can act as that hinge if it can see the whole outline.

![One fan radiates from the inward corner. A diagonal through the second polygon separates two fans with different hinges.](figures/fans.svg)

For short contours, the algorithm can try a split along a diagonal. Each half must stay on its own side of the diagonal and admit a fan. If the split would leave thin triangles, the sweep takes over.

### A planar sweep

At an ordinary vertex, count the edges that end there in sweep order.

| Ending | Starting | What happens |
|---:|---:|---|
| 0 | 2 | Open a region or split one, as at vertex 5 |
| 1 | 1 | Replace an edge and extend its chain |
| 2 | 0 | Close a region or join two across a closing gap |

When several vertices coincide, the sweep handles them together. Two squares touching at a corner can close one region and open another at the same point.

This sweep relies on the active edges staying in order and filled intervals alternating with empty ones. A crossing breaks the first condition. The nested squares under nonzero fill break the second.

### Intersections

The bow tie has four input corners. Where the diagonals cross, the sweep closes one triangle and opens the other. Both use the same new vertex at `(2, 2)`.

![The bow tie crosses at vertex 4, shared by both triangles.](figures/bow-tie.svg)

```js
const bow = triangulate([0, 0, 4, 4, 0, 4, 4, 0]);
// bow.triangles = [0, 3, 4, 2, 4, 1]
// bow.vertices  = Float64Array [0, 0, 4, 4, 0, 4, 4, 0, 2, 2]
```

Edges must become neighbors before they cross. The sweep queues crossings between neighboring edges. The next event is the earliest crossing or input vertex.

Where several edges meet, the sweep sorts the outgoing pieces by direction and updates the winding from left to right. It reuses an existing vertex when possible. Otherwise it adds a point.

JS, TS and WASM append new points to `vertices`, with zeros beyond x and y. Rust returns new xy pairs separately in `Mesh::added`. In every case the new indices start after the input vertices.

### Rounding and pending crossings

A rounded crossing can fall slightly off both lines. To keep that error from spreading, the sweep uses the original endpoints for later line tests.

If rounding makes the order ambiguous, the sweep can retry with exact comparisons. The final coordinates still have to fit in binary64.

An empty triangle array means the fill is empty. Failure returns `null` in JS, TS and WASM, or `None` or `false` in Rust, depending on the API.

## Choosing diagonals

The shorter diagonal can leave a thinner triangle. Look at vertex 3. It falls just inside the circle through 0, 1 and 2.

![The circle through vertices 0, 1 and 2 contains vertex 3. Flipping diagonal 0–2 to 1–3 keeps the outline intact.](figures/flip.svg)

The Delaunay test therefore favors `1–3`. Switching diagonals is an *edge flip*. If all four points lie on the circle, either diagonal works.

```js
import cdt from 'triangulator/cdt';

const quad = [0, 0,  6, 0,  4, 4,  0, 1];
triangulate(quad).triangles; // [0, 1, 2,  0, 2, 3]
cdt(quad).triangles;         // [1, 2, 3,  1, 3, 0]
```

The ordinary sweep checks selected diagonals on larger inputs. It can miss a pair if another triangle comes between them.

### Constrained Delaunay triangulation

The JS, TS and Rust packages offer constrained Delaunay triangulation (CDT). It checks every interior edge and keeps the boundary of the fill fixed. In the [island example](#nested-contours), all three squares are constraints in `island`. Only the outer one remains in `solid`.

The sweep records neighboring triangles as it goes. Flips wait until the chains are finished. After a flip, only the four sides of the quadrilateral need another check.

### Precision near a tie

When four points almost share a circle, the in-circle test can fall back to exact arithmetic. It uses the stored coordinates, so intersections may already have rounded.

## Representation and cost

The sweep sorts vertex indices, leaving the input in contour order. For up to 128 vertices, the sweep can use fixed storage and compact sort keys. Ties are resolved with the original coordinates.

Larger inputs and shared corners use linked chains. Picture a row of holes. Each one splits a chain at the top and joins it again at the bottom. Relinking the chain saves copying the same vertices over and over.

The fan check takes linear time. Planar chains use linear space, but walking the active edges can take quadratic time. With crossings, even the output can grow quadratically.

## Working with the implementation

| Step | JavaScript | TypeScript | Rust and WASM |
|---|---|---|---|
| Fans | [fan.js](../js/src/fan.js) | [fan.ts](../ts/src/fan.ts) | [fan.rs](../rust/src/fan.rs) |
| Planar sweep | [planar.js](../js/src/planar.js) | [planar.ts](../ts/src/planar.ts) | [planar.rs](../rust/src/planar.rs) |
| Crossings | [crossing.js](../js/src/crossing.js) | [crossing.ts](../ts/src/crossing.ts) | [crossing](../rust/src/crossing/mod.rs) |
| Exact replay | [precise.js](../js/src/precise.js) | [precise.ts](../ts/src/precise.ts) | [precise.rs](../rust/src/crossing/precise.rs) |

For CDT, see [cdt.js](../js/src/cdt.js), [cdt.ts](../ts/src/cdt.ts) and [cdt.rs](../rust/src/cdt.rs). The WASM package uses the Rust core and exposes standard triangulation only.

[Build and test](../CONTRIBUTING.md) | [Benchmarks](../benchmarks/README.md) | [Sources](../README.md#sources)
