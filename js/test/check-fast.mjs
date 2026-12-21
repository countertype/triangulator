// node js/test/check-fast.mjs
import cdt, {cdt as namedCdt} from 'triangulator/cdt';
import {checkCdt} from '../../fixtures/cdt.mjs';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {checkTopology} from '../../fixtures/topology.mjs';
import {readCases, readTilesFixture, randomCases, xy} from '../../fixtures/index.mjs';
import {trianglesArea, filledArea} from '../../fixtures/areas.mjs';
import {polygonArea} from '../../benchmarks/sample.mjs';
import baseline from '../../benchmarks/baseline/index.mjs';
import {general as planar, planarOrder} from '../src/planar.js';
import crossing from '../src/crossing.js';
import fan from '../src/fan.js';
import {default as fast, adaptive} from '../src/index.js';

// Rebuild in dist so a stale tracked copy fails the test without changing it
await import('../scripts/build-single.mjs');
for (const [file, name] of [['triangulator.js', 'triangulate'], ['triangulator-cdt.js', 'cdt']]) {
    const tracked = new URL('../../standalone/' + file, import.meta.url);
    const built = new URL('../dist/' + file, import.meta.url);
    const read = url => readFileSync(url, 'utf8').replaceAll('\r\n', '\n');
    assert.ok(read(tracked) === read(built), 'Run npm run build -w js and commit standalone/' + file);
    const module = await import(tracked);
    assert.deepEqual(Object.keys(module), [name, 'default'].sort());
    assert.equal(module.default, module[name]);
}
const {default: standalone} = await import('../../standalone/triangulator.js');

// Neither the first result nor later cache hits may expose the stored pattern
function ring(n, step) {
    const data = [];
    for (let i = 0; i < n; i++) {
        const angle = 2 * Math.PI * (i * step % n) / n;
        data.push(Math.cos(angle), Math.sin(angle));
    }
    return data;
}

for (const fn of [fast, standalone]) {
    for (const n of [5, 6, 7, 8, 9, 127, 128, 129]) {
        const c = ring(n, 1);
        const first = fn(c).triangles, expected = first.slice();
        assert.equal(first.length, 3 * (n - 2));
        first.fill(-1);
        const next = fn(c).triangles;
        assert.deepEqual(next, expected);
        next.length = 0;
        assert.deepEqual(fn(c).triangles, expected);
    }

    // Alternate a dense star, a single crossing and an empty queue on the same workspace
    const star = ring(17, 8), bow = [0, 0, 4, 4, 0, 4, 4, 0];
    for (const rule of ['nonzero', 'evenodd']) {
        for (const c of [star, bow, [0, 0, 2, 0, 4, 0], star]) {
            const result = fn(c, [], 2, rule);
            assert.ok(Math.abs(trianglesArea(result) - filledArea(c, [], rule)) < 1e-9);
            if (c === star) assert.ok(result.vertices.length > c.length + 100);
            if (c === bow) assert.deepEqual(Array.from(result.vertices), [...bow, 2, 2]);
        }
    }
}

// Rotate the same two dents across the mask boundary and reverse the ring
// to check both orientations of the split
const dents = [[0, 0], [8, 0], [7, 2], [8, 4], [8, 8], [0, 8], [1, 6], [0, 4]];
for (const points of [dents, dents.slice().reverse()]) {
    for (let i = 0; i < points.length; i++) {
        const rotated = points.slice(i).concat(points.slice(0, i));
        const vertices = rotated.flat();
        const indices = fan(vertices, 2);
        assert.ok(indices);
        assert.equal(indices.length, 18);
        assert.equal(trianglesArea({vertices, triangles: indices}), 60);
        for (let j = 0; j < indices.length; j += 3) {
            const [a, b, c] = indices.slice(j, j + 3).map(v => rotated[v]);
            assert.ok((b[0] - a[0]) * (c[1] - a[1]) > (b[1] - a[1]) * (c[0] - a[0]));
        }
        const saved = indices.slice();
        indices.fill(-1);
        assert.deepEqual(fast(vertices).triangles, saved);
        assert.deepEqual(standalone(vertices).triangles, saved);
        assert.deepEqual(fan(rotated.flatMap(([x, y]) => [x, y, 42]), 3), saved);
    }
}
// A horizontal top ends one rising run even when it crosses the array boundary
const hex = [[0, 0], [4, 0], [5, 2], [4, 4], [0, 4], [-1, 2]];
for (const points of [hex, hex.slice().reverse()]) {
    for (let i = 0; i < points.length; i++) {
        const vertices = points.slice(i).concat(points.slice(0, i)).flat();
        assert.equal(trianglesArea({vertices, triangles: fan(vertices, 2)}), 20);
    }
}
for (let n = 5; n <= 17; n++) {
    assert.equal(fan(ring(n, 2), 2), null);
}
// Two inward corners on opposite sides exercise the upper end of the mask
for (let n = 13; n <= 16; n++) {
    const points = Array.from({length: n}, (_, i) => {
        const angle = 2 * Math.PI * i / n, radius = i === 0 || i === (n >> 1) ? 60 : 100;
        return [Math.round(radius * Math.cos(angle)), Math.round(radius * Math.sin(angle))];
    });
    for (const vertices of [points.flat(), points.reverse().flat()]) {
        const triangles = fan(vertices, 2);
        assert.equal(triangles.length, 3 * (n - 2));
        assert.equal(trianglesArea({vertices, triangles}), polygonArea({vertices, holes: []}));
    }
}
// Inward corners 0, 2, 4 and 6 are never opposite in this decagon.
// Rotate the split across the mask boundary and check both windings
const uneven = [[5, 0], [8, 6], [2, 5], [-3, 10], [-4, 3], [-10, 0], [-4, -3], [-3, -10], [3, -10], [8, -6]];
for (const points of [uneven, uneven.slice().reverse()]) {
    for (let i = 0; i < points.length; i++) {
        const vertices = points.slice(i).concat(points.slice(0, i)).flat();
        const triangles = fan(vertices, 2);
        assert.equal(triangles.length, 3 * (points.length - 2));
        assert.equal(trianglesArea({vertices, triangles}), polygonArea({vertices, holes: []}));
    }
}
// No tested diagonal separates the two sides of this notch
assert.equal(fan([0, 0, 6, 0, 6, 5, 4, 5, 4, 2, 2, 2, 2, 5, 0, 5], 2), null);

// Both the convex quad shortcut and the general sweep should split this diamond vertically
const diamond = [-10, 0, 0, -1, 10, 0, 0, 1];
for (const indices of [fast(diamond).triangles, planar(diamond, [], 2, true)]) {
    assert.equal(indices.length, 6);
    for (const v of [1, 3]) assert.equal(indices.filter(i => i === v).length, 2);
    assert.equal(trianglesArea({vertices: diamond, triangles: indices}), 20);
}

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
        if (!t && n > 16) continue;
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

// The sweep opens every diamond before closing any of them. A long
// diagonal must still find its neighbor after other regions emit triangles
for (const scale of [1, 0.125]) {
    const vertices = [], holes = [];
    for (let i = 0; i < 33; i++) {
        if (i) holes.push(4 * i);
        const x = i * 50;
        vertices.push(x, 0, x + 20, 4, x, 12, x - 20, 8);
    }
    const data = vertices.map(x => x * scale);
    for (const fn of [fast, standalone]) {
        const mesh = fn(data, holes);
        assert.equal(mesh.vertices, data);
        assert.equal(mesh.triangles.length, 33 * 6);
        assert.equal(trianglesArea(mesh), 33 * 240 * scale * scale);
        for (let i = 0; i < mesh.triangles.length; i += 3) {
            const triangle = mesh.triangles.slice(i, i + 3);
            const first = triangle[0] & ~3;
            assert.ok(triangle.includes(first) && triangle.includes(first + 2));
        }
    }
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

// Check the actual permutation, including ties, when a crossing needs the planar order
// A flat row in descending x order also exercises the insertion sort budget
for (const n of [128, 129, 513, 180, 64]) {
    const figure = [], flat = [], wedges = [];
    for (let i = 0; i < n; i++) {
        const t = 2 * Math.PI * i / n;
        figure.push(Math.sin(t), Math.sin(2 * t + 0.25));
        flat.push(n - i, 0.5);
        wedges.push(i % 5, (i % 7) * 0.125);
    }
    for (const c of [figure, flat, wedges, [...figure, figure[0], figure[1]]]) {
        const result = adaptive(c, [], 2, true);
        const order = planarOrder(c.length / 2);
        const expected = Array.from({length: c.length / 2}, (_, i) => i);
        expected.sort((a, b) => c[2 * a + 1] - c[2 * b + 1] || c[2 * a] - c[2 * b] || a - b);
        assert.deepEqual(expected.map((_, i) => order[i] & 0x7fffffff), expected);
        if (c === figure) assert.equal(result, null);
        if (result || c === wedges) continue;
        for (const rule of ['nonzero', 'evenodd']) {
            const reference = crossing(c, [], 2, rule);
            assert.deepEqual(fast(c, [], 2, rule), reference);
            assert.deepEqual(standalone(c, [], 2, rule), reference);
        }
    }
}

// Exercise both ends of each offset field, a duplicate point and a single
// outlier that forces all keys to use the original heights
for (const [x, y] of [[2047, 4095], [-2048, -4096], [2048, 0], [-2049, 0],
    [0, 4096], [0, -4097], [2 ** 32, 0], [0, -(2 ** 32)], [Number.MIN_VALUE, 1]]) {
    const data = [0, 0, 2047, 4095, -2048, -4096, 4, 1, -4, 1, x, y, 0, 1];
    adaptive(data, [], 2, true);
    const expected = [0, 1, 2, 3, 4, 5, 6];
    expected.sort((a, b) => data[2*a+1] - data[2*b+1] || data[2*a] - data[2*b] || a - b);
    assert.deepEqual([...planarOrder(7).subarray(0, 7)], expected);
}

// Equal height prefixes can span negative zero, subnormals, near ties and
// finite doubles that overflow a Float32. The sweep still uses exact y, x, index order
const heights = [-0, 0, -Number.MIN_VALUE, Number.MIN_VALUE, -1, 1, 1 + Number.EPSILON,
    -1 - Number.EPSILON, 1e50, -1e50, 1e51, -1e51, 2 ** -120, -(2 ** -120)];
for (const n of [3, 7, 128, 127, 25, 128]) {
    for (const y of [i => heights[i % heights.length], i => 1 - i * Number.EPSILON, () => -0]) {
        const data = Array.from({length: n}, (_, i) => [n - i, y(i)]).flat();
        adaptive(data, [], 2, true);
        const indices = Array.from({length: n}, (_, i) => i);
        indices.sort((a, b) => data[2*a+1] - data[2*b+1] || data[2*a] - data[2*b] || a - b);
        assert.deepEqual([...planarOrder(n).subarray(0, n)], indices);
    }
}

// A single original edge can be split many times before reaching its lower endpoint
for (const fn of [fast, standalone]) {
    const star = ring(127, 61);
    for (const rule of ['nonzero', 'evenodd']) {
        const result = fn(star, [], 2, rule);
        assert.equal(result.vertices.length, star.length + 2 * 7620);
        assert.ok(Math.abs(trianglesArea(result) - filledArea(star, [], rule)) < 1e-8);
    }
    // A nearly collinear crossing needs the full search when the pair is ambiguous
    const thin = [9, 9.000000000014, 20, 20.000000000021, 10, 10.000000000022,
        3, 3.000000000022, 18, 18.00000000001, 8, 8.000000000018];
    assert.deepEqual(fn(thin, [], 2, 'evenodd').triangles, [2, 3, 5, 5, 0, 6, 2, 5, 6, 2, 6, 1]);
}

for (const run of [fast, standalone, crossing]) checkTopology(run);
const {default: standaloneCdt} = await import('../../standalone/triangulator-cdt.js');
assert.equal(cdt, namedCdt);
for (const run of [cdt, standaloneCdt]) checkCdt(run);
