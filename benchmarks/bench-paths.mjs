// node benchmarks/bench-paths.mjs [previous.js [current.js]]
import {pathToFileURL} from 'node:url';
import {readTilesFixture, splitChain, touchingSquares} from '../fixtures/index.mjs';
import triangulate from '../js/src/index.js';

const runs = [];
if (process.argv[2] === '--ts') {
    runs.push((await import('../ts/dist/index.js')).default);
} else {
    for (const file of process.argv.slice(2, 4)) runs.push((await import(pathToFileURL(file))).default);
    if (runs.length < 2) runs.push(triangulate);
}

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

// Same-winding squares exercise pairs of edges that leave the fill unchanged.
function nestedSquares(count) {
    const vertices = [], holes = [];
    for (let r = count; r > 0; r--) {
        if (r < count) holes.push(vertices.length / 2);
        vertices.push(-r, -r, r, -r, r, r, -r, r);
    }
    return {vertices, holes};
}

// This orientation forces exact replay for 7,620 crossings.
const star = [];
for (let i = 0; i < 127; i++) {
    const t = 2 * Math.PI * (i * 61 % 127) / 127;
    star.push(100 * Math.sin(t), 80 * Math.cos(t));
}

const tiles = readTilesFixture();
const large = tiles.filter(d => d.vertices.length > 256);
const groups = {
    'Figure eights 16–128': figures(16, 113, 3000),
    'Figure eights 129–368': figures(129, 240, 700),
    'Fractional tiles 129+': large.map(d => ({vertices: Array.from(d.vertices, x => x * 0.123), holes: d.holes})),
    'Integer tiles, all sizes': tiles,
    'Touching squares 112': Array(1000).fill(touchingSquares(28)),
    'Touching squares 1024': Array(100).fill(touchingSquares(256)),
    'Nested squares 1024': Array(60).fill(nestedSquares(256)),
    'Closed figure eights': figures(500, 1, 200).map(({vertices, holes}) => ({
        vertices: [...vertices, vertices[0], vertices[1]], holes
    })),
    'Long chain, 400 holes': [splitChain(400)],
    'Long chain, 800 holes': [splitChain(800)],
    'Long chain, 1600 holes': [splitChain(1600)],
    'Dense star 127': [{vertices: star, holes: []}]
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
