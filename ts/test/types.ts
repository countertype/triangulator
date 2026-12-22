import triangulate, {triangulateIndices, triangulate as named} from 'triangulator-ts';
import type {FillRule, NumericArray, Triangulation} from 'triangulator-ts';

const points = new Float32Array([0, 0, 1, 0, 0, 1]);
const faces: number[] | null = triangulateIndices(points, new Uint32Array(), 2);
// @ts-expect-error The index-only function has no fill-rule argument
triangulateIndices(points, null, 2, 'nonzero');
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

import cdt, {cdt as constrained} from 'triangulator-ts/cdt';
const refined: Triangulation<typeof frozen> | null = cdt(frozen, null);
const typed: Triangulation<Float32Array> | null = constrained(points, [], 2, rule);
// @ts-expect-error Unknown fill rules are rejected
cdt(points, [], 2, 'odd');

import {BatchTriangulator, type Polygon, type Mesh} from 'triangulator-ts/batch';
const batchInput: Polygon = {vertices: points, rule: 'evenodd'};
const pool = new BatchTriangulator(2);
const results = await pool.triangulate([batchInput]);
const mesh: Mesh | null = results.get(0);
if (mesh) {
    const indices: Uint32Array = mesh.triangles;
    const vertices: Float64Array = mesh.vertices;
}
const refinedBatch = await pool.cdt([batchInput]);
await pool.close();
