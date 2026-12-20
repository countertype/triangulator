import {readCases, xy} from '../../fixtures/index.mjs';
import sweep, {why} from '../src/crossing.js';
import libtess from '../../benchmarks/bench-libtess-ts.mjs';
import {trianglesArea as area} from '../../fixtures/areas.mjs';

const sets = readCases().map(d => ({id: d.id, vertices: xy(d), holes: d.holes}));
let seed = 3;
const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
for (const n of [200, 200, 200, 1000, 5000]) { const c = []; for (let i = 0; i < n; i++) { const t = 2 * Math.PI * i / n * 3, r = 600 + 500 * Math.sin(7 * t) + 300 * random(); c.push(r * Math.cos(t + 0.4 * Math.sin(13 * t)) + 40 * random(), r * Math.sin(t + 0.4 * Math.sin(13 * t)) + 40 * random()); } sets.push({id: 'wander x3 ' + n, vertices: c, holes: []}); }
for (const rule of ['evenodd', 'nonzero']) {
    let same = 0, differ = 0, bigDiff = 0;
    for (const d of sets) {
        const r = sweep(d.vertices, d.holes, 2, rule);
        if (!r) { console.log(rule, d.id, 'gave up', why.reason); continue; }
        const a = area(r), l = area(libtess(d.vertices, d.holes, rule));
        let size = 0; for (const v of d.vertices) size = Math.max(size, Math.abs(v));
        if (Math.abs(a - l) <= 1e-6 * Math.max(l, size * size)) same++; else { differ++; console.log(rule, d.id, 'sweep', a, 'libtess', l); }
    }
    console.log(rule, {same, differ});
}
