import triangulate, {triangulate as named} from 'triangulator-ts';
import type {FillRule, NumericArray, Triangulation} from 'triangulator-ts';

const points = new Float32Array([0, 0, 1, 0, 0, 1]);
const rule: FillRule = 'evenodd';
const result: Triangulation<typeof points> | null = named(points, new Uint32Array(), 2, rule);
if (result) {
    const vertices: Float32Array | Float64Array = result.vertices;
    const indices: number[] = result.triangles;
    const x: number = vertices[indices[0] * 2];
}

const frozen = [0, 0, 1, 0, 0, 1] as const satisfies NumericArray;
const readonlyResult: Triangulation<typeof frozen> | null = triangulate(frozen, null);
triangulate([0, 0, 1, 0, 0, 1]);

// @ts-expect-error A failed triangulation must be handled
triangulate(points).triangles;
// @ts-expect-error Arbitrary strings are not fill rules
triangulate(points, [], 2, 'odd');
// @ts-expect-error Only numeric coordinates are accepted
triangulate(['0', '1']);
