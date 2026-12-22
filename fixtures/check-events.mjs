// Check geometry independently of parity. Implementations can agree on the wrong area.
import assert from 'node:assert/strict';
import {filledArea, trianglesArea} from './areas.mjs';

export function checkEvents(run) {
    const twoRings = [0, 0, 3, 0, 0, 3, 4, 4, 7, 4, 4, 7];
    for (const offsets of [[NaN], [3.5], [4, 2], [-1], [7]]) {
        assert.equal(run(twoRings, offsets), null);
    }
    const decimal = [1, 0, 2, 1, 0, 3, 3, 2].map(x => x * 0.1);
    const touch = [5, 4, 5 - 2 ** -50, 1, 5, 1, 5, 5, 4, 3];
    // The proper intersection rounds to the first point.
    const thin = [5, 5 - 2 ** -50, 3, 1, 5, 5, 2, 5];
    // Two pairs of distinct crossings each share one binary64 position.
    const shifted = [48, 1, 35, 33, 46, 6, 18, 19, 18, 22, 46, 36, 17, 21].map(x => x + 2 ** 45);
    const star = [];
    for (let i = 0; i < 127; i++) {
        const t = 2 * Math.PI * (i * 61 % 127) / 127;
        star.push(100 * Math.sin(t), 80 * Math.cos(t));
    }
    for (const rule of ['nonzero', 'evenodd']) {
        for (const [v, area] of [[decimal, 0.02], [touch, 0.5]]) {
            const mesh = run(v, [], 2, rule);
            assert.ok(mesh && Math.abs(trianglesArea(mesh) - area) < 1e-13, String(v));
            assert.equal(mesh.vertices, v);
        }
        assert.equal(run(thin, [], 2, rule), null);
        assert.equal(run(shifted, [], 2, rule), null);
        // Replay with an explicitly closed contour and an independent bow tie.
        // The discarded closing point still occupies an input index.
        const xy = [...decimal, ...decimal.slice(0, 2), 10, 10, 12, 12, 10, 12, 12, 10];
        const data = xy.flatMap((x, i) => i % 2 ? [x, i] : [x]);
        const mixed = run(data, [5], 3, rule);
        assert.deepEqual(Array.from(mixed.vertices), [...data, 11, 11, 0]);
        assert.ok(mixed.triangles.includes(9));
        const flat = Array.from(mixed.vertices).filter((_, i) => i % 3 !== 2);
        assert.ok(Math.abs(trianglesArea({vertices: flat, triangles: mixed.triangles}) - 2.02) < 1e-13);

        const mesh = run(star, [], 2, rule);
        assert.equal(mesh.vertices.length / 2, 127 + 7620);
        if (rule === 'nonzero') {
            const a = Math.PI / 127;
            const area = 127 * 8000 * Math.sin(a) * Math.cos(61 * a) / Math.cos(60 * a);
            assert.ok(Math.abs(trianglesArea(mesh) - area) < 1e-7);
        } else {
            assert.ok(Math.abs(trianglesArea(mesh) - filledArea(star, [], rule)) < 1e-7);
        }
        assert.deepEqual(run([0, 0, 2, 2, 0, 2, 2, 0]).vertices.slice(-2), new Float64Array([1, 1]));
    }
}
