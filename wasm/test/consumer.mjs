import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createTriangulator} from 'triangulator-wasm/loader';

// Embedded entry points must work without fetching assets
globalThis.fetch = () => { throw Error('Unexpected fetch'); };
const speed = await import('triangulator-wasm');
const compact = await import('triangulator-wasm/compact');
const bow = new Float32Array([0, 0, 1, 4, 4, 2, 0, 4, 3, 4, 0, 4]);
const square = [0, 0, 8, 0, 8, 8, 0, 8, 2, 2, 6, 2, 6, 6, 2, 6];
const expected = speed.default(bow, null, 3);
assert.deepEqual(Array.from(expected.vertices), [...bow, 2, 2, 0]);
assert.equal(expected.triangles.length, 6);

for (const [entry, filename] of [[speed, 'triangulator.wasm'], [compact, 'triangulator.compact.wasm']]) {
    assert.equal(entry.default, entry.triangulate);
    const bytes = readFileSync(new URL(import.meta.resolve('triangulator-wasm/' + filename)));
    const module = await WebAssembly.compile(bytes);
    assert.deepEqual(WebAssembly.Module.imports(module), []);
    for (const run of [entry.default, createTriangulator(bytes), createTriangulator(module), entry.createTriangulator(module)]) {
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
