// Each process imports one implementation so neither inherits a warmed module or call site
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {readTilesFixture} from '../fixtures/index.mjs';
import {groupTiles, sample} from './sample.mjs';

const modules = {
    triangulator: '../wasm/dist/triangulator.js',
    compact: '../wasm/dist/triangulator.compact.js',
    Earstrip: 'earstrip'
};

if (process.argv[2]) {
    const set = JSON.parse(readFileSync(0, 'utf8'));
    const start = performance.now();
    const module = await import(modules[process.argv[2]]);
    await module.ready;
    const run = module.default, ready = performance.now();
    let first, indices = 0;
    for (let i = 0; i < set.length; i++) {
        const {vertices, holes} = set[i];
        const result = run(vertices, holes, 2, 'evenodd');
        if (!i) first = performance.now();
        indices += (result.triangles ?? result).length;
    }
    const end = performance.now();
    if (indices !== set.reduce((n, d) => n + 3 * (d.vertices.length / 2 - 2), 0)) throw Error('Unexpected triangle count');
    console.log(JSON.stringify({import: ready - start, first: first - ready, batch: end - ready, total: end - start}));
} else {
    const input = JSON.stringify(sample(groupTiles(readTilesFixture()).convex));
    const runs = Array.from({length: 3}, () => measure(input));
    const results = {};
    for (const name of Object.keys(modules)) {
        const row = results[name] = {};
        for (const key of Object.keys(runs[0][name])) {
            row[key] = median(runs.map(run => run[name][key])).toFixed(3);
        }
    }
    console.log(process.version, 'V8', process.versions.v8, 'median ms over 3 runs of 15 fresh processes per build');
    console.table(results);
}

function median(values) {
    return values.sort((a, b) => a - b)[values.length >> 1];
}

function measure(input) {
    const names = Object.keys(modules), results = {};
    for (let pass = 0; pass < 15; pass++) {
        for (let j = 0; j < names.length; j++) {
            const name = names[(pass + j) % names.length];
            const row = JSON.parse(execFileSync(process.execPath, [fileURLToPath(import.meta.url), name], {input, encoding: 'utf8'}));
            const times = results[name] ??= {};
            for (const [key, ms] of Object.entries(row)) (times[key] ??= []).push(ms);
        }
    }
    for (const times of Object.values(results)) {
        for (const key in times) times[key] = median(times[key]);
    }
    return results;
}
