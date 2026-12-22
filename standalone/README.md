# Standalone ES modules

Copy the module you need and the [MIT license](../LICENSE) into your project. Each module runs without dependencies or a build step.

| File | Use |
|---|---|
| [triangulator.js](triangulator.js) · [minified](triangulator.min.js) | Triangulate the filled region of one or more contours |
| [triangulator-indices.js](triangulator-indices.js) · [minified](triangulator-indices.min.js) | Return counterclockwise indices into an existing vertex buffer |
| [triangulator-cdt.js](triangulator-cdt.js) · [minified](triangulator-cdt.min.js) | Choose constrained Delaunay diagonals within the same region |
| [triangulator-wasm.js](triangulator-wasm.js) | Run the Rust triangulator using the embedded WebAssembly binary |

```js
import triangulate from './triangulator.js';

const outline = [0, 0, 4, 4, 0, 4, 4, 0];
const mesh = triangulate(outline);
```

The outline crosses at `(2, 2)`. Both triangles use the new point at index 4, so read coordinates from `mesh.vertices`. Each group of three indices in `mesh.triangles` describes one triangle

The minified files have the same default and named exports as their readable counterparts. The standard, CDT and WASM modules accept the same [arguments and fill rules](../js/README.md#api). They can choose different valid diagonals.

The [index-only module](../js/README.md#index-only-triangulation) exports `triangulateIndices` as both the default and a named export. It uses the planar paths only and requires no `BigInt`. It returns a flat index array or `null`.

The [WebAssembly module](../wasm/README.md) initializes synchronously on import. It requires WebAssembly SIMD and permission to compile WebAssembly. There is no separate file to fetch

To keep a copy tied to a particular revision, open the file on GitHub and press `y` to get a permalink

## Updating the files

Run the commands for the implementation you changed from the repository root after `npm ci`

For the [JavaScript modules](../js/scripts/build-single.mjs), edit `js/src/` or [the exact replay source](../ts/src/precise.ts). The build regenerates `js/src/precise.js` and uses Rolldown to minify each standalone JS module independently. The standard and CDT modules require a runtime with `BigInt` support.

```sh
npm run build -w js
npm test -w js
```

For the [WebAssembly module](../wasm/build.mjs) edit the Rust sources or the loader in `wasm/index.js` and run

```sh
rustup target add wasm32-unknown-unknown
npm run build:wasm
npm run test:wasm
```

Commit the regenerated files with the source changes. The JavaScript tests compare the files byte for byte. Rust toolchains can produce different binaries, so the WebAssembly tests compare meshes instead
