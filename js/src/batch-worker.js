import {parentPort} from 'node:worker_threads';
import triangulate from './index.js';

// Each worker owns its sweep workspace. Claims are disjoint, so writes to
// triangle indices and counts need no locks
parentPort.on('message', async ({rows, vertices, holes, triangles, cursor, chunk, constrained}) => {
    // Workers used only for ordinary batches never load the CDT predicates
    const run = constrained ? (await import('./cdt.js')).default : triangulate;
    const extra = [], transfer = [];
    const length = rows.length / 5 - 1;
    for (;;) {
        const start = Atomics.add(cursor, 0, chunk);
        if (start >= length) break;
        const end = Math.min(start + chunk, length);
        for (let i = start; i < end; i++) {
            const r = 5 * i, stride = rows[r + 3] | 0;
            if (!stride) continue;
            const xy = vertices.subarray(rows[r], rows[r + 5]);
            const h = rows[r + 1] === rows[r + 6] ? null : holes.subarray(rows[r + 1], rows[r + 6]);
            const mesh = run(xy, h, Math.abs(stride), stride < 0 ? 'evenodd' : 'nonzero');
            if (!mesh) continue;
            const at = rows[r + 2];
            if (mesh.vertices === xy && mesh.triangles.length <= rows[r + 7] - at) {
                triangles.set(mesh.triangles, at);
                rows[r + 4] = mesh.triangles.length + 1;
            } else {
                // Crossings can exceed the planar bound. Transfer the exact-sized result
                const indices = Uint32Array.from(mesh.triangles);
                extra.push([i, {triangles: indices, vertices: mesh.vertices}]);
                transfer.push(indices.buffer);
                if (mesh.vertices !== xy) transfer.push(mesh.vertices.buffer);
            }
        }
    }
    parentPort.postMessage(extra, transfer);
});
