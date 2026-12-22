import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createTriangulator} from 'triangulator-wasm/loader';

// Both embedded entry points must work without fetching assets
globalThis.fetch = () => { throw Error('Unexpected fetch'); };
const standard = await import('triangulator-wasm');
const delaunay = await import('triangulator-wasm/cdt');
const bow = new Float32Array([0, 0, 1, 4, 4, 2, 0, 4, 3, 4, 0, 4]);
const square = [0, 0, 8, 0, 8, 8, 0, 8, 2, 2, 6, 2, 6, 6, 2, 6];

assert.equal(standard.default, standard.triangulate);
assert.equal(delaunay.default, delaunay.cdt);
for (const [entry, binary, diagonal] of [
    [standard, 'triangulator-wasm/triangulator.wasm', [0, 2]],
    [delaunay, 'triangulator-wasm/triangulator-cdt.wasm', [1, 3]]
]) {
    const expected = entry.default(bow, null, 3);
    assert.deepEqual(Array.from(expected.vertices), [...bow, 2, 2, 0]);
    assert.equal(expected.triangles.length, 6);

    const bytes = readFileSync(new URL(import.meta.resolve(binary)));
    const module = await WebAssembly.compile(bytes);
    assert.deepEqual(WebAssembly.Module.imports(module), []);
    for (const run of [entry.default, createTriangulator(bytes), createTriangulator(module), entry.createTriangulator(module)]) {
        // The shorter diagonal is 0–2. Only CDT should flip it to 1–3.
        const {triangles} = run([0, 0, 6, 0, 4, 4, 0, 1]);
        assert.deepEqual(triangles.filter((v, i) => triangles.indexOf(v) !== i).sort(), diagonal);
        const result = run(bow, null, 3);
        assert.deepEqual(result, expected);
        const hole = run(square, [4], 2, 'evenodd');
        assert.equal(hole.vertices, square);
        assert.equal(hole.triangles.length, 24);
        assert.equal(run(square, [4]).triangles.length, 6);
        assert.equal(run([0, 0]), null);
        assert.deepEqual(result, expected);
    }
}
