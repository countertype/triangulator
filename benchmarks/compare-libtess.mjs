import {readCases, xy} from '../fixtures/index.mjs';
import {refine} from '../fixtures/earcut/earcut.js';
import sweep, {why} from '../js/src/crossing.js';
import tessellate from './bench-libtess-ts.mjs';
const libtess = (data, holes) => tessellate(data, holes, 'evenodd');

function stats(r) {
    const c = r.vertices, t = r.triangles;
    let area = 0, slivers = 0, sumQ = 0, count = 0;
    for (let i = 0; i < t.length; i += 3) {
        const ax = c[2 * t[i]], ay = c[2 * t[i] + 1], bx = c[2 * t[i + 1]], by = c[2 * t[i + 1] + 1], cx = c[2 * t[i + 2]], cy = c[2 * t[i + 2] + 1];
        const a = Math.abs((bx - ax) * (cy - ay) - (by - ay) * (cx - ax)) / 2, e = (bx - ax) ** 2 + (by - ay) ** 2 + (cx - bx) ** 2 + (cy - by) ** 2 + (ax - cx) ** 2 + (ay - cy) ** 2;
        const q = e > 0 ? 4 * Math.sqrt(3) * a / e : 0;
        area += a; sumQ += q; count++;
        if (q < 0.1) slivers++;
    }
    return {area, slivers, sumQ, count};
}

function time(fn) {
    let best = Infinity;
    for (let i = 0; i < 1 || (i < 3 && best < 2000); i++) { const start = performance.now(); fn(); best = Math.min(best, performance.now() - start); }
    return best;
}

const sets = {};
sets.fixtures = readCases().map(d => ({id: d.id, vertices: xy(d), holes: d.holes}));
let seed = 3;
const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
// outlines that wander and cross themselves here and there
const wander = (n) => {
    const c = [];
    for (let i = 0; i < n; i++) { const t = 2 * Math.PI * i / n, r = 600 + 500 * Math.sin(7 * t) + 300 * random(); c.push(r * Math.cos(t + 0.4 * Math.sin(13 * t)) + 40 * random(), r * Math.sin(t + 0.4 * Math.sin(13 * t)) + 40 * random()); }
    return {id: 'wander ' + n, vertices: c, holes: []};
};
sets['self-crossing outlines, 200 vertices (x200)'] = Array.from({length: 200}, () => wander(200));
sets['self-crossing outline, 5,000 vertices'] = [wander(5000)];
sets['self-crossing outline, 20,000 vertices'] = [wander(20000)];
sets['random points, 300 vertices (x20)'] = Array.from({length: 20}, () => ({id: 'random', vertices: Array.from({length: 600}, () => random() * 1000), holes: []}));

const only = process.argv[2];
for (const name in sets) {
    if (only && !name.includes(only)) continue;
    const set = sets[name];
    const row = {polygons: set.length, 'vertices in': 0, 'added': 0, 'sweep ms': 0, 'sweep + flips ms': 0, 'libtess ms': 0, 'libtess/sweep': '', 'area differs': 0, 'slivers: sweep': 0, 'sweep + flips': 0, 'libtess': 0, 'quality: sweep': 0, 'q sweep + flips': 0, 'q libtess': 0};
    const S = {count: 0, sumQ: 0}, F = {count: 0, sumQ: 0}, L = {count: 0, sumQ: 0};
    for (const d of set) {
        const r = sweep(d.vertices, d.holes, 2, 'evenodd');
        if (!r) { console.log(name, d.id, 'sweep gave up:', why.reason); continue; }
        let l;
        try { l = libtess(d.vertices, d.holes); } catch (e) { console.log(name, d.id, 'libtess threw:', e.message); continue; }
        row['vertices in'] += d.vertices.length / 2; row.added += (r.vertices.length - d.vertices.length) / 2;
        const s = stats(r), ls = stats(l);
        const flipped = {triangles: r.triangles.slice(), vertices: r.vertices};
        refine(flipped.triangles, flipped.vertices, 2);
        const fs2 = stats(flipped);
        let size = 0;
        for (const v of d.vertices) size = Math.max(size, Math.abs(v));
        if (Math.abs(s.area - ls.area) > 1e-6 * Math.max(ls.area, size * size) || Math.abs(fs2.area - s.area) > 1e-9 * s.area) { row['area differs']++; if (row['area differs'] < 4) console.log(name, d.id, 'areas: sweep', s.area, 'flipped', fs2.area, 'libtess', ls.area); }
        row['slivers: sweep'] += s.slivers; row['sweep + flips'] += fs2.slivers; row.libtess += ls.slivers;
        S.count += s.count; S.sumQ += s.sumQ; F.count += fs2.count; F.sumQ += fs2.sumQ; L.count += ls.count; L.sumQ += ls.sumQ;
        row['sweep ms'] += time(() => sweep(d.vertices, d.holes, 2, 'evenodd'));
        row['sweep + flips ms'] += time(() => { const x = sweep(d.vertices, d.holes, 2, 'evenodd'); refine(x.triangles, x.vertices, 2); });
        row['libtess ms'] += time(() => libtess(d.vertices, d.holes));
    }
    row['libtess/sweep'] = (row['libtess ms'] / row['sweep ms']).toFixed(1) + 'x';
    for (const k of ['sweep ms', 'sweep + flips ms', 'libtess ms']) row[k] = +row[k].toFixed(1);
    row['quality: sweep'] = +(S.sumQ / S.count).toFixed(3); row['q sweep + flips'] = +(F.sumQ / F.count).toFixed(3); row['q libtess'] = +(L.sumQ / L.count).toFixed(3);
    console.log(name, row);
}
