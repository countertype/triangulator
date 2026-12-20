// node benchmarks/bench-batch.mjs [workers]
import {availableParallelism} from 'node:os';
import assert from 'node:assert/strict';
import triangulate from 'triangulator';
import {BatchTriangulator} from 'triangulator/batch';
import {readTilesFixture, randomCases} from '../fixtures/index.mjs';

const workers = Number(process.argv[2] ?? Math.min(8, availableParallelism()));
const pool = new BatchTriangulator(workers);
const serial = polygons => polygons.map(p => triangulate(p.vertices, p.holes));
const median = times => times.sort((a, b) => a - b)[times.length >> 1];

function verify(polygons, results) {
    assert.equal(results.length, polygons.length);
    for (let i = 0; i < polygons.length; i++) {
        const {vertices, holes} = polygons[i], actual = results.get(i);
        const expected = triangulate(vertices, holes);
        if (!expected) assert.equal(actual, null);
        else {
            assert.deepEqual(Array.from(actual.triangles), expected.triangles);
            assert.deepEqual(Array.from(actual.vertices), Array.from(expected.vertices));
        }
    }
}

console.log(process.version, 'V8', process.versions.v8, workers, 'workers');
try {
    for (const [name, polygons] of [['tiles', readTilesFixture()], ['random', [...randomCases(20000)]]]) {
        const start = performance.now();
        const first = await pool.triangulate(polygons);
        console.log(name, 'first batch ms', (performance.now() - start).toFixed(2));
        verify(polygons, first);
        const times = [[], []];
        for (let round = 0; round < 11; round++) {
            for (let j = 0; j < 2; j++) {
                const i = (round + j) % 2, start = performance.now();
                const result = i ? await pool.triangulate(polygons) : serial(polygons);
                const elapsed = performance.now() - start;
                assert.equal(result.length, polygons.length);
                if (round >= 2) times[i].push(elapsed);
            }
        }
        const [one, many] = times.map(median);
        console.log(name, polygons.length, 'serial ms', one.toFixed(2), 'batch ms', many.toFixed(2), (one / many).toFixed(2) + 'x');
    }
} finally {
    await pool.close();
}
