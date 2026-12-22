# Shared test data

`index.mjs` loads 61 named cases and 119,680 polygons decoded from vector tiles. It also
generates reproducible random contours. The seed and draw order are shared by the checks,
benchmarks and exporter

The [Earcut](https://github.com/mapbox/earcut) snapshot in `earcut/` includes the published
3.2.5 JavaScript implementation, tile data and decoder, fixture names and polygon files.
It is used only for testing and benchmarking. See the [ISC notice](earcut/LICENSE)

- `npm test` compares JS and compiled TS indices and coordinates exactly under each fill rule. For CDT it also checks the standalone module and uses independent adaptive predicates to verify orientation and local edge legality
- [Crossing regression cases](check-events.mjs) check filled area, original vertex indices, extra coordinates, dense intersections and failures caused by rounding. The web suites run these checks on the package and standalone entry points. Rust has corresponding cases in [its API tests](../rust/tests/api.rs).
- `topology.mjs` checks that each boundary segment occurs once and each interior edge twice. It covers aligned holes, a self-intersection and the 117,338 tile polygons with distinct input coordinates. Repeated coordinates can have multiple valid vertex indices, so those tiles retain the area and parity checks
- `npm run fixtures` writes `rust/tiles.bin` and `rust/cases.bin` for the native examples.
  These files are generated locally and ignored by Git
- Rust checks the filled area, allowing different valid triangulations. Tile areas come from
  the outline minus its holes. For regression and random cases, `areas.mjs` integrates filled
  widths between successive event heights. Above 3,000 vertices the exporter uses the JS
  result as a practical reference

For the Skia comparison, run `node fixtures/export-cases.mjs 30000 --f32` from the repository root. This rounds each coordinate to the nearest single-precision value before computing reference areas. The files in `rust/target/skia/` use the same binary format as the native fixtures and leave the original files intact

The [native CDT fixtures](../rust/tests/fixtures/README.md) include upstream regression data and canonical triangle sets. Run `node fixtures/check-cdt.mjs` from the root after `npm ci` to check the reference meshes against cdt2d and Delaunator
