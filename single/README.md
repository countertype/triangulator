# Standalone JavaScript

Copy either ES module into your project. Each file includes its own implementation and MIT license, with no imports or build step

| File | Use |
|---|---|
| [triangulator.js](triangulator.js) | Triangulate the filled region of one or more contours |
| [triangulator-cdt.js](triangulator-cdt.js) | Choose constrained Delaunay diagonals within the same region |

```js
import triangulate from './triangulator.js';

const outline = [0, 0, 4, 4, 0, 4, 4, 0];
const mesh = triangulate(outline);
```

The outline crosses at `(2, 2)`. Both triangles use the new point at index 4, so read coordinates from `mesh.vertices`. Each group of three indices in `mesh.triangles` describes one triangle

For constrained Delaunay triangulation, change the import to `import triangulate from './triangulator-cdt.js'`. Both modules accept the same [arguments and fill rules](../js/README.md#api) and return `null` on failure

To keep a copy tied to a particular revision, open the file on GitHub and press `y` to get a permalink

## Updating the files

Edit the sources in `js/src/` or [the generator](../js/scripts/build-single.mjs), then run these commands from the repository root after `npm ci`

```sh
npm run build -w js
npm test -w js
```

Commit both generated files with the source changes. The tests rebuild them in `js/dist/` and check that the copies here match
