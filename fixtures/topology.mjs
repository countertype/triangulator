import assert from 'node:assert/strict';
import {trianglesArea} from './areas.mjs';

// For disjoint simple boundaries, each input segment must occur once and
// each interior edge twice. Area alone misses a long edge facing two short ones
function checkEdges(vertices, holes, triangles, label, boundary = null) {
    const n = vertices.length / 2;
    const edge = (a, b) => Math.min(a, b) * n + Math.max(a, b);
    const counts = new Map();
    assert.equal(triangles.length % 3, 0, label);
    for (let i = 0; i < triangles.length; i += 3) {
        const a = 2 * triangles[i], b = 2 * triangles[i + 1], c = 2 * triangles[i + 2];
        const turn = (vertices[b] - vertices[a]) * (vertices[c + 1] - vertices[a + 1]) -
            (vertices[b + 1] - vertices[a + 1]) * (vertices[c] - vertices[a]);
        assert.ok(turn, label);
        for (let j = 0; j < 3; j++) {
            const key = edge(triangles[i + j], triangles[i + (j + 1) % 3]);
            counts.set(key, (counts.get(key) ?? 0) + 1);
        }
    }
    let start = 0;
    for (const end of [...holes, boundary?.length ?? n]) {
        for (let i = start, j = end - 1; i < end; j = i++) {
            const key = edge(boundary?.[j] ?? j, boundary?.[i] ?? i);
            assert.equal(counts.get(key), 1, label + ' boundary ' + j + '-' + i);
            counts.delete(key);
        }
        start = end;
    }
    for (const count of counts.values()) assert.equal(count, 2, label);
}

// Repeated coordinates can have several valid representatives in a mesh
export function checkTileEdges(vertices, holes, triangles, label) {
    const seen = new Set();
    for (let i = 0; i < vertices.length; i += 2) {
        const key = vertices[i] + ',' + vertices[i + 1];
        if (seen.has(key)) return;
        seen.add(key);
    }
    checkEdges(vertices, holes, triangles, label);
}

// Exercise both sides of the fixed sweep limit and long runs of straight
// corners. Reflecting all contours keeps the holes under both fill rules
export function checkTopology(triangulate) {
    // A bow tie with a midpoint on each horizontal edge. Both lobes
    // share the new vertex at (4, 4), which splits two boundary edges
    const bow = [0, 0, 8, 8, 4, 8, 0, 8, 8, 0, 4, 0];
    for (const rule of ['evenodd', 'nonzero']) {
        const mesh = triangulate(bow, [], 2, rule);
        assert.deepEqual([...mesh.vertices], [...bow, 4, 4]);
        assert.equal(trianglesArea(mesh), 32);
        checkEdges(mesh.vertices, [], mesh.triangles, rule, [0, 6, 1, 2, 3, 6, 4, 5]);
    }

    for (const n of [12, 13, 127, 128, 129, 257, 12]) {
        const outer = [[0, 0]];
        for (let i = 1; i <= n - 12; i++) outer.push([i, 0]);
        outer.push([256, 0], [256, 20], [0, 20]);
        const hole = x => [[x, 2], [x, 5], [x + 3, 5], [x + 3, 2]];
        for (const sign of [1, -1]) {
            for (const swap of [false, true]) {
                const rings = [outer, hole(2), hole(6)];
                if (sign < 0) rings.reverse();
                const vertices = rings.flat().flatMap(([x, y]) => swap ? [y, x * sign] : [x * sign, y]);
                const holes = [rings[0].length, rings[0].length + rings[1].length];
                for (const rule of ['evenodd', 'nonzero']) {
                    const label = `aligned holes n=${n} sign=${sign} swap=${swap} ${rule}`;
                    const mesh = triangulate(vertices, holes, 2, rule);
                    assert.equal(mesh.vertices.length, vertices.length, label);
                    assert.equal(mesh.triangles.length, 3 * (n + 2), label);
                    assert.equal(trianglesArea(mesh), 256 * 20 - 18, label);
                    checkEdges(vertices, holes, mesh.triangles, label);
                }
            }
        }
    }
}
