import triangulate, {triangulateIndices, triangulate as named, type FillRule, type Triangulation} from 'triangulator';
import cdt, {cdt as constrained} from 'triangulator/cdt';
import {BatchTriangulator, type Mesh} from 'triangulator/batch';

const points = new Float32Array([0, 0, 2, 0, 0, 2]);
const faces: number[] | null = triangulateIndices(points, new Uint32Array(), 2);
// @ts-expect-error The index-only function has no fill-rule argument
triangulateIndices(points, null, 2, 'nonzero');
const rule: FillRule = 'evenodd';
for (const run of [triangulate, named, cdt, constrained]) {
    const mesh: Triangulation<typeof points> | null = run(points, null, 2, rule);
    // @ts-expect-error Both entry points require a supported fill rule
    run(points, [], 2, 'odd');
}

const pool = new BatchTriangulator(1);
const batch = await pool.cdt([{vertices: points, rule}]);
const mesh: Mesh | null = batch.get(0);
// @ts-expect-error A worker can return null for an invalid polygon
batch.get(0).triangles;
await pool.close();
