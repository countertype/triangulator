// node benchmarks/bench-sweeps.mjs [rounds]
import {readTilesFixture} from '../fixtures/index.mjs';
import baseline from './baseline/index.mjs';
import fan from '../js/src/fan.js';
import ring, {SIZE, why} from './baseline/ring.js';
import bounded, {SIZE as LIMIT, why as boundedWhy} from './baseline/planar-bounded.js';
import planar from './baseline/planar.js';
import crossing from '../js/src/crossing.js';
import {default as fast, adaptive, triangulateOneSweep} from '../js/src/index.js';

// The ablations below are for valid two-dimensional even-odd inputs
function noRing(data, holes) {
    let t = !holes.length && fan(data, 2);
    if (!t && data.length <= LIMIT * 2) {
        t = bounded(data, holes, 2, false);
        if (!t && !boundedWhy.room) return crossing(data, holes);
    }
    t ||= planar(data, holes, 2, false);
    return t ? {triangles: t, vertices: data} : crossing(data, holes);
}

function noBounded(data, holes) {
    let t = !holes.length && fan(data, 2);
    if (!t && !holes.length && data.length <= SIZE * 2) {
        t = ring(data, 2);
        if (!t && !why.shared) return crossing(data, holes);
    }
    t ||= planar(data, holes, 2, false);
    return t ? {triangles: t, vertices: data} : crossing(data, holes);
}

function plain(data, holes) {
    const t = (!holes.length && fan(data, 2)) || planar(data, holes, 2, false);
    return t ? {triangles: t, vertices: data} : crossing(data, holes);
}

// Count which stage finishes, separately from the timed loops
function paths(set) {
    const counts = {fan: 0, ring: 0, bounded: 0, planar: 0, crossing: 0, fastCrossing: 0};
    for (const {vertices: v, holes: h} of set) {
        if (!h.length && fan(v, 2)) { counts.fan++; continue; }
        if (!adaptive(v, h, 2, false)) counts.fastCrossing++;
        if (!h.length && v.length <= 2 * SIZE) {
            if (ring(v, 2)) { counts.ring++; continue; }
            if (!why.shared) { counts.crossing++; continue; }
        }
        if (v.length <= 2 * LIMIT) {
            if (bounded(v, h, 2, false)) { counts.bounded++; continue; }
            if (!boundedWhy.room) { counts.crossing++; continue; }
        }
        if (planar(v, h, 2, false)) counts.planar++;
        else counts.crossing++;
    }
    return counts;
}

const all = readTilesFixture();
const groups = {};
for (const holes of [false, true]) {
    let lo = 3;
    for (const hi of holes ? [80, 128, Infinity] : [4, 8, 12, 16, 24, 40, 80, 128, Infinity]) {
        const key = (holes ? 'holes ' : '') + lo + (hi === Infinity ? '+' : '-' + hi);
        groups[key] = all.filter(d => !!d.holes.length === holes && d.vertices.length >= 2 * lo && d.vertices.length <= 2 * hi);
        lo = hi + 1;
    }
}
groups.tiles = all;
// Bow ties with varying numbers of intermediate vertices on the crossing diagonals
groups.crossing = Array.from({length: 1000}, (_, i) => {
    const n = 2 * (i % 16) + 1, vertices = [];
    for (let j = 0; j <= n; j++) vertices.push(j, j);
    for (let j = 0; j <= n; j++) vertices.push(j, n - j);
    return {vertices, holes: []};
});
console.log(process.version, 'V8', process.versions.v8);
console.table(Object.fromEntries(Object.entries(groups).map(([k, set]) => [k, paths(set)])));
const methods = Object.entries({baseline, noRing, noBounded, plain, full: triangulateOneSweep, fast});
const rounds = Number(process.argv[2]) || 7;
let sink = 0;
function measure(fn, set, repeat) {
    const start = performance.now();
    for (let i = 0; i < repeat; i++) for (const d of set) sink += fn(d.vertices, d.holes, 2, 'evenodd').triangles.length;
    return (performance.now() - start) / repeat;
}
const rows = {};
for (const [name, set] of Object.entries(groups)) {
    if (!set.length) continue;
    const repeat = Math.max(1, Math.ceil(80000 / set.reduce((s, d) => s + d.vertices.length / 2, 0)));
    const samples = methods.map(() => []);
    for (let r = 0; r < rounds + 4; r++) for (let j = 0; j < methods.length; j++) {
        const k = (r + j) % methods.length;
        const elapsed = measure(methods[k][1], set, repeat);
        if (r >= 4) samples[k].push(elapsed);
    }
    const row = rows[name] = {count: set.length};
    const medians = samples.map(s => s.sort((a, b) => a - b)[rounds >> 1]);
    methods.forEach(([label], i) => { row[label] = +medians[i].toFixed(3); });
    row['fast Δ%'] = +(100 * (medians.at(-1) / medians[0] - 1)).toFixed(1);
}
console.log('Median ms per pass, checksum', sink);
console.table(rows);
