// Run npm run bench:wasm from the repo root
import {readFileSync} from 'node:fs';
import earstrip, {ready} from 'earstrip';
import earcut from '../fixtures/earcut/earcut.js';
import {readTilesFixture} from '../fixtures/index.mjs';
import {trianglesArea} from '../fixtures/areas.mjs';
import js from '../js/src/index.js';
import ts from '../ts/dist/index.js';
import wasm from '../wasm/dist/triangulator.js';
import compact from '../wasm/dist/triangulator.compact.js';
import {groupTiles, polygonArea, sample} from './sample.mjs';

await ready;
const version = JSON.parse(readFileSync(new URL('./package.json', import.meta.resolve('earstrip')))).version;
const methods = [
    ['Earcut JS', d => earcut(d.vertices, d.holes, 2)],
    ['triangulator JS', d => js(d.vertices, d.holes, 2, 'evenodd').triangles],
    ['triangulator TS', d => ts(d.vertices, d.holes, 2, 'evenodd').triangles],
    ['Earstrip WASM', d => earstrip(d.vertices, d.holes, 2)],
    ['Compact WASM', d => compact(d.vertices, d.holes, 2, 'evenodd').triangles],
    ['triangulator WASM', d => wasm(d.vertices, d.holes, 2, 'evenodd').triangles]
];

const tiles = readTilesFixture();
const groups = groupTiles(tiles);
let checksum = 0;
function measure(set, repeats) {
    const times = methods.map(() => []);
    const failures = methods.map(() => 0);
    for (const d of set) {
        const area = polygonArea(d);
        for (const [i, [, run]] of methods.entries()) {
            try {
                const triangles = run(d);
                if (triangles.length % 3 || triangles.some(v => !Number.isInteger(v) || v < 0 || 2 * v >= d.vertices.length) ||
                    trianglesArea({vertices: d.vertices, triangles}) !== area) failures[i]++;
            } catch {
                failures[i]++;
            }
        }
    }
    // Every method returns an owned triangle list. Include all per-call copies
    for (let pass = 0; pass < 19; pass++) {
        for (let j = 0; j < methods.length; j++) {
            const i = (pass + j) % methods.length;
            if (failures[i]) continue;
            const run = methods[i][1], start = performance.now();
            for (let r = 0; r < repeats; r++) {
                for (const d of set) checksum += run(d).length;
            }
            if (pass >= 4) times[i].push((performance.now() - start) / repeats);
        }
    }
    const result = {count: set.length};
    for (const [i, [label]] of methods.entries()) {
        result[label] = failures[i] ? failures[i] + ' failed' : times[i].sort((a, b) => a - b)[7].toFixed(3);
    }
    return result;
}

console.log(process.version, 'V8', process.versions.v8, 'Earstrip', version, 'median ms over 15 passes');
console.table({
    convex: measure(sample(groups.convex), 64),
    other: measure(sample(groups.other), 16),
    holes: measure(sample(groups.holes), 4),
    large: measure(sample(groups.large), 1),
    all: measure(tiles, 1)
});
console.log('checksum', checksum);
