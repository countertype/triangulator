# Benchmarks

## Sweep order

Run `node benchmarks/bench-paths.mjs` to time sampled figure eights, large tile polygons scaled to floating-point coordinates and the original tile fixture. The figure eights have one crossing and exercise the transition from the planar sweep to the crossing sweep

Pass a previous module as the last argument to compare two versions, for example `node benchmarks/bench-paths.mjs ../previous/js/src/index.js`. The benchmark alternates execution order, warms up for four rounds and reports the median of the next 17 rounds. Negative changes indicate less elapsed time

For Rust, run `npm run fixtures` from the repository root, then `cargo run --release --example bench_paths` from `rust/`. This measures the same four workloads with a reusable triangulator and output buffers

## Triangle quality

Run `node benchmarks/quality.mjs` to measure the smallest angle in each output triangle across the tile fixture. Each triangle contributes equally to the mean and to the percentages below 1° and 5°. The first two rows highlight the input sizes affected by diagonal selection. The last row includes all sizes

## Browser

Run `npm run bench:browser` from the repository root and open
`benchmarks/earcut-vs-triangulator.html` in a browser. The generated file includes both implementations,
their licenses and the map fixture. You can copy it to another computer and run it offline.
The offline page runs locally without starting a worker or requesting any files. It yields to
the browser between batches. Rebuild after editing either library. Git ignores the generated file

Choose the README sample, all eligible single rings in the “other” group, or the full tile fixture.
The browser alternates execution order, batches short runs and reports the median time per group.
The ratio is Earcut time divided by Triangulator time.
Area and index checks run before timing. The mesh viewer includes crossing examples outside the timed sets

The first example tessellates a sampled SVG letter **e**. Blue squares mark its original
anchors and purple circles and lines show its Bézier handles. Intermediate curve samples
and computed intersections appear only as part of the mesh lines. For polygon examples,
**Input points** toggles the original vertices. **Nonzero** and **Even-odd** control the native
SVG fill and clip the mesh lines to the filled region. Clear **Show mesh** for the solid fill alone.
Re-enable it to restore the outline, triangle edges and selected point layers.
Area checks use the unclipped triangles. The timed runs use Triangulator’s default nonzero rule

For development, serve the repository root over HTTP and open `/benchmarks/browser/` to load the
source modules directly. This HTTP version runs the same benchmark steps in a module worker

## Command line

Run from the repository root after `npm ci`. The comparison libraries are development dependencies

| Command | Workload |
| --- | --- |
| `npm run bench` | JavaScript libraries on four groups of 1,000 polygons |
| `npm run bench:crossing` | JS and libtess-ts on 20,000 random contours under each rule |
| `node benchmarks/bench-vs-earcut.mjs` | JS and Earcut on the full tile fixture |
| `node benchmarks/bench-sweeps.mjs` | JS sweep selection, fallback counts and timings |
| `npm run bench:rust` | Rust and the earcut crate on the full tile fixture |

For measurements and additional native comparisons, see the [JS](../js/README.md#speed)
and [Rust](../rust/README.md#speed) documentation. The TypeScript package uses the same
algorithm as JS. Compare their outputs with `npm test` before comparing speed
