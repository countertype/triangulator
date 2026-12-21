// Use an independent adaptive predicate implementation to verify the output.
// The sweep's own neighbor links are deliberately unavailable to this check
import assert from 'node:assert/strict';
import {incircle, orient2d} from 'robust-predicates';
import {readFileSync} from 'node:fs';
import {checkTopology} from './topology.mjs';
import {trianglesArea} from './areas.mjs';

export function checkLegal({vertices: v, triangles: t}, label) {
    const edges = new Map(), n = v.length / 2;
    assert.equal(t.length % 3, 0, label);
    for (let i = 0; i < t.length; i += 3) {
        let a = t[i], b = t[i + 1], c = t[i + 2];
        assert.ok(orient2d(v[2*a], v[2*a+1], v[2*b], v[2*b+1], v[2*c], v[2*c+1]) < 0, label);
        for (let k = 0; k < 3; k++) {
            assert.ok(Number.isInteger(a) && a >= 0 && a < n, label);
            assert.ok(!edges.has(a*n + b), label);
            const d = edges.get(b*n + a);
            if (d !== undefined) {
                assert.ok(incircle(v[2*a], v[2*a+1], v[2*b], v[2*b+1],
                    v[2*c], v[2*c+1], v[2*d], v[2*d+1]) <= 0, label);
            }
            edges.set(a*n + b, c);
            [a, b, c] = [b, c, a];
        }
    }
}

export function checkCdt(cdt) {
    checkTopology(cdt);
    const square = Object.freeze([0, 0, 8, 0, 8, 8, 0, 8]);
    for (const dim of [0, 1, 1.5, 3, NaN]) assert.equal(cdt(square, [], dim), null);
    for (const holes of [[-1], [NaN], [5], [2, 1]]) assert.equal(cdt(square, holes), null);
    assert.equal(cdt([]), null);
    assert.equal(cdt([0, 0, 1, 0, Infinity, 1]), null);
    const saved = cdt(square);
    assert.equal(saved.vertices, square);
    const indices = saved.triangles.slice();

    // Two contours with the same winding constrain different boundaries
    // under the two rules. Alternate these calls on the same scratch space
    const nested = Float64Array.from([...square, 2, 2, 6, 2, 6, 6, 2, 6]);
    for (const rule of ['nonzero', 'evenodd', 'nonzero']) {
        const mesh = cdt(nested, new Uint32Array([4]), 2, rule);
        assert.equal(trianglesArea(mesh), rule === 'evenodd' ? 48 : 64);
        checkLegal(mesh, rule);
    }

    const bow = new Float32Array([0, 0, 7, 4, 4, 8, 0, 4, 9, 4, 0, 10]);
    const split = cdt(bow, null, 3);
    assert.deepEqual([...split.vertices], [...bow, 2, 2, 0]);
    assert.equal(split.triangles.filter(i => i === 4).length, 2);
    const thin = [-1, 2, 0, 0, 2, -1, 2, -1, 0, 1e-28, -1, 2];
    const thinMesh = cdt(thin, [3]);
    assert.equal(thinMesh.triangles.length, 6);
    assert.ok(Math.abs(trianglesArea(thinMesh) - 1.5e-28) < 1e-42);

    // Earcut issue 205 can cause endless flips with a rounded in-circle sign
    const fixture = new URL('../rust/tests/fixtures/earcut/near-circle.txt', import.meta.url);
    const points = readFileSync(fixture, 'utf8').trim().split(/\s+/).map(Number);
    for (let i = 0; i < points.length; i += 2) {
        const mesh = cdt(points);
        assert.equal(mesh.triangles.length, 21);
        checkLegal(mesh, 'near circle');
        points.push(...points.splice(0, 2));
    }
    // A near-cocircular input should give the same local decisions as
    // the independent expansion-based verifier, including after translation
    for (let k = 0; k < 80; k++) {
        const ring = [];
        for (let j = 0; j < 36; j++) {
            const angle = j * Math.PI / 18;
            ring.push(k + 0.1 * Math.sin(angle), 0.1 * Math.cos(angle));
        }
        const mesh = cdt(ring);
        assert.equal(mesh.triangles.length, 3 * 34);
        checkLegal(mesh, 'translated circle ' + k);
    }
    // The first term overflows to negative infinity before cancellation.
    // The exact determinant is positive, so the diagonal must flip
    const overflow = cdt([
        6.333270170046697e76, -1.411733214600064e77,
        1.5329211936403656e77, -4.4175615969104814e76,
        1.4026478171066128e77, 2.743192585612104e76,
        9.420847299414868e76, 7.353385117497295e76
    ]);
    for (const v of [1, 3]) assert.equal(overflow.triangles.filter(i => i === v).length, 2);

    // Subnormal and overflowing determinants still have a definite sign
    for (const r of [1e-160, 1, 1e160]) {
        const mesh = cdt([0, 0, 2*r, 0, 2*r, 2*r, 0, r]);
        assert.equal(mesh.triangles.length, 6);
        for (const v of [1, 3]) assert.equal(mesh.triangles.filter(i => i === v).length, 2);
    }
    // Reuse one workspace across sizes, input types and both winding
    // directions. Each case exercises a different pattern of chain splits
    for (const n of [5, 24, 25, 128, 129, 400, 7]) {
        const ring = Array.from({length: n}, (_, i) => {
            const angle = 2 * Math.PI * i / n, r = i % 3 ? 500 : 200;
            return [Math.round(r * Math.cos(angle)), Math.round(r * Math.sin(angle))];
        });
        for (const data of [ring.flat(), Float64Array.from(ring.reverse().flat())]) {
            const mesh = cdt(data);
            assert.equal(mesh.vertices, data);
            assert.equal(mesh.triangles.length, 3 * (n - 2));
            checkLegal(mesh, 'star ' + n);
        }
    }
    assert.deepEqual(saved.triangles, indices);
}
