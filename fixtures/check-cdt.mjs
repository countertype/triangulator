// Recreate the reference meshes used by the Rust integration tests.
// Running this script is optional. The Rust tests read the checked-in data
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import cdt2d from 'cdt2d';
import Delaunator from 'delaunator';

let seed = 137;
function uniform() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed + 0.5) / 2 ** 32;
}

function normal() {
    return Math.sqrt(-2 * Math.log(uniform())) * Math.cos(2 * Math.PI * uniform());
}

function canonical(faces) {
    return faces.map(face => Array.from(face).sort((a, b) => a - b))
        .sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
}

// A reference triangle set is only unique if no interior edge has a
// cocircular tie. Check the sign independently on the integer vertices
function checkDiagonals(points, faces) {
    const edges = new Map();
    const sub = (p, q) => points[p].map((x, i) => BigInt(x - points[q][i]));
    const norm = ([x, y]) => x * x + y * y;
    const cross = ([x, y], [u, v]) => x * v - y * u;
    for (const face of faces) {
        for (let i = 0; i < 3; i++) {
            const a = face[i], b = face[(i + 1) % 3], c = face[(i + 2) % 3];
            const key = Math.min(a, b) * points.length + Math.max(a, b);
            if (edges.has(key)) {
                const d = edges.get(key), x = sub(a, d), y = sub(b, d), z = sub(c, d);
                const det = norm(x) * cross(y, z) + norm(y) * cross(z, x) + norm(z) * cross(x, y);
                assert.ok(det * cross(sub(a, c), sub(b, c)) < 0n);
            }
            edges.set(key, c);
        }
    }
}

const rows = [];
for (const draw of [uniform, normal]) {
    for (let sample = 0; sample < 10; sample++) {
        const points = Array.from({length: 100}, (_, i) => {
            const a = 2 * Math.PI * i / 100, r = 100000 + 10000 * draw();
            return [Math.round(r * Math.cos(a)), Math.round(r * Math.sin(a))];
        });
        const edges = points.map((_, i) => [i, (i + 1) % points.length]);
        const faces = canonical(cdt2d(points, edges, {exterior: false}));
        assert.equal(faces.length, points.length - 2);
        checkDiagonals(points, faces);
        rows.push(points.flat().join(' '), faces.flat().join(' '));
    }
}
const fixture = new URL('../rust/tests/fixtures/cdt2d/random.txt', import.meta.url);
assert.equal(rows.join('\n') + '\n', readFileSync(fixture, 'utf8'));

const convex = Array.from({length: 64}, (_, i) => [i, i * i]);
const {triangles} = Delaunator.from(convex);
const faces = canonical(Array.from({length: triangles.length / 3}, (_, i) => triangles.subarray(3 * i, 3 * i + 3)));
checkDiagonals(convex, faces);
assert.deepEqual(faces, canonical(cdt2d(convex)));
assert.deepEqual(faces, Array.from({length: 62}, (_, i) => [0, i + 1, i + 2]));
