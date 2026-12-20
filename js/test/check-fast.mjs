// node js/test/check-fast.mjs
import assert from 'node:assert/strict';
import {readCases, readTilesFixture, randomCases, xy} from '../../fixtures/index.mjs';
import {trianglesArea, filledArea} from '../../fixtures/areas.mjs';
import baseline from '../../benchmarks/baseline/index.mjs';
import crossing from '../src/crossing.js';
import {default as fast, adaptive} from '../src/index.js';

// The standalone file is a local build artifact. Always test a fresh copy
await import('../scripts/build-single.mjs');
const {default: standalone} = await import('../single/triangulator.js');

const tiles = readTilesFixture();
const fixtures = readCases();
for (const rule of ['evenodd', 'nonzero']) {
    let checked = 0, accepted = 0;
    function check(c, h, want, label) {
        const result = fast(c, h, 2, rule);
        assert.ok(result, label);
        assert.deepEqual(standalone(c, h, 2, rule), result, label);
        const {vertices, triangles} = result;
        assert.equal(triangles.length % 3, 0, label);
        for (const v of triangles) assert.ok(Number.isInteger(v) && v >= 0 && v * 2 < vertices.length, label);
        const got = trianglesArea(result);
        assert.ok(Math.abs(got - want) <= 1e-7 * Math.max(1, want), label + ' ' + got + ' vs ' + want);
        checked++;
    }
    for (const d of fixtures) {
        const {id} = d, c = xy(d);
        const reference = baseline(c, d.holes, 2, rule);
        if (reference) check(c, d.holes, trianglesArea(reference), id);
        else assert.equal(fast(c, d.holes, 2, rule), null, id);
    }
    let k = 0;
    for (const {vertices: c, holes: h} of randomCases(60000)) {
        k++;
        const n = c.length / 2;
        const t = adaptive(c, h, 2, rule === 'nonzero');
        if (!t && n > 12) continue;
        const want = filledArea(c, h, rule);
        if (t) {
            accepted++;
            assert.ok(Math.abs(trianglesArea({vertices: c, triangles: t}) - want) <= 1e-7 * Math.max(1, want), 'planar ' + k);
        }
        check(c, h, want, 'random ' + k);
    }
    for (const [i, d] of tiles.entries()) {
        check(d.vertices, d.holes, trianglesArea(crossing(d.vertices, d.holes, 2, rule)), 'tile ' + i);
    }
    console.log(rule, {checked, acceptedRandom: accepted});
}

// Alternate capacities, coordinate types and winding rules in one process.
// Two rectangles meeting at a corner exercise the shared-point path
for (const n of [128, 129, 257, 127, 1025, 129, 128]) {
    const c = [0, 0, 2, 0, 2, 2, 0, 2, 2, 2];
    for (let i = 1; i <= n - 7; i++) c.push(2 + i, 2);
    c.push(n - 5, 4, 2, 4);
    for (const offset of [0, 0.25]) {
        const data = c.map(x => x + offset);
        for (const rule of ['evenodd', 'nonzero']) {
            const t = adaptive(data, [4], 2, rule === 'nonzero');
            assert.ok(t, 'shared corner at ' + n);
            assert.equal(trianglesArea({vertices: data, triangles: t}), 4 + 2 * (n - 7));
            const xyz = Float64Array.from(data.flatMap((x, i) => i % 2 ? [x, 17] : [x]));
            assert.deepEqual(fast(xyz, [4], 3, rule).triangles, t);
        }
    }
}
assert.equal(fast([], null), null);
assert.equal(fast([0, 0, 2, 2, 0, 2, 2, 0]).vertices.length, 10);

// Nested rings with the same orientation disagree under the two rules.
// Subdivide the outer edge to put the same geometry on both sides of the cutoff
for (const n of [128, 129]) {
    const outer = [];
    for (let i = 0; i < n - 7; i++) outer.push(i, 0);
    outer.push(128, 0, 128, 16, 0, 16);
    const holes = [n - 4];
    for (const reversed of [false, true]) {
        const inner = reversed ? [2, 2, 2, 6, 6, 6, 6, 2] : [2, 2, 6, 2, 6, 6, 2, 6];
        const c = outer.concat(inner);
        for (const rule of ['evenodd', 'nonzero']) {
            const solid = rule === 'nonzero' && !reversed;
            assert.equal(adaptive(c, holes, 2, rule === 'nonzero') === null, solid);
            const result = fast(c, holes, 2, rule);
            assert.equal(trianglesArea(result), 128 * 16 - (solid ? 0 : 16));
            assert.deepEqual(standalone(c, holes, 2, rule), result);
        }
    }
}

// Multiple edges arriving at or leaving a common vertex. Reverse the order
// of the wedges so the input order differs from the order along the sweep
for (const count of [42, 43]) for (const y of [-1, 1]) {
    const c = [], holes = [];
    for (let i = count - 1; i >= 0; i--) {
        if (c.length) holes.push(c.length / 2);
        c.push(0, 0, 2 * i, y, 2 * i + 1, y);
    }
    for (const rule of ['evenodd', 'nonzero']) {
        const t = adaptive(c, holes, 2, rule === 'nonzero');
        assert.ok(t);
        assert.deepEqual(standalone(c, holes, 2, rule).triangles, t);
        assert.equal(t.length, 3 * count);
        assert.equal(trianglesArea({vertices: c, triangles: t}), count / 2);
    }
}

// Intersections are point events. Crossing pairs can share a new vertex or
// meet at a vertex that already exists in the input
for (const rule of ['evenodd', 'nonzero']) {
    const concurrent = [-3, 0, 3, 0, 2, 2, -2, -2, 2, -2, -2, 2];
    const existing = [0, 0, 2, 2, 4, 4, 0, 4, 4, 0];
    for (const fn of [fast, standalone]) {
        const r = fn(concurrent, [], 2, rule);
        assert.deepEqual(Array.from(r.vertices), [...concurrent, 0, 0]);
        assert.ok(r.triangles.includes(6));
        assert.equal(fn(existing, [], 2, rule).vertices, existing);
    }
}
