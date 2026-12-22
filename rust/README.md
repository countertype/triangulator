# triangulator

Triangulate closed contours in Rust with no runtime dependencies. Contours can form holes, touch, overlap or self-intersect

```sh
cargo add triangulator
```

```rust
use triangulator::{triangulate, Rule};

let square = [0., 0., 10., 0., 10., 10., 0., 10.];
let (triangles, added) = triangulate(&square, &[], 2, Rule::NonZero).unwrap();
assert_eq!(triangles.len(), 6);
assert!(added.is_empty());
```

## API

| Use | Triangulation | Constrained Delaunay |
|---|---|---|
| One polygon | `polygon.triangulate()` | `polygon.cdt()` |
| Reuse buffers | `worker.triangulate_into(polygon, &mut mesh)` | `worker.cdt_into(polygon, &mut mesh)` |
| Independent polygons | `batch.triangulate(&polygons)` | `batch.cdt(&polygons)` |

`Polygon` borrows flat coordinates. Each vertex starts with finite x and y coordinates, followed by any extra values up to the stride `dim`. Each entry in `hole_indices` is the first vertex index of an additional contour. Each contour closes automatically

```rust
use triangulator::{Mesh, Polygon, Triangulator};

let data = [0., 0., 10., 0., 10., 10., 0., 10., 2., 2., 2., 8., 8., 8., 8., 2.];
let polygon = Polygon { hole_indices: &[4], ..Polygon::new(&data) };
let mut worker = Triangulator::new();
let mut mesh = Mesh::default();
assert!(worker.cdt_into(polygon, &mut mesh));
assert_eq!(mesh.triangles.len(), 8 * 3);

let bow = Polygon::new(&[0., 0., 4., 4., 0., 4., 4., 0.]);
assert!(worker.triangulate_into(bow, &mut mesh));
assert_eq!(mesh.added, [2., 2.]);
```

One-shot calls return `Option<Mesh>`. Both `_into` methods clear the output buffers and return `true` on success. The original `Triangulator::triangulate` method accepts separate index and intersection buffers

- `mesh.triangles` contains three vertex indices per triangle
- `mesh.added` contains new intersections as xy pairs regardless of the input stride. Their indices start at `data.len() / dim`. Both triangles of the bow tie above use vertex 4

When rounding makes a crossing ambiguous, the sweep can retry with exact event ordering. This costs extra time and memory. Output coordinates are still binary64. If distinct events round to the same position or the retry cannot preserve triangle orientation, the call returns `None` or `false`, depending on the entry point.

### Local diagonal choice

On native targets, the planar sweep for more than 128 vertices remembers one thin triangle at a time. If a later triangle shares its diagonal, the sweep can replace that diagonal when the pair is convex and the in-circle test favors the alternative. The input vertices and boundary stay in place. Most diagonals receive no test

### Constrained Delaunay triangulation

`cdt()` preserves the boundary of the region selected by the fill rule. A contour inside a solid region can disappear under nonzero fill. The method adds vertices at crossings as needed and introduces no other points. It accepts polygon contours rather than an arbitrary list of internal constraints

Triangles and simple quadrilaterals need at most one diagonal. For larger inputs, the planar sweep records the neighboring triangle along each unfinished edge. When contours cross, the full sweep resolves the fill first. Grouping triangle corners by vertex then lets the algorithm pair shared edges in linear time

An interior edge flips only when the opposite vertex lies strictly inside the neighboring triangle’s circumcircle. Cocircular points retain their existing diagonal. When the floating-point sign is uncertain, the test uses exact arithmetic on the stored coordinates. Intersection coordinates themselves are still rounded to `f64`

### Independent polygons

`BatchTriangulator` processes independent polygons in parallel and keeps results in input order.
Pass all contours of a shape together so its holes, overlaps and winding are resolved in one call

```rust
use triangulator::{BatchTriangulator, Polygon, Rule};

let mut batch = BatchTriangulator::new();
let inputs = [
    Polygon::new(&[0., 0., 4., 4., 0., 4., 4., 0.]),
    Polygon {
        data: &[0., 0., 8., 0., 8., 8., 0., 8., 2., 2., 6., 2., 6., 6., 2., 6.],
        hole_indices: &[4],
        dim: 2,
        rule: Rule::EvenOdd,
    },
];
let results = batch.triangulate(&inputs);
assert_eq!(results[0].as_ref().unwrap().added, [2., 2.]);
assert_eq!(results[1].as_ref().unwrap().triangles.len(), 24);
```

Each entry is `Some(Mesh)` on success or `None` if that polygon failed. The returned slice borrows
the batch’s output buffers. Reuse the batch across calls to retain those buffers and each worker’s
workspace. Threads start and join within each call, so small batches may run faster on one thread

`BatchTriangulator::new()` uses the available parallelism. Use `BatchTriangulator::with_threads(n)`
to cap the thread count including the caller. Set it to 1 for serial execution

## Fill rules

- `Rule::NonZero` (default) fills regions where the total winding is nonzero. Opposite windings cancel
- `Rule::EvenOdd` toggles the fill each time a ray crosses a contour, regardless of direction

In the square example, the contours wind in opposite directions, so both rules leave a hole. Reverse the inner contour and only `Rule::EvenOdd` leaves a hole

[Algorithm](https://github.com/countertype/triangulator#the-algorithm) · [Sources](https://github.com/countertype/triangulator#sources)

## Speed

Rust 0.0.9 triangulated 119,680 map polygons in 47.265 ms on one thread with reusable buffers (rustc 1.92.0, Apple M2 Max).

[Benchmarks and comparisons](https://github.com/countertype/triangulator/blob/main/benchmarks/README.md#rust)

## Correctness checks

From `rust/`, run

```sh
cargo test
node ../fixtures/export-cases.mjs
cargo run --example check        # check areas with and without CDT under both rules
cargo run --example check_ring   # check simplicity and area on 2,000,000 rings
```

The [CDT regression suite](tests/fixtures/README.md) includes polygon and point-set cases adapted from Poly2Tri, cdt2d, Delaunator, Clipper2 and Earcut. Run it separately with `cargo test --test cdt`

Run both examples in a debug build to enable bounds checks in the sweep

## License

The library uses the [MIT license](LICENSE). The [test fixtures](tests/fixtures/README.md) retain their upstream licenses
