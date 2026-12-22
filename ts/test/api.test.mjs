import cdt, {cdt as namedCdt} from 'triangulator-ts/cdt';
import {checkCdt} from '../../fixtures/cdt.mjs';
import assert from 'node:assert/strict';
import {checkTopology} from '../../fixtures/topology.mjs';
import test from 'node:test';
import triangulate, {triangulateIndices, adaptive, triangulate as named, triangulateOneSweep} from 'triangulator-ts';
import {filledArea, trianglesArea} from '../../fixtures/areas.mjs';

import {checkIndices} from '../../fixtures/check-indices.mjs';

test('index-only output uses original vertices and counterclockwise faces', () => checkIndices(triangulateIndices));

const rules = ['nonzero', 'evenodd'];

test('default and named exports reuse the input when possible', () => {
    assert.equal(triangulate, named);
    const points = Object.freeze([0, 0, 10, 0, 10, 10, 0, 10]);
    const result = triangulate(points);
    assert.equal(result.vertices, points);
    assert.equal(result.triangles.length, 6);
    assert.equal(trianglesArea(result), 100);
});

test('nonzero is the default, and hole orientation matters', () => {
    const outer = [0, 0, 10, 0, 10, 10, 0, 10];
    const same = outer.concat([2, 2, 8, 2, 8, 8, 2, 8]);
    const opposite = outer.concat([2, 2, 2, 8, 8, 8, 8, 2]);
    const holes = new Uint32Array([4]);
    assert.deepEqual(triangulate(same, holes), triangulate(same, holes, 2, 'nonzero'));
    assert.equal(trianglesArea(triangulate(same, holes)), 100);
    assert.equal(trianglesArea(triangulate(same, holes, 2, 'evenodd')), 64);
    for (const rule of rules) assert.equal(trianglesArea(triangulate(opposite, holes, 2, rule)), 64);
});

test('a crossing appends a vertex and preserves the coordinate stride', () => {
    const data = new Float32Array([0, 0, 1, 4, 4, 2, 0, 4, 3, 4, 0, 4]);
    for (const rule of rules) {
        const result = triangulate(data, null, 3, rule);
        assert.ok(result.vertices instanceof Float64Array);
        assert.deepEqual([...result.vertices], [...data, 2, 2, 0]);
        assert.ok(result.triangles.includes(4));
        assert.deepEqual(result, triangulateOneSweep(data, null, 3, rule));
    }
});

test('concurrent edges share one intersection and reuse existing vertices', () => {
    const concurrent = [-3, 0, 3, 0, 2, 2, -2, -2, 2, -2, -2, 2];
    const existing = [0, 0, 2, 2, 4, 4, 0, 4, 4, 0];
    for (const rule of rules) {
        assert.deepEqual([...triangulate(concurrent, [], 2, rule).vertices], [...concurrent, 0, 0]);
        assert.equal(triangulate(existing, [], 2, rule).vertices, existing);
    }
});

test('touching contours across the fixed and growable workspace boundary', () => {
    for (const n of [128, 129, 257, 127, 1025, 129, 128]) {
        const c = [0, 0, 2, 0, 2, 2, 0, 2, 2, 2];
        for (let i = 1; i <= n - 7; i++) c.push(2 + i, 2);
        c.push(n - 5, 4, 2, 4);
        for (const offset of [0, 0.25]) {
            const data = Float64Array.from(c, x => x + offset);
            for (const rule of rules) {
                const result = triangulate(data, [4], 2, rule);
                assert.equal(result.vertices, data);
                assert.equal(trianglesArea(result), 4 + 2 * (n - 7));
                assert.deepEqual(result.triangles, adaptive(data, [4], 2, rule === 'nonzero'));
            }
        }
    }
});

test('invalid geometry returns null', () => {
    for (const c of [[], [0, 0, 1, 1], [NaN, 0, 2, 0, 2, 1], [0, 0, Infinity, 0, 1, 1]]) {
        assert.equal(triangulate(c), null);
    }
});

test('seeded contours agree with independent filled-area integration', () => {
    let seed = 7;
    const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
    for (let k = 0; k < 2000; k++) {
        const n = 3 + Math.floor(random() * 10);
        const c = Array.from({length: n * 2}, () => k % 2 ? random() * 100 : Math.floor(random() * 8));
        const holes = k % 3 === 0 && n >= 6 ? [3 + Math.floor(random() * (n - 5))] : [];
        for (const rule of rules) {
            const result = triangulate(c, holes, 2, rule);
            assert.ok(result, 'case ' + k);
            assert.equal(result.triangles.length % 3, 0);
            assert.ok(result.triangles.every(i => Number.isInteger(i) && i >= 0 && 2 * i < result.vertices.length));
            const expected = filledArea(c, holes, rule);
            assert.ok(Math.abs(trianglesArea(result) - expected) <= 1e-7 * Math.max(1, expected), 'case ' + k + ' ' + rule);
        }
    }
});

test('aligned holes share complete edges', () => checkTopology(triangulate));

test('CDT preserves constraints and legalizes interior edges', () => {
    assert.equal(cdt, namedCdt);
    checkCdt(cdt);
});
