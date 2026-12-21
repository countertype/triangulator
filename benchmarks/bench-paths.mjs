// node benchmarks/bench-paths.mjs [previous/js/src/index.js]
import {pathToFileURL} from 'node:url';
import {readTilesFixture, splitChain} from '../fixtures/index.mjs';
import triangulate from '../js/src/index.js';

const runs = [triangulate];
if (process.argv[2]) runs.unshift((await import(pathToFileURL(process.argv[2]))).default);

// Sample the same type of curve on either side of the fixed sweep's size limit
function figures(min, range, count) {
    return Array.from({length: count}, (_, i) => {
        const n = min + i % range, vertices = [];
        for (let k = 0; k < n; k++) {
            const t = 2 * Math.PI * k / n;
            vertices.push(100 * Math.sin(t), 80 * Math.sin(2 * t + i * 0.025));
        }
        return {vertices, holes: []};
    });
}

// A row of squares touching only at opposite corners exercises a shared
// event at every join. Translate the row across x = 0 to test search hints
function touching(count) {
    const vertices = [], holes = [];
    for (let i = 0; i < count; i++) {
        if (i) holes.push(4 * i);
        const x = i - count / 2;
        vertices.push(x, i, x + 1, i, x + 1, i + 1, x, i + 1);
    }
    return {vertices, holes};
}

const tiles = readTilesFixture();
const large = tiles.filter(d => d.vertices.length > 256);
const groups = {
    'Figure eights 16–128': figures(16, 113, 3000),
    'Figure eights 129–368': figures(129, 240, 700),
    'Scaled tiles 129+': large.map(d => ({vertices: Array.from(d.vertices, x => x * 0.123), holes: d.holes})),
    'Original tiles': tiles,
    'Touching squares 112': Array(1000).fill(touching(28)),
    'Touching squares 1024': Array(100).fill(touching(256)),
    'Closed figure eights': figures(500, 1, 200).map(({vertices, holes}) => ({
        vertices: [...vertices, vertices[0], vertices[1]], holes
    })),
    'Long chain, 400 holes': [splitChain(400)],
    'Long chain, 800 holes': [splitChain(800)],
    'Long chain, 1600 holes': [splitChain(1600)]
};

function measure(set) {
    const times = runs.map(() => []);
    for (let round = 0; round < 21; round++) {
        for (let j = 0; j < runs.length; j++) {
            const i = (round + j) % runs.length, run = runs[i];
            const start = performance.now();
            for (const d of set) {
                if (!run(d.vertices, d.holes, 2)) throw Error('Unexpected triangulation failure');
            }
            if (round >= 4) times[i].push(performance.now() - start);
        }
    }
    const medians = times.map(t => t.sort((a, b) => a - b)[8]);
    const current = medians.at(-1);
    const row = {polygons: set.length, 'current ms': current.toFixed(2)};
    if (runs.length > 1) {
        row['previous ms'] = medians[0].toFixed(2);
        row['time change'] = (100 * (current / medians[0] - 1)).toFixed(1) + '%';
    }
    return row;
}

console.log(process.version, 'V8', process.versions.v8);
console.table(Object.fromEntries(Object.entries(groups).map(([name, set]) => [name, measure(set)])));
