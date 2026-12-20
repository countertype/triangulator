// Compare full meshes. This also exercises both compilers' handling of array types
import assert from 'node:assert/strict';
import {checkTileEdges} from './topology.mjs';
import js from '../js/src/index.js';
import ts from '../ts/dist/index.js';
import {randomCases, readCases, readTilesFixture} from './index.mjs';

const tiles = readTilesFixture();
const cases = readCases();
for (const rule of ['nonzero', 'evenodd']) {
    for (const [name, inputs] of [['tiles', tiles], ['fixtures', cases], ['random', randomCases(30000)]]) {
        let count = 0;
        for (const {id, vertices, holes, dimensions} of inputs) {
            const expected = js(vertices, holes, dimensions, rule);
            const actual = ts(vertices, holes, dimensions, rule);
            assert.deepEqual(actual, expected, `${rule} ${name} ${id ?? count}`);
            assert.equal(actual?.vertices === vertices, expected?.vertices === vertices);
            if (name === 'tiles') checkTileEdges(vertices, holes, actual.triangles, rule + ' tile ' + count);
            count++;
        }
        console.log(`${rule} ${name}: ${count} matching JS and TS results`);
    }
}
