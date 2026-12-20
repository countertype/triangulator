import triangulate, {triangulate as named, type Triangulation, type FillRule} from 'triangulator-wasm';
import compact from 'triangulator-wasm/compact';
import {createTriangulator, type Triangulator} from 'triangulator-wasm/loader';

const coords = new Float32Array([0, 0, 1, 0, 0, 1]);
const rule: FillRule = 'evenodd';
const result: Triangulation<Float32Array> | null = named(coords, new Uint32Array(), 2, rule);
if (result) {
    const vertices: Float32Array | Float64Array = result.vertices;
    const indices: number[] = result.triangles;
}
compact([0, 0, 1, 0, 0, 1] as const, null);
const run: Triangulator = createTriangulator(new Uint8Array());
// @ts-expect-error A declined input returns null
triangulate(coords).triangles;
// @ts-expect-error Unknown fill rule
compact(coords, [], 2, 'odd');
// @ts-expect-error Coordinates must be numeric
run(['0', '1']);
