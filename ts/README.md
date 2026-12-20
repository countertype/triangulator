# triangulator-ts

A standalone TypeScript implementation of polygon triangulation, with no runtime dependencies.
Contours can touch, overlap or cross themselves. The package ships ES modules and TypeScript
declarations

```sh
npm install triangulator-ts
```

```ts
import triangulate, {type FillRule} from 'triangulator-ts';

const points = new Float64Array([
    0, 0, 10, 0, 10, 10, 0, 10, // outline
    2, 2, 2, 8, 8, 8, 8, 2      // hole, opposite winding
]);
const rule: FillRule = 'nonzero';
const mesh = triangulate(points, [4], 2, rule);

if (mesh) {
    const {triangles, vertices} = mesh;
    // Each triple contains vertex indices. Read the first triangle's x coordinates
    const xs = triangles.slice(0, 3).map(i => vertices[2 * i]);
}
```

## API

```ts
triangulate(data, holeIndices?, dim = 2, rule = 'nonzero')
```

- `data` is a flat numeric array, readonly array or typed array. Each vertex starts with x and y
- `holeIndices` gives the vertex index where each subsequent contour starts. Omit it or pass
  `null` for one contour. The last vertex of each contour connects back to its first
- `dim` is the number of coordinates per vertex. Only x and y determine the geometry
- `rule` accepts `'nonzero'` (default) or `'evenodd'`

The default and named `triangulate` exports are the same function. The result type is
`Triangulation<T> | null`, where `T` is the input coordinate container. Check for `null` before
reading the result. The package also exports the types `NumericArray` and `FillRule`

Always index the returned `vertices` using `triangles`. If no new points are needed,
`vertices` is the original input. Otherwise it is a `Float64Array` with the input followed by
new intersection points. Extra coordinates of new points are zero

```ts
const bow = triangulate([0, 0, 4, 4, 0, 4, 4, 0]);
// Both triangles use vertex 4, the intersection at (2, 2)
```

Scratch storage is reused across calls. Calls must finish before the next starts

## Fill rules

- `'nonzero'` (default) fills regions where the total winding is nonzero. Opposite windings cancel
- `'evenodd'` toggles the fill each time a ray crosses a contour, regardless of direction

In the square example, the contours wind in opposite directions, so both rules leave a hole. Reverse the inner contour and only `'evenodd'` leaves a hole

[Algorithm](https://github.com/countertype/triangulator#the-algorithm) · [Sources](https://github.com/countertype/triangulator#sources)

## Development

From the monorepo root, run

```sh
npm ci
npm test -w ts
npm pack -w ts --dry-run
```

`npm run build -w ts` compiles the strict TypeScript sources in `src/` to `dist/` with declarations
and source maps. Tests exercise the package exports, type inference, fill rules, crossings,
shared vertices and the switch between fixed and growable storage. Seeded random cases are
checked against an independent area calculation. Run `npm test` at the root to also compare meshes with JavaScript on the shared fixtures

## License

MIT. See [LICENSE](LICENSE)
