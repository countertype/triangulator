// Compare full meshes. This also exercises both compilers' handling of array types
import {checkEvents} from './check-events.mjs';
import assert from 'node:assert/strict';
import {checkTileEdges} from './topology.mjs';
import {checkLegal} from './cdt.mjs';
import {trianglesArea} from './areas.mjs';
import {polygonArea} from '../benchmarks/sample.mjs';
import jsCdt from 'triangulator/cdt';
import tsCdt from 'triangulator-ts/cdt';
import minified from '../standalone/triangulator.min.js';
import minifiedCdt from '../standalone/triangulator-cdt.min.js';
import standalone from '../standalone/triangulator.js';
import standaloneCdt from '../standalone/triangulator-cdt.js';
import {checkFaces} from './check-indices.mjs';
import singleIndices from '../standalone/triangulator-indices.js';
import minIndices from '../standalone/triangulator-indices.min.js';
import js, {triangulateIndices as jsIndices} from '../js/src/index.js';
import ts, {triangulateIndices as tsIndices} from '../ts/dist/index.js';
import {randomCases, readCases, readTilesFixture, splitChain, touchingSquares, xy} from './index.mjs';

const tiles = readTilesFixture();
const cases = readCases();
for (const tile of tiles) {
    const {vertices, holes} = tile;
    const indices = jsIndices(vertices, holes);
    checkFaces(vertices, indices, polygonArea(tile));
    checkTileEdges(vertices, holes, indices, 'index-only tile');
    for (const run of [tsIndices, singleIndices, minIndices]) assert.deepEqual(run(vertices, holes), indices);
}
console.log(tiles.length, 'matching index-only meshes');
for (const rule of ['nonzero', 'evenodd']) {
    for (const [name, inputs] of [['tiles', tiles], ['fixtures', cases], ['random', randomCases(30000)]]) {
        let count = 0;
        for (const {id, vertices, holes, dimensions} of inputs) {
            const expected = js(vertices, holes, dimensions, rule);
            const actual = ts(vertices, holes, dimensions, rule);
            assert.deepEqual(minified(vertices, holes, dimensions, rule), expected, `${rule} minified ${name} ${id ?? count}`);
            assert.deepEqual(actual, expected, `${rule} ${name} ${id ?? count}`);
            assert.equal(actual?.vertices === vertices, expected?.vertices === vertices);
            if (name === 'tiles') checkTileEdges(vertices, holes, actual.triangles, rule + ' tile ' + count);
            const label = `${rule} CDT ${name} ${id ?? count}`;
            const data = dimensions > 2 ? xy({vertices, dimensions}) : vertices;
            const mesh = jsCdt(data, holes, 2, rule);
            assert.deepEqual(tsCdt(data, holes, 2, rule), mesh, label);
            assert.deepEqual(standaloneCdt(data, holes, 2, rule), mesh, label);
            assert.deepEqual(minifiedCdt(data, holes, 2, rule), mesh, label);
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

// Reflect the chain to exercise both ends and cross the fixed sweep limit
for (const n of [25, 26, 320, 64]) {
    for (const sign of [1, -1]) {
        const {vertices, holes} = splitChain(n, sign);
        for (const rule of ['nonzero', 'evenodd']) {
            const label = `split chain n=${n} sign=${sign} ${rule}`;
            for (const [run, typed, single] of [[js, ts, standalone], [jsCdt, tsCdt, standaloneCdt]]) {
                const mesh = run(vertices, holes, 2, rule);
                assert.equal(mesh.vertices, vertices, label);
                assert.equal(mesh.triangles.length, 3 * (7 * n + 1), label);
                assert.equal(trianglesArea(mesh), polygonArea({vertices, holes}), label);
                checkTileEdges(vertices, holes, mesh.triangles, label);
                if (run === jsCdt) checkLegal(mesh, label);
                assert.deepEqual(typed(vertices, holes, 2, rule), mesh, label);
                assert.deepEqual(single(vertices, holes, 2, rule), mesh, label);
            }
        }
    }
}

// A short contour, consecutive duplicates and a repeated closing vertex
// leave gaps in sweep order. The intersection must still follow every input
// vertex, including those that no longer participate in the sweep
for (const n of [128, 129, 257, 64]) {
    const vertices = [-4, -4, -4, -4, 4, 4, -4, 4, 4, -4, -4, -4];
    const holes = [];
    while (vertices.length < 2 * n) {
        holes.push(vertices.length / 2);
        vertices.push(0, 0);
    }
    for (const rule of ['nonzero', 'evenodd']) {
        for (const [run, typed, single] of [[js, ts, standalone], [jsCdt, tsCdt, standaloneCdt]]) {
            const mesh = run(vertices, holes, 2, rule);
            assert.deepEqual([...mesh.vertices], [...vertices, 0, 0]);
            assert.equal(mesh.triangles.length, 6);
            assert.equal(mesh.triangles.filter(i => i === n).length, 2);
            assert.equal(trianglesArea(mesh), 32);
            assert.deepEqual(typed(vertices, holes, 2, rule), mesh);
            assert.deepEqual(single(vertices, holes, 2, rule), mesh);
        }
    }
}

// Either contour can come first at a shared point. Reversing the vertex
// sequence also reverses the two incident edges of every square
for (const count of [2, 28, 32, 33, 256, 4]) {
    const {vertices, holes} = touchingSquares(count);
    const reversed = [];
    for (let i = vertices.length - 2; i >= 0; i -= 2) reversed.push(vertices[i], vertices[i + 1]);
    for (const data of [vertices, reversed]) {
        for (const rule of ['nonzero', 'evenodd']) {
            const label = `touching squares ${count} ${rule}`;
            for (const [run, typed, single] of [[js, ts, standalone], [jsCdt, tsCdt, standaloneCdt]]) {
                const mesh = run(data, holes, 2, rule);
                assert.equal(mesh.vertices, data, label);
                assert.equal(mesh.triangles.length, 6 * count, label);
                assert.equal(trianglesArea(mesh), count, label);
                assert.equal(new Set(mesh.triangles).size, run === jsCdt ? 3 * count + 1 : 4 * count, label);
                if (run === jsCdt) checkLegal(mesh, label);
                assert.deepEqual(typed(data, holes, 2, rule), mesh, label);
                assert.deepEqual(single(data, holes, 2, rule), mesh, label);
            }
        }
    }
}

for (const run of [js, ts, standalone, minified, jsCdt, tsCdt, standaloneCdt, minifiedCdt]) checkEvents(run);
