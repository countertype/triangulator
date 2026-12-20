// Instantiate once per independent workspace. The module needs no host imports
export function createTriangulator(source) {
    const module = source instanceof WebAssembly.Module ? source : new WebAssembly.Module(source);
    const {memory, prepare, run} = new WebAssembly.Instance(module).exports;
    let words = new Uint32Array(memory.buffer);
    let doubles = new Float64Array(memory.buffer);

    // Both reserving the inputs and triangulating can grow memory and detach the old views
    function refresh() {
        words = new Uint32Array(memory.buffer);
        doubles = new Float64Array(memory.buffer);
    }

    let layout = 0, capacity = 0, maxHoles = 0;
    return function triangulate(data, holes, dim = 2, rule = 'nonzero') {
        const length = data.length, count = holes?.length ?? 0;
        // A wasm32 allocation can hold fewer than 2^28 doubles
        if (length < 3 * dim || length > 0x0fffffff || length % dim || count > length / dim ||
            !Number.isInteger(dim) || dim < 2) return null;
        if (length > capacity || count > maxHoles) {
            layout = prepare(length, count) >>> 2;
            if (!layout) return null;
            capacity = Math.max(capacity, length);
            maxHoles = Math.max(maxHoles, count);
            refresh();
        }
        doubles.set(data, words[layout] >>> 3);
        const offset = words[layout + 1] >>> 2;
        for (let i = 0; i < count; i++) {
            const h = holes[i];
            if (!Number.isInteger(h) || h < 0 || h > length / dim) return null;
            words[offset + i] = h;
        }
        const ok = run(length, count, dim, rule === 'evenodd');
        if (!words.length) refresh();
        if (!ok) return null;

        const start = words[layout + 2] >>> 2;
        // Own the result so subsequent calls and memory growth cannot invalidate it
        const triangles = new Array(words[layout + 3]);
        for (let i = 0; i < triangles.length; i++) triangles[i] = words[start + i];
        const extra = words[layout + 5];
        if (!extra) return {triangles, vertices: data};

        // Rust returns only added xy pairs. Keep the original stride and zero the extra fields
        const vertices = new Float64Array(length + (extra / 2) * dim);
        vertices.set(data);
        const first = words[layout + 4] >>> 3;
        for (let i = first, j = length; i < first + extra; i += 2, j += dim) {
            vertices[j] = doubles[i];
            vertices[j + 1] = doubles[i + 1];
        }
        return {triangles, vertices};
    };
}
