// Optional Node entry point. Only workers import the synchronous triangulator
import {availableParallelism} from 'node:os';
import {Worker} from 'node:worker_threads';

function shared(Type, length) {
    return new Type(new SharedArrayBuffer(length * Type.BYTES_PER_ELEMENT));
}

// Each row holds the coordinate, hole and index offsets, the signed stride
// (negative for even-odd) and the returned index count plus one. Zero means failure
function pack(polygons) {
    const rows = shared(Uint32Array, 5 * (polygons.length + 1));
    let xy = 0, starts = 0, indices = 0;
    for (let i = 0; i <= polygons.length; i++) {
        const r = 5 * i;
        rows[r] = xy; rows[r + 1] = starts; rows[r + 2] = indices;
        if (i === polygons.length) break;
        const {vertices, holes, dim = 2, rule = 'nonzero'} = polygons[i];
        if (!Number.isInteger(dim) || dim < 2 || dim > 0x7fffffff || vertices.length % dim) continue;
        const h = holes?.length ?? 0;
        rows[r + 3] = rule === 'evenodd' ? -dim : dim;
        xy += vertices.length;
        starts += h;
        indices += 3 * (vertices.length / dim + 2 * h);
        if (Math.max(xy, starts, indices) > 0xffffffff) throw new RangeError('Batch exceeds 32-bit offsets');
    }
    const vertices = shared(Float64Array, xy), holes = shared(Float64Array, starts);
    for (let i = 0; i < polygons.length; i++) {
        const r = 5 * i;
        if (!rows[r + 3]) continue;
        vertices.set(polygons[i].vertices, rows[r]);
        if (polygons[i].holes?.length) holes.set(polygons[i].holes, rows[r + 1]);
    }
    return {rows, vertices, holes, triangles: shared(Uint32Array, indices), cursor: shared(Int32Array, 1)};
}

// Create views on demand. Keeping a result alive never prevents another batch from running
function results({rows, vertices, triangles}, replies) {
    const extra = new Map();
    for (const reply of replies) for (const [i, mesh] of reply) extra.set(i, mesh);
    return {
        length: rows.length / 5 - 1,
        get(i) {
            if (!Number.isInteger(i) || i < 0 || i >= this.length) throw new RangeError('Invalid polygon index');
            const r = 5 * i, count = rows[r + 4];
            if (!count) return extra.get(i) ?? null;
            return {
                triangles: triangles.subarray(rows[r + 2], rows[r + 2] + count - 1),
                vertices: vertices.subarray(rows[r], rows[r + 5])
            };
        },
        *[Symbol.iterator]() {
            for (let i = 0; i < this.length; i++) yield this.get(i);
        }
    };
}

function dispatch(worker, job) {
    return new Promise((resolve, reject) => {
        function cleanup() {
            worker.off('message', done);
            worker.off('error', failed);
            worker.off('exit', exited);
            worker.unref();
        }
        function done(value) { cleanup(); resolve(value); }
        function failed(error) { cleanup(); reject(error); }
        function exited(code) { failed(new Error(`Batch worker exited (${code})`)); }
        worker.ref();
        worker.once('message', done);
        worker.once('error', failed);
        worker.once('exit', exited);
        worker.postMessage(job);
    });
}

export class BatchTriangulator {
    #workers = [];
    #limit;
    #busy = false;
    #closed = false;

    constructor(threads = Math.min(8, availableParallelism())) {
        if (!Number.isSafeInteger(threads) || threads < 1) throw new RangeError('Expected a positive worker count');
        this.#limit = threads;
    }

    triangulate(polygons) {
        return this.#run(polygons, false);
    }

    cdt(polygons) {
        return this.#run(polygons, true);
    }

    async #run(polygons, constrained) {
        if (this.#closed) throw new Error('Batch triangulator is closed');
        if (this.#busy) throw new Error('A batch is already running');
        this.#busy = true;
        try {
            const job = pack(polygons);
            const count = Math.min(this.#limit, polygons.length);
            if (!count) return results(job, []);
            job.constrained = constrained;
            job.chunk = Math.min(128, Math.ceil(polygons.length / (count * 32)));
            while (this.#workers.length < count) {
                // The worker always loads a file, even when the caller uses --input-type with stdin
                this.#workers.push(new Worker(new URL('./batch-worker.js', import.meta.url), {execArgv: []}));
            }
            const replies = await Promise.all(this.#workers.slice(0, count).map(worker => dispatch(worker, job)));
            return results(job, replies);
        } catch (error) {
            await this.#stop();
            throw error;
        } finally {
            this.#busy = false;
        }
    }

    async #stop() {
        await Promise.all(this.#workers.splice(0).map(worker => worker.terminate()));
    }

    async close() {
        this.#closed = true;
        await this.#stop();
    }
}
