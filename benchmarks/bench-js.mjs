// Run npm run bench [-- rounds] from the root. See js/README.md for the comparison
import {poly2triIndices, cdtIndices} from './polygon-adapters.mjs';
import Delaunator from 'delaunator';
import libtess from './bench-libtess-ts.mjs';
import earcut from '../fixtures/earcut/earcut.js';
import triangulate from '../js/src/index.js';
import {readTilesFixture} from '../fixtures/index.mjs';
import {groupTiles, polygonArea, sample} from './sample.mjs';
import {trianglesArea} from '../fixtures/areas.mjs';

const rounds = Number(process.argv[2] || 15);
if (!Number.isInteger(rounds) || rounds < 1) throw new Error('Expected a positive number of passes');

const libraries = {
    earcut: d => earcut(d.vertices, d.holes, 2),
    'libtess-ts': d => libtess(d.vertices, d.holes).triangles,
    poly2tri: poly2triIndices,
    cdt2d: cdtIndices,
    delaunator: d => new Delaunator(d.vertices).triangles,
    triangulator: d => triangulate(d.vertices, d.holes).triangles
};

const groups = groupTiles(readTilesFixture());

console.log(process.version, 'V8', process.versions.v8, rounds, 'passes');
console.log('| group | count | ' + Object.keys(libraries).join(' | ') + ' |');
console.log('|---|--:|' + '--:|'.repeat(Object.keys(libraries).length));
let sink = 0;
for (const [name, group] of Object.entries(groups)) {
    const set = sample(group), count = set.length;
    const areas = set.map(polygonArea);
    const times = {}, methods = [];
    for (const [label, run] of Object.entries(libraries)) {
        if (label === 'delaunator' && name !== 'convex') { times[label] = '—'; continue; }
        let failed = 0;
        for (const [i, d] of set.entries()) {
            try {
                const triangles = run(d);
                if (triangles.length % 3 || triangles.some(v => !Number.isInteger(v) || v < 0 || v * 2 >= d.vertices.length) ||
                    trianglesArea({vertices: d.vertices, triangles}) !== areas[i]) failed++;
            } catch (err) {
                if (!failed) console.warn(name, label, err.message);
                failed++;
            }
        }
        if (failed) { times[label] = failed + ' failed'; continue; }
        methods.push([label, run]);
        times[label] = Infinity;
    }
    for (let r = 0; r < rounds + 2; r++) for (let j = 0; j < methods.length; j++) {
        const [label, run] = methods[(j + r) % methods.length];
        const start = performance.now();
        for (const d of set) sink += run(d).length;
        const ms = performance.now() - start;
        if (r >= 2) times[label] = Math.min(times[label], ms);
    }
    console.log('|', [name, count, ...Object.values(times).map(v => typeof v === 'number' ? v.toFixed(2) : v)].join(' | '), '|');
}
console.log('checksum', sink);
