import cdt, {cdt as namedCdt} from 'triangulator-wasm/cdt';
import triangulate, {triangulate as named, type Triangulation, type FillRule} from 'triangulator-wasm';
import {createTriangulator, type Triangulator} from 'triangulator-wasm/loader';

const coords = new Float32Array([0, 0, 1, 0, 0, 1]);
const refine: Triangulator = namedCdt;
const refined: Triangulation<Float32Array> | null = cdt(coords);
const rule: FillRule = 'evenodd';
const result: Triangulation<Float32Array> | null = named(coords, new Uint32Array(), 2, rule);
if (result) {
    const vertices: Float32Array | Float64Array = result.vertices;
    const indices: number[] = result.triangles;
}
triangulate([0, 0, 1, 0, 0, 1] as const, null);
const run: Triangulator = createTriangulator(new Uint8Array());
// @ts-expect-error A declined input returns null
triangulate(coords).triangles;
// @ts-expect-error Unknown fill rule
triangulate(coords, [], 2, 'odd');
// @ts-expect-error Coordinates must be numeric
run(['0', '1']);
