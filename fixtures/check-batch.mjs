import assert from 'node:assert/strict';
import test from 'node:test';
import {execFileSync} from 'node:child_process';
import {randomCases} from './index.mjs';

for (const name of ['triangulator', 'triangulator-ts']) {
    const {default: triangulate} = await import(name);
    const {BatchTriangulator} = await import(name + '/batch');

    test(name + ' batches agree with serial calls and retain earlier results', async () => {
        const square = [0, 0, 8, 0, 8, 8, 0, 8, 2, 2, 6, 2, 6, 6, 2, 6];
        const inputs = [
            {vertices: new Float32Array([0, 0, 7, 4, 4, 7, 0, 4, 7, 4, 0, 7]), dim: 3},
            {vertices: square, holes: new Uint32Array([4])},
            {vertices: square, holes: [4], rule: 'evenodd'},
            {vertices: [0, 0]},
            {vertices: [0, 0, 1, 1, 2, 2]},
            {vertices: [0, 0, NaN, 1, 4, 0]},
            ...Array.from(randomCases(500), (p, i) => ({...p, rule: i % 2 ? 'evenodd' : 'nonzero'}))
        ];
        const pool = new BatchTriangulator(3);
        try {
            const pending = pool.triangulate(inputs);
            await assert.rejects(pool.triangulate(inputs), /already running/);
            const results = await pending;
            assert.equal(results.length, inputs.length);
            assert.throws(() => results.get(-1), RangeError);
            assert.throws(() => results.get(inputs.length), RangeError);
            assert.equal((await pool.triangulate([])).length, 0);
            const next = await pool.triangulate([{vertices: square, dim: 0}, inputs[1]]);
            assert.equal(next.get(0), null);
            next.get(1).vertices[0] = 99;
            assert.equal(square[0], 0);
            let i = 0;
            for (const result of results) {
                const {vertices, holes, dim, rule} = inputs[i++];
                const expected = triangulate(vertices, holes, dim, rule);
                if (!expected) {
                    assert.equal(result, null);
                    continue;
                }
                assert.ok(result.vertices instanceof Float64Array);
                assert.ok(result.triangles instanceof Uint32Array);
                assert.deepEqual(Array.from(result.vertices), Array.from(expected.vertices));
                assert.deepEqual(Array.from(result.triangles), expected.triangles);
            }
            assert.equal(i, inputs.length);
        } finally {
            await pool.close();
        }
        await assert.rejects(pool.triangulate([]), /closed/);
    });

    test(name + ' reuses workers across standard and CDT batches', async () => {
        const {cdt} = await import(name + '/cdt');
        const pool = new BatchTriangulator(2);
        const jobs = [
            {vertices: [0, 0, 9, 0, 7, 1, 0, 4]},
            {vertices: [0, 0, 1, 8, 8, 2, 0, 8, 3, 8, 0, 4], dim: 3},
            {vertices: [0, 0, 8, 0, 8, 8, 0, 8, 2, 2, 6, 2, 6, 6, 2, 6], holes: [4], rule: 'evenodd'},
            {vertices: [0, 0]},
            ...randomCases(100)
        ];
        try {
            const first = await pool.triangulate(jobs);
            const pending = pool.cdt(jobs);
            await assert.rejects(pool.triangulate(jobs), /already running/);
            const refined = await pending;
            const last = await pool.triangulate(jobs);
            for (const [i, {vertices, holes, dim, rule}] of jobs.entries()) {
                assert.deepEqual(first.get(i), last.get(i));
                const expected = cdt(vertices, holes, dim, rule);
                const mesh = refined.get(i);
                if (!expected) assert.equal(mesh, null);
                else {
                    assert.deepEqual([...mesh.triangles], expected.triangles);
                    assert.deepEqual([...mesh.vertices], Array.from(expected.vertices));
                }
            }
        } finally {
            await pool.close();
        }
        await assert.rejects(pool.cdt([]), /closed/);
    });

    test(name + ' pool shutdown and invalid worker counts', async () => {
        assert.throws(() => new BatchTriangulator(0), RangeError);
        const pool = new BatchTriangulator(1);
        const pending = pool.triangulate([{vertices: [0, 0, 1, 0, 0, 1]}]);
        await Promise.all([assert.rejects(pending, /exited/), pool.close()]);
        await pool.close();
    });
}

test('workers launched from a Node module on stdin', () => {
    execFileSync(process.execPath, ['--input-type=module'], {
        input: `
            import {BatchTriangulator} from 'triangulator/batch';
            const pool = new BatchTriangulator(1);
            try {
                const results = await pool.triangulate([{vertices: [0, 0, 1, 0, 0, 1]}]);
                if (results.get(0).triangles.length !== 3) throw Error('Missing triangle');
            } finally {
                await pool.close();
            }
        `
    });
});
