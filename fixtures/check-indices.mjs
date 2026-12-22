import assert from 'node:assert/strict';

export function checkFaces(vertices, indices, area, dim = 2) {
    assert.ok(Array.isArray(indices));
    assert.equal(indices.length % 3, 0);
    let twice = 0;
    for (let i = 0; i < indices.length; i += 3) {
        const a = dim * indices[i], b = dim * indices[i + 1], c = dim * indices[i + 2];
        const turn = (vertices[b] - vertices[a]) * (vertices[c + 1] - vertices[a + 1])
            - (vertices[b + 1] - vertices[a + 1]) * (vertices[c] - vertices[a]);
        assert.ok(turn > 0);
        twice += turn;
    }
    assert.ok(indices.every(i => Number.isInteger(i) && i >= 0 && dim * i < vertices.length));
    assert.ok(Math.abs(twice / 2 - area) <= 1e-10 * Math.max(1, area));
}

export function checkIndices(run) {
    const outer = [[0, 0], [8, 0], [8, 8], [0, 8]];
    const hole = [[2, 2], [6, 2], [6, 6], [2, 6]];
    for (const a of [outer, outer.slice().reverse()]) {
        for (const b of [hole, hole.slice().reverse()]) {
            const data = new Float64Array([...a, ...b].flatMap(([x,y]) => [x, y, 42]));
            const indices = run(data, new Uint32Array([4]), 3);
            checkFaces(data, indices, 48, 3);
            assert.equal(indices.length, 24);
        }
    }
    for (const n of [3, 4, 5, 6, 7, 8, 9, 16, 17, 128, 129]) {
        for (const sign of [1, -1, 1]) {
            const data = Object.freeze(Array.from({length: n}, (_, i) => {
                const angle = 2 * Math.PI * i / n;
                return [Math.cos(angle), sign * Math.sin(angle)];
            }).flat());
            const indices = run(data);
            checkFaces(data, indices, n * Math.sin(2 * Math.PI / n) / 2);
            indices.fill(-1);
            checkFaces(data, run(data, null), n * Math.sin(2 * Math.PI / n) / 2);
        }
    }
    const concave = [[0, 0], [4, 0], [1, 1], [0, 4]];
    for (let i = 0; i < 4; i++) {
        checkFaces(concave.flat(), run(concave.flat()), 4);
        const reversed = concave.slice().reverse().flat();
        checkFaces(reversed, run(reversed), 4);
        concave.push(concave.shift());
    }
    assert.equal(run([0, 0, 4, 4, 0, 4, 4, 0]), null);
    assert.equal(run([...outer.flat(), 4, 4], [4]), null);
    assert.equal(run([0, 0, 0, 1, Infinity, 1]), null);
    assert.equal(run(outer.flat(), [3.5]), null);
    assert.equal(run(outer.flat(), [], 1), null);
    assert.equal(run([]), null);
}
