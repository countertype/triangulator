# Changelog

## WebAssembly 0.0.9

- Faster on rings without holes up to 32 vertices. Loading the coordinates and ordering short rings use SIMD
- Rings of 13–32 vertices with one inward corner now go through the planar sweep, which can change their triangle indices. Convex rings keep the same triangles
- `triangulator.wasm` grew from 161,933 to 162,833 bytes

## WebAssembly 0.0.8

- Added `triangulator-wasm/cdt`, a separate `triangulator-cdt.wasm` binary and a standalone `triangulator-wasm-cdt.js` module. Standard imports load only the original triangulator

## JavaScript 0.0.11 | TypeScript 0.0.10

- JavaScript and TypeScript export `triangulateIndices` for simple outlines with holes. It returns counterclockwise triples referencing the original vertices, or `null` when the planar paths decline. The readable and minified index-only builds omit the crossing sweep
- The JS package includes self-contained ES modules in `dist/` for standard, index-only and constrained Delaunay triangulation. Rolldown minifies these files at build time. The existing package imports and return types are unchanged

## JavaScript 0.0.10 | TypeScript 0.0.9 | Rust 0.0.9 | WebAssembly 0.0.7

- Ambiguous crossings can trigger a second sweep that orders intersections exactly. This fixes incorrect filled areas on some nearly coincident inputs. When distinct events cannot be represented by a valid binary64 mesh, triangulation can now report failure. Check the return value before reading the mesh
- The JS and TS entry points reject invalid contour offsets. Both implementations require `BigInt` support for exact replay
- The sweeps reuse vertex order, keep shared corners together and avoid copying long chains when splitting regions. Triangle order and diagonal choices can change. The public signatures and fill rules are unchanged
- JS and TS share the replay implementation. The standalone JS files refer to the repository [LICENSE](LICENSE). Include it when copying either module
- The WASM module includes the Rust replay code. The raw binary grew from 121,411 to 161,933 bytes

## Rust 0.0.8 | WebAssembly 0.0.6

- The planar sweep can replace a diagonal shared by a thin triangle and its neighbor on inputs above 128 vertices
- The integer radix sort skips unused high bytes and limits the final pass to reachable buckets
- WebAssembly inlines the triangle-cutting loop to reduce the cost of checking diagonals on V8. This increases the binary size

## JavaScript 0.0.9 | TypeScript 0.0.8

- Convex rings are verified in one pass. For rings with 7–16 vertices, the fan test uses the positions of inward corners to find a separating diagonal
- The planar sweep packs both coordinate offsets and the vertex index into one sort key when the offsets fit exactly
- Above 128 vertices, the planar sweep remembers a diagonal in each filled region. This reduces thin triangles and can change the triangle indices returned by ordinary triangulation

## Rust 0.0.7 | WebAssembly 0.0.5

- The planar sweep handles shared corners where one filled region closes and another opens, including constrained Delaunay meshes in Rust
- The crossing sweep reuses vertex order after removing duplicates and short contours
- Small fractional inputs use packed height prefixes in native Rust and height bins in WebAssembly. Both resolve ties with the original coordinates

## JavaScript 0.0.7 | WebAssembly 0.0.4

### WebAssembly

- **The compact build has been removed.** Replace `triangulator-wasm/compact` with `triangulator-wasm` and `triangulator-wasm/triangulator.compact.wasm` with `triangulator-wasm/triangulator.wasm`. The loader and triangulation API are unchanged

### JavaScript

- The JavaScript package includes TypeScript declarations for `triangulator` and `triangulator/cdt` alongside the existing `triangulator/batch` declarations

## JavaScript, TypeScript and Rust 0.0.6 | WebAssembly 0.0.3

### WebAssembly

- For verified convex rings of 5–8 packed xy pairs, the loader returns a fresh array with the known index pattern and skips the copy from WebAssembly memory
- The loader uses native base64 decoding where available and reserves space for one short ring at initialization
- Packed rings of 5–32 vertices share a fan test so V8 can defer compiling the sweeps on convex input

### JavaScript and TypeScript

- `triangulator/cdt` and `triangulator-ts/cdt` compute constrained Delaunay meshes. Both use the same inputs, fill rules and output format as ordinary triangulation
- Node worker pools accept `pool.cdt(jobs)`. The standalone JS build also produces `triangulator-cdt.js`
- The crossing sweep distinguishes nearly coincident edges that diverge from a shared point

### Rust

- `Polygon::cdt`, `Triangulator::cdt_into` and `BatchTriangulator::cdt` compute a constrained Delaunay triangulation of the filled region under either fill rule
- `Polygon::triangulate` and `Triangulator::triangulate_into` use the same `Mesh` output for ordinary triangulation
- CDT handles triangles and simple quadrilaterals directly. Triangle order and the chosen diagonal on cocircular points can differ from the sweep
- The crossing sweep distinguishes nearly coincident edges that diverge from a shared vertex

## JavaScript, TypeScript and Rust 0.0.5 | WebAssembly 0.0.2

- Single contours with 7–12 vertices can split into two fans along a shared diagonal. Rust and both WebAssembly builds use this path for packed xy pairs
- The sweeps keep collinear corners on unfinished chains to prevent T-junctions along aligned boundaries. Triangle counts, diagonals and ordering can change. The API and fill rules are unchanged

## 0.0.1 | WebAssembly

- Initial `triangulator-wasm` package with synchronous default and compact ES modules, TypeScript declarations and a separate loader for both raw binaries

## 0.0.4 | JavaScript, TypeScript and Rust

### Rust

- `BatchTriangulator` processes independent polygons in parallel and returns meshes in input order. A failed polygon yields `None` in its own slot
- Strictly convex rings with 9–128 vertices skip sorting by walking both sides in sweep order
- The planar sweep copies fewer chain entries and writes each incoming vertex once at its final position

### JavaScript and TypeScript

- The crossing sweep reuses split edges to reduce runtime and memory use on self-intersecting contours
- The optional `triangulator/batch` and `triangulator-ts/batch` entry points process independent polygons in parallel on Node.js. Each batch returns meshes in input order

## 0.0.3 | JavaScript, TypeScript and Rust

### Rust

- The crossing sweep reuses split edges and stores each new intersection once, reducing memory use on paths with many crossings
- Queued crossings use the active edges’ positions to skip a search when nearby edges clearly bracket the crossing
- Convex fans compute triangle indices directly without a temporary vertex buffer

### JavaScript and TypeScript

- Convex rings with 5–128 vertices reuse triangle patterns by vertex count. Each call returns its own copy of the indices
- Self-intersecting contours triangulate faster by reusing the event queue and checking neighboring edges directly
- The public API and triangle ordering are unchanged

## 0.0.2 | JavaScript, TypeScript and Rust

- Large polygons with fractional coordinates use height bins to speed up vertex sorting
- The crossing sweep reuses the planar sweep’s vertex order when both process the same vertices
- JavaScript and TypeScript choose shorter diagonals for convex quadrilaterals and improve triangle angles with local edge flips in the large planar sweep

## 0.0.1 | JavaScript, TypeScript and Rust

- Initial release with support for holes, touching contours, overlaps and self-intersections under nonzero and even-odd fill rules
