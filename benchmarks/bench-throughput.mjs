// Run in three fresh processes with starting positions 0, 1 and 2.
import earcut from '../fixtures/earcut/earcut.js';
import triangulate, {triangulateIndices} from '../js/src/index.js';
import minified from '../standalone/triangulator.min.js';
import {readTilesFixture} from '../fixtures/index.mjs';
import {trianglesArea} from '../fixtures/areas.mjs';
import {groupTiles, polygonArea, sample} from './sample.mjs';

const indices = process.argv.includes('--indices');
const offset = Number(process.argv.slice(2).find(arg => arg !== '--indices') ?? 0);
if (![0, 1, 2].includes(offset)) throw Error('Expected starting position 0, 1 or 2');
const tiles = readTilesFixture();
const groups = groupTiles(tiles);
const methods = [
    p => earcut(p.vertices, p.holes),
    p => triangulate(p.vertices, p.holes, 2, 'evenodd').triangles,
    indices ? p => triangulateIndices(p.vertices, p.holes) : p => minified(p.vertices, p.holes, 2, 'evenodd').triangles
];
let checksum = 0;

function measure(set, repeats) {
    const times = methods.map(() => []);
    for (const p of set) {
        const area = polygonArea(p);
        for (const run of methods) {
            const triangles = run(p);
            if (!triangles || triangles.length % 3 ||
                triangles.some(i => !Number.isInteger(i) || i < 0 || i * 2 >= p.vertices.length) ||
                trianglesArea({vertices: p.vertices, triangles}) !== area) throw Error('Invalid mesh');
        }
    }
    for (let pass = 0; pass < 13; pass++) {
        for (let j = 0; j < methods.length; j++) {
            const i = (pass + j + offset) % methods.length, run = methods[i];
            const start = performance.now();
            for (let k = 0; k < repeats; k++) {
                for (const p of set) checksum += run(p).length;
            }
            if (pass >= 4) times[i].push((performance.now() - start) / repeats);
        }
    }
    const [earcut, js, third] = times.map(t => t.sort((a, b) => a - b)[4]);
    return {polygons: set.length, 'Earcut ms': earcut.toFixed(4), 'JS ms': js.toFixed(4),
        [indices ? 'Index-only ms' : 'Minified ms']: third.toFixed(4), 'JS throughput vs Earcut': (earcut / js).toFixed(2) + '×'};
}

console.log(process.version, 'V8', process.versions.v8);
console.table({
    convex: measure(sample(groups.convex), 64),
    other: measure(sample(groups.other), 16),
    holes: measure(sample(groups.holes), 4),
    large: measure(sample(groups.large), 1),
    all: measure(tiles, 1)
});
console.log('checksum', checksum);
