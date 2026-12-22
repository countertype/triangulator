# triangulator

Triangulate polygons with holes, shared vertices, overlaps and self-intersections in Rust. No runtime dependencies.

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

`Polygon` borrows flat coordinates. Each vertex starts with finite x and y, followed by any extra fields up to the stride `dim`. Each entry in `hole_indices` starts another contour at the given vertex index. Contours close automatically.

![The outline starts at vertex 0 and the hole at vertex 4. Eight triangles fill the frame.](https://raw.githubusercontent.com/countertype/triangulator/4231fc341a6c7ae95d2f7c41141589c7229bc441/docs/figures/hole.svg)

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

`polygon.triangulate()` and `polygon.cdt()` return `Option<Mesh>`. Both `_into` methods clear the output buffers and return `true` on success. `Triangulator::triangulate` also accepts separate index and intersection buffers.

- `mesh.triangles` holds three indices per triangle.
- `mesh.added` holds new intersections as xy pairs regardless of stride. Their indices start at `data.len() / dim`. Both triangles in the bow tie use vertex 4.

The sweep can retry ambiguous crossings with exact event ordering. The output still uses `f64`. If rounding collapses distinct points or inverts a triangle, the call can fail with `None` or `false`.

## Fill rules

`Rule::NonZero` (default) fills wherever the winding number is nonzero. Wind a hole opposite to its outline. `Rule::EvenOdd` toggles the fill at each crossing, so either direction works.

## Constrained Delaunay triangulation

The ordinary sweep checks selected diagonals on larger inputs. Use `cdt()` to [check all interior edges](https://github.com/countertype/triangulator/blob/main/docs/README.md#constrained-delaunay-triangulation). Only the boundary of the fill is constrained. Crossings can add vertices. Cocircular points keep their existing diagonal.

## Independent polygons

`BatchTriangulator` processes polygons in parallel. Keep all contours of a polygon together.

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

The returned slice borrows the batch’s buffers. Entries follow input order, with `None` for failed polygons. Reuse the batch to retain worker storage. Threads start and join on each call.

`BatchTriangulator::new()` uses the available parallelism. `BatchTriangulator::with_threads(n)` caps the count including the caller. Use 1 for serial execution.

## Speed

Rust 0.0.9 triangulated 119,680 map polygons in 47.265 ms on one thread with reusable buffers (rustc 1.92.0, Apple M2 Max).

[Illustrated guide](https://github.com/countertype/triangulator/blob/main/docs/README.md) | [Benchmarks and comparisons](https://github.com/countertype/triangulator/blob/main/benchmarks/README.md#rust)

## Correctness checks

Run `cargo test` from `rust/` or `cargo test --test cdt` for the [CDT fixtures](tests/fixtures/README.md) alone. See [contributing](https://github.com/countertype/triangulator/blob/main/CONTRIBUTING.md#rust) for the larger geometry checks.

## License

The library uses the [MIT license](LICENSE). The [test fixtures](tests/fixtures/README.md) retain their upstream licenses.
