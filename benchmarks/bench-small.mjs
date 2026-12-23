// node benchmarks/bench-small.mjs [--wasm | previous/js/src/index.js]
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import earcut from '../fixtures/earcut/earcut.js';
import {readTilesFixture} from '../fixtures/index.mjs';
import {trianglesArea} from '../fixtures/areas.mjs';
import {polygonArea} from './sample.mjs';
import triangulate from '../js/src/index.js';
import fan from '../js/src/fan.js';

const rings = readTilesFixture().filter(d => !d.holes.length && d.vertices.length <= 32);
const wasm = process.argv[2] === '--wasm';
const methods = {};
if (wasm) {
    const {default: earstrip, ready} = await import('earstrip');
    const {default: run} = await import('../wasm/dist/triangulator.js');
    await ready;
    methods.earstrip = d => earstrip(d.vertices, d.holes, 2);
    methods.triangulator = d => run(d.vertices, d.holes, 2, 'evenodd').triangles;
} else {
    methods.earcut = d => earcut(d.vertices, d.holes, 2);
    if (process.argv[2]) {
        const previous = (await import(pathToFileURL(process.argv[2]))).default;
        methods.previous = d => previous(d.vertices, d.holes, 2, 'evenodd').triangles;
    }
    methods.triangulator = d => triangulate(d.vertices, d.holes, 2, 'evenodd').triangles;
}
const names = Object.keys(methods), runs = Object.values(methods);
let checksum = 0;
function measure(set, run, repeats) {
    const start = performance.now();
    for (let i = 0; i < repeats; i++) {
        for (const d of set) checksum += run(d).length;
    }
    return 1e6 * (performance.now() - start) / (set.length * repeats);
}

function group(lo, hi) {
    const set = rings.filter(d => d.vertices.length >= 2 * lo && d.vertices.length <= 2 * hi);
    const row = {rings: set.length};
    if (!wasm) row.direct = 0;
    for (const d of set) {
        if (!wasm && fan(d.vertices, 2)) row.direct++;
        const area = polygonArea(d);
        for (const run of runs) {
            const triangles = run(d);
            assert.equal(triangles.length % 3, 0);
            assert.ok(triangles.every(i => Number.isInteger(i) && i >= 0 && 2*i < d.vertices.length));
            assert.equal(trianglesArea({vertices: d.vertices, triangles}), area);
        }
    }
    const times = runs.map(() => []);
    const repeats = Math.ceil(16000 / set.length);
    for (let pass = 0; pass < 19; pass++) {
        for (let j = 0; j < runs.length; j++) {
            const k = (j + pass) % runs.length;
            const ns = measure(set, runs[k], repeats);
            if (pass >= 4) times[k].push(ns);
        }
    }
    const median = times.map(t => t.sort((a, b) => a - b)[7]);
    names.forEach((name, i) => { row[name] = +median[i].toFixed(1); });
    row[names[0] + ' / triangulator'] = (median[0] / median.at(-1)).toFixed(2) + 'x';
    return row;
}

console.log(process.version, 'V8', process.versions.v8, 'median ns per ring');
const rows = {};
for (const [lo, hi] of [[3, 4], [5, 8], [9, 12], [13, 16]]) rows[lo + '–' + hi] = group(lo, hi);
for (let i = 3; i <= 16; i++) rows[i + ' vertices'] = group(i, i);
console.table(rows);
console.log('checksum', checksum);
