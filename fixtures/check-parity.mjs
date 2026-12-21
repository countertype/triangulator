// Compare full meshes. This also exercises both compilers' handling of array types
import assert from 'node:assert/strict';
import {checkTileEdges} from './topology.mjs';
import {checkLegal} from './cdt.mjs';
import {trianglesArea} from './areas.mjs';
import {polygonArea} from '../benchmarks/sample.mjs';
import jsCdt from 'triangulator/cdt';
import tsCdt from 'triangulator-ts/cdt';
import standaloneCdt from '../js/dist/triangulator-cdt.js';
import js from '../js/src/index.js';
import ts from '../ts/dist/index.js';
import {randomCases, readCases, readTilesFixture, xy} from './index.mjs';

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
            const label = `${rule} CDT ${name} ${id ?? count}`;
            const data = dimensions > 2 ? xy({vertices, dimensions}) : vertices;
            const mesh = jsCdt(data, holes, 2, rule);
            assert.deepEqual(tsCdt(data, holes, 2, rule), mesh, label);
            assert.deepEqual(standaloneCdt(data, holes, 2, rule), mesh, label);
            if (expected) {
                assert.ok(mesh, label);
                const area = name === 'tiles' ? polygonArea({vertices: data, holes}) :
                    trianglesArea(dimensions > 2 ? js(data, holes, 2, rule) : expected);
                assert.ok(Math.abs(trianglesArea(mesh) - area) <= 1e-7 * Math.max(1, area), label);
                checkLegal(mesh, label);
                if (name === 'tiles') checkTileEdges(data, holes, mesh.triangles, label);
            } else assert.equal(mesh, null, label);
            count++;
        }
        console.log(`${rule} ${name}: ${count} matching standard and CDT meshes`);
    }
}
