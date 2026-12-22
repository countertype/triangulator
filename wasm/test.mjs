import {checkCdt, checkLegal} from '../fixtures/cdt.mjs';
import {checkEvents} from '../fixtures/check-events.mjs';
import assert from 'node:assert/strict';
import {checkTopology, checkTileEdges} from '../fixtures/topology.mjs';
import {readFileSync} from 'node:fs';
import {readCases, readTilesFixture, randomCases, xy} from '../fixtures/index.mjs';
import {trianglesArea, filledArea} from '../fixtures/areas.mjs';
import {polygonArea} from '../benchmarks/sample.mjs';
import js from '../js/src/index.js';
import {createTriangulator} from './index.js';
import triangulate from './dist/triangulator.js';
import standalone, {triangulate as named} from '../standalone/triangulator-wasm.js';
import cdt, {cdt as namedCdt} from './dist/triangulator-cdt.js';
import standaloneCdt, {cdt as standaloneNamedCdt} from '../standalone/triangulator-wasm-cdt.js';

assert.equal(standalone, named);
assert.equal(cdt, namedCdt);
assert.equal(standaloneCdt, standaloneNamedCdt);

const bytes = readFileSync(new URL('./dist/triangulator.wasm', import.meta.url));
const module = new WebAssembly.Module(bytes);
assert.deepEqual(WebAssembly.Module.imports(module), []);
const raw = createTriangulator(module);
const bow = new Float32Array([0, 0, 7, 4, 4, 8, 0, 4, 9, 4, 0, 10]);
const expected = [...bow, 2, 2, 0];
const first = triangulate(bow, [], 3);
assert.deepEqual([...first.vertices], expected);
assert.deepEqual(raw(bow, [], 3), first);
assert.deepEqual(standalone(bow, [], 3), first);
assert.deepEqual(createTriangulator(bytes)(bow, [], 3), first);
const saved = first.triangles.slice();
assert.equal(triangulate([1, 0, 0, 2]), null);
assert.equal(triangulate([0, 0, 1, 0, NaN, 1]), null);
assert.equal(triangulate(bow, null, 0), null);
assert.equal(triangulate(bow, [-1]), null);
assert.equal(triangulate([0, 0, 1, 0, 0, 1, 9]), null);

// Compare the loader’s short arrays with the indices in the binary. A
// caller may edit a returned mesh before another call with the same shape
const direct = new WebAssembly.Instance(module).exports;
function binaryIndices(vertices) {
    const layout = direct.prepare(vertices.length, 0) >>> 2;
    const input = new Uint32Array(direct.memory.buffer)[layout] >>> 3;
    new Float64Array(direct.memory.buffer).set(vertices, input);
    assert.ok(direct.run(vertices.length, 0, 2, false));
    const words = new Uint32Array(direct.memory.buffer);
    const start = words[layout + 2] >>> 2;
    return Array.from(words.subarray(start, start + words[layout + 3]));
}

// Clockwise rings use every bit of the turn mask at 32 vertices. Check
// both sides of the cutoff before a larger call grows the workspace
for (const n of [5, 6, 7, 8, 9, 12, 13, 31, 32, 33]) {
    for (const sign of [-1, 1]) {
        const vertices = Array.from({length: n}, (_, i) => {
            const a = sign * i * 2 * Math.PI / n;
            return [Math.cos(a), Math.sin(a)];
        }).flat();
        const mesh = triangulate(vertices);
        assert.equal(mesh.triangles.length, 3 * (n - 2));
        assert.deepEqual(raw(vertices), mesh);
        const indices = binaryIndices(vertices);
        assert.deepEqual(mesh.triangles, indices);
        const changed = triangulate(vertices);
        changed.triangles.fill(0);
        assert.deepEqual(mesh.triangles, indices);
        assert.deepEqual(triangulate(vertices).triangles, indices);
        // A reflex corner changes the diagonals even at the same vertex count
        const dent = vertices.slice();
        dent[2] = dent[3] = 0;
        assert.deepEqual(triangulate(dent).triangles, binaryIndices(dent));
        assert.ok(Math.abs(trianglesArea(mesh) - n * Math.sin(2 * Math.PI / n) / 2) < 1e-10);
    }
}

// Force memory growth in both the input and output workspaces
const circle = new Float64Array(200000);
for (let i = 0; i < circle.length; i += 2) {
    const a = 2 * Math.PI * i / circle.length;
    circle[i] = Math.cos(a);
    circle[i + 1] = Math.sin(a);
}
const large = triangulate(circle);
assert.equal(large.vertices, circle);
assert.equal(large.triangles.length, 3 * (circle.length / 2 - 2));
assert.deepEqual(triangulate(bow, [], 3), first);
assert.deepEqual([...first.vertices], expected);
assert.deepEqual(first.triangles, saved);

// The wide diamond leaves a thin triangle on the sweep frontier.
// Other regions emit triangles before the opposite vertex arrives
const diamonds = [0, 0, 144, 1, 0, 3, -144, 2], starts = [];
for (let i = 0; i < 32; i++) {
    const x = 160 + 4 * i;
    starts.push(diamonds.length / 2);
    diamonds.push(x, 0, x + 1, 1, x, 3, x - 1, 2);
}
for (const run of [raw, triangulate, standalone]) {
    const {triangles} = run(diamonds, starts);
    checkTileEdges(diamonds, starts, triangles, 'interleaved diamonds');
    // The shorter diagonal joins vertices 0 and 2 in both triangles
    const wide = triangles.filter(i => i < 4);
    assert.deepEqual(wide.sort(), [0, 0, 1, 2, 2, 3]);
}

const rawCdt = createTriangulator(readFileSync(new URL('./dist/triangulator-cdt.wasm', import.meta.url)));
for (const run of [cdt, standaloneCdt, rawCdt]) {
    checkCdt(run);
    checkEvents(run);
}

const tiles = readTilesFixture();
for (const rule of ['nonzero', 'evenodd']) {
    let count = 0;
    function check(vertices, holes, area) {
        const mesh = triangulate(vertices, holes, 2, rule);
        assert.ok(mesh);
        assert.deepEqual(raw(vertices, holes, 2, rule), mesh);
        // Different Rust versions can produce different binaries for the same mesh
        assert.deepEqual(standalone(vertices, holes, 2, rule), mesh);
        assert.equal(mesh.triangles.length % 3, 0);
        assert.ok(mesh.triangles.every(i => 2 * i < mesh.vertices.length));
        assert.ok(Math.abs(trianglesArea(mesh) - area) <= 1e-7 * Math.max(1, area));
        count++;
        return mesh;
    }
    for (const d of tiles) {
        const mesh = check(d.vertices, d.holes, polygonArea(d));
        const label = rule + ' tile ' + (count - 1);
        checkTileEdges(d.vertices, d.holes, mesh.triangles, label);
        const args = [d.vertices, d.holes, 2, rule];
        const refined = cdt(...args);
        assert.ok(refined, label);
        assert.deepEqual(rawCdt(...args), refined, label);
        assert.deepEqual(standaloneCdt(...args), refined, label);
        assert.equal(trianglesArea(refined), trianglesArea(mesh), label);
        checkTileEdges(d.vertices, d.holes, refined.triangles, label);
        checkLegal(refined, label);
    }
    for (const d of readCases()) {
        const data = xy(d), ref = js(data, d.holes, 2, rule);
        if (ref) check(data, d.holes, trianglesArea(ref));
        else assert.equal(triangulate(data, d.holes, 2, rule), null);
    }
    for (const {vertices, holes} of randomCases(2000)) {
        check(vertices, holes, filledArea(vertices, holes, rule));
    }
    const rings = [0, 0, 8, 0, 8, 8, 0, 8, 2, 2, 6, 2, 6, 6, 2, 6];
    check(rings, new Uint32Array([4]), rule === 'nonzero' ? 64 : 48);
    console.log(rule, count, 'area and index checks passed');
}

checkTopology(triangulate);
checkTopology(raw);
checkTopology(standalone);

for (const run of [raw, triangulate, standalone]) checkEvents(run);
