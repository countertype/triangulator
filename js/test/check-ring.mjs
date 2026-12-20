// Check ring.js. It must return a result only for a ring that does not intersect itself (verified with
// the brute-force test in self-intersection.js), and the result must have exactly the ring's area
//
// Inputs: random rings on small grids, most of which intersect themselves; near-round rings with dents;
// and every single-ring tile polygon within the size limit
import ring, {SIZE} from '../../benchmarks/baseline/ring.js';
import selfIntersects from './self-intersection.js';
import {deviation, readTilesFixture} from '../../fixtures/index.mjs';

let seed = 17;
const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
let results = 0, notSimple = 0, badArea = 0, simple = 0, missed = 0;
const total = 600000;
for (let k = 0; k < total; k++) {
    const c = [];
    if (k % 3 === 2) {
        const n = 5 + (random() * 60 | 0), turns = random() < 0.1 ? 2 : 1;
        for (let i = 0; i < n; i++) { const t = 2 * Math.PI * turns * i / n, r = 60 + 60 * random(); c.push(Math.round(100 * r * Math.cos(t)), Math.round(100 * r * Math.sin(t))); }
    } else {
        const n = 3 + (random() * 9 | 0), grid = k % 2 ? 8 : 40;
        for (let i = 0; i < n; i++) c.push(random() * grid | 0, random() * grid | 0);
    }
    const s = !selfIntersects(c, 2), t = ring(c, 2);
    if (s) simple++;
    if (!t) { if (s) missed++; continue; }
    results++;
    if (!s) { notSimple++; if (notSimple < 4) console.log('result for a ring that is not simple', JSON.stringify(c), JSON.stringify(t)); }
    else if (deviation(c, null, 2, t) !== 0) { badArea++; if (badArea < 4) console.log('wrong area', JSON.stringify(c), JSON.stringify(t)); }
}
console.log('random rings', {total, simple, results, 'simple but not taken': missed, notSimple, badArea});

let tiles = 0, taken = 0, wrong = 0;
for (const d of readTilesFixture()) {
    if (d.holes.length || d.vertices.length > 2 * SIZE) continue;
    tiles++;
    const t = ring(d.vertices, 2);
    if (!t) continue;
    taken++;
    if (deviation(d.vertices, null, 2, t) !== 0) wrong++;
}
console.log('tile rings', {tiles, taken, wrong});
