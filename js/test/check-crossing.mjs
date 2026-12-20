// Check the sweep, under both fill rules, on the repo's fixtures and on random self-intersecting
// polygons, against the filled area found by an independent method: integrating the filled width of the
// polygon over y between every pair of neighboring heights where anything happens
import sweep, {why} from '../src/crossing.js';
import {readCases, randomCases, xy} from '../../fixtures/index.mjs';
import {trianglesArea, filledArea} from '../../fixtures/areas.mjs';

const fixtures = readCases();
for (const rule of ['evenodd', 'nonzero']) {
// fixtures
{
    let ok = 0;
    const rows = [];
    for (const d of fixtures) {
        const {id} = d;
        const n = d.vertices.length / d.dimensions;
        let r = null, reason = '';
        const start = performance.now();
        try { r = sweep(d.vertices, d.holes, d.dimensions, rule); reason = why.reason; } catch (e) { reason = 'threw: ' + e.message; }
        const ms = performance.now() - start;
        if (!r) { rows.push([id, n, 'gave up: ' + reason]); continue; }
        const c2 = xy(d);
        const want = n <= 6000 ? filledArea(c2, d.holes, rule) : NaN;
        const r2 = d.dimensions === 2 ? r : {triangles: r.triangles, vertices: Array.from(r.vertices).filter((_, i) => i % d.dimensions < 2)};
        let size = 0;
        for (let i = 0; i < c2.length; i++) size = Math.max(size, Math.abs(c2[i]));
        const got = trianglesArea(r2), off = Math.abs(got - want) / Math.max(want, size * size);
        if (want !== want || off < 1e-9) ok++;
        else rows.push([id, n, `area off by ${off.toExponential(2)} of the polygon's size (added ${(r.vertices.length - d.vertices.length) / d.dimensions} vertices, ${ms.toFixed(1)} ms)`]);
    }
    console.log(`${rule} fixtures: ${ok} of ${fixtures.length} right`);
    for (const r of rows) console.log(' ', r[0].padEnd(26), `verts ${r[1]}`.padEnd(12), r[2]);
}

// random polygons: vertices anywhere, so the outline crosses itself a lot
{
    const reasons = {};
    let right = 0, wrong = 0, gaveUp = 0, threw = 0, first = null, leftover = 0, widened = 0, addedVertices = 0;
    const cases = +process.argv[2] || 20000;
    for (const {vertices: c, holes} of randomCases(cases)) {
        let r = null;
        try { r = sweep(c, holes, 2, rule); } catch (e) { threw++; first = first || {c, holes, why: e.message}; continue; }
        if (!r) { gaveUp++; reasons[why.reason] = (reasons[why.reason] || 0) + 1; first = first || {c, holes, why: why.reason}; continue; }
        leftover += why.leftover; widened += why.widened; addedVertices += (r.vertices.length - c.length) / 2;
        const want = filledArea(c, holes, rule), got = trianglesArea(r);
        if (Math.abs(got - want) <= 1e-7 * Math.max(1, want)) right++; else { wrong++; first = first || {c, holes, why: `area ${got} instead of ${want}`}; }
    }
    console.log(`${rule} random: ${right} right, ${wrong} wrong, ${gaveUp} given up, ${threw} threw, of ${cases}`, reasons, {addedVertices, leftover, widened});
    if (first) console.log('first failure:', JSON.stringify(first));
}
}
