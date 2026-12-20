# triangulator

Polygon tessellation for JavaScript, TypeScript and Rust. Triangulator handles holes, shared vertices, overlaps and self-intersections. Choose nonzero or even-odd fill to determine which regions to triangulate

| Implementation | Package | Documentation |
| --- | --- | --- |
| JavaScript | [`triangulator`](https://www.npmjs.com/package/triangulator) [![triangulator on npm](https://img.shields.io/npm/v/triangulator.svg?label=npm)](https://www.npmjs.com/package/triangulator) | [API and JS benchmarks](js/README.md) |
| TypeScript | [`triangulator-ts`](https://www.npmjs.com/package/triangulator-ts) [![triangulator-ts on npm](https://img.shields.io/npm/v/triangulator-ts.svg?label=npm)](https://www.npmjs.com/package/triangulator-ts) | [Typed API and declarations](ts/README.md) |
| Rust | [`triangulator`](https://crates.io/crates/triangulator) [![triangulator on crates.io](https://img.shields.io/crates/v/triangulator.svg?label=crates.io)](https://crates.io/crates/triangulator) | [API and native benchmarks](rust/README.md) |

Each package has its own version and release process. All three have zero runtime dependencies

## The algorithm

A contour is closed implicitly. The default fill is according to nonzero winding (used by variable fonts). Optionally, even-odd fill alternates between outside and inside each time a ray crosses a boundary. For a square inside another square, opposite windings give a hole under both rules. With matching windings only even-odd makes a hole

The algorithm has three parts:

1. Fan: a direct test can triangulate a simple contour with at most one reflex vertex
2. Planar sweep: process points in coordinate order. Each filled interval between active edges carries a chain of pending vertices. As a vertex extends a chain, the sweep cuts off newly convex corners. It also checks edge order and handles coincident vertices together
3. Crossing sweep: if those checks fail, the general sweep finds intersections, splits edges and tracks winding. An intersection can reuse a vertex already in the input

For example, the contour `(0,0) → (4,4) → (0,4) → (4,0)` crosses at `(2,2)`. Both triangles use the new point at index 4. JS and TS return an extended coordinate array. Rust writes the extra coordinates to a separate buffer. See the [implementation notes](js/SPEED.md) for details

## Development

Use Node.js 22 or newer, npm and a recent stable Rust toolchain. Run from the repository root

```sh
npm ci
npm run build       # optional standalone JS module and compiled TypeScript
npm test            # JS and TS tests, then exact mesh comparisons
npm run test:rust   # export fixtures, run Cargo tests and the geometry checks
npm run test:all    # both suites
```

JavaScript can be imported directly from `js/src/index.js`. The generated files in `js/single/` and `ts/dist/` stay local. For Rust alone, `cargo test --manifest-path rust/Cargo.toml` needs no Node setup

[Shared fixtures](fixtures/README.md) supply the same tile polygons, regression cases and seeded random contours to all three implementations. [Benchmarks](benchmarks/README.md) describe the workloads and commands

Run `npm run bench:browser` to build the [offline browser benchmark](benchmarks/README.md#browser) with side-by-side meshes

## Packaging

```sh
npm pack -w js
npm pack -w ts
cargo package --manifest-path rust/Cargo.toml
```

The root is private. Each command builds one distribution without publishing it

## License

[MIT](LICENSE). The [third-party fixtures and benchmark code](fixtures/README.md) retain their ISC license
