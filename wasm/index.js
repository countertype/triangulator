// Each mesh owns its indices so later calls and memory growth leave it intact
function readTriangles(words, start, count) {
    const triangles = new Array(count);
    for (let i = 0; i < count; i++) triangles[i] = words[start + i];
    return triangles;
}

// Instantiate once per independent workspace. The module needs no host imports
export function createTriangulator(source) {
    const module = source instanceof WebAssembly.Module ? source : new WebAssembly.Module(source);
    const {memory, prepare, run} = new WebAssembly.Instance(module).exports;
    // Reserve one short ring before taking views so the first few calls can
    // share the buffer even if each ring is larger than the previous one
    const initial = 64;
    let layout = prepare(initial, 0) >>> 2;
    let words = new Uint32Array(memory.buffer);
    let doubles = new Float64Array(memory.buffer);

    // Both reserving the inputs and triangulating can grow memory and detach the old views
    function refresh() {
        words = new Uint32Array(memory.buffer);
        doubles = new Float64Array(memory.buffer);
    }

    let input = words[layout] >>> 3;
    let capacity = layout ? initial : 0, maxHoles = 0;
    return function triangulate(data, holes, dim = 2, rule = 'nonzero') {
        const length = data.length, count = holes?.length ?? 0;
        if (dim !== 2 || count || length > capacity) {
            if (!reserve(length, count, dim)) return null;
        } else if (length < 6 || length % 2) return null;
        // A call to set costs more than the copy itself for a triangle or a
        // quad. Longer loops would slow the first calls before V8 compiles them
        if (length <= 8) for (let i = 0; i < length; i++) doubles[input + i] = data[i];
        else doubles.set(data, input);
        if (count && !copyHoles(holes, count, length / dim)) return null;
        const result = run(length, count, dim, rule === 'evenodd');
        if (!words.length) refresh();
        if (!result) return null;

        // V8 can share the storage of an array literal until the caller writes
        // to it. These are a lone triangle and the first four sizes handled by
        // the short-ring test
        if (result === 3) return {triangles: [0, 1, 2], vertices: data};
        if (result === 5) return {triangles: [0, 1, 2, 2, 3, 4, 0, 2, 4], vertices: data};
        if (result === 6) return {triangles: [0, 1, 2, 2, 3, 4, 4, 5, 0, 0, 2, 4], vertices: data};
        if (result === 7) return {triangles: [0, 1, 2, 2, 3, 4, 4, 5, 6, 0, 2, 4, 4, 6, 0], vertices: data};
        if (result === 8) return {triangles: [0, 1, 2, 2, 3, 4, 4, 5, 6, 6, 7, 0, 0, 2, 4, 4, 6, 0], vertices: data};

        const triangles = readTriangles(words, words[layout + 2] >>> 2, words[layout + 3]);
        const extra = words[layout + 5];
        if (!extra) return {triangles, vertices: data};

        return extend(data, triangles, extra, length, dim);
    };

    function reserve(length, count, dim) {
        // A wasm32 allocation can hold fewer than 2^28 doubles
        if (length < 3 * dim || length > 0x0fffffff || length % dim || count > length / dim ||
            !Number.isInteger(dim) || dim < 2) return false;
        if (length > capacity || count > maxHoles) {
            layout = prepare(length, count) >>> 2;
            if (!layout) return false;
            capacity = Math.max(capacity, length);
            maxHoles = Math.max(maxHoles, count);
            refresh();
            input = words[layout] >>> 3;
        }
        return true;
    }

    function copyHoles(holes, count, n) {
        const offset = words[layout + 1] >>> 2;
        for (let i = 0; i < count; i++) {
            const h = holes[i];
            if (!Number.isInteger(h) || h < 0 || h > n) return false;
            words[offset + i] = h;
        }
        return true;
    }

    function extend(data, triangles, extra, length, dim) {
        // Rust returns only added xy pairs. Keep the original stride and zero the extra fields
        const vertices = new Float64Array(length + (extra / 2) * dim);
        vertices.set(data);
        const first = words[layout + 4] >>> 3;
        for (let i = first, j = length; i < first + extra; i += 2, j += dim) {
            vertices[j] = doubles[i];
            vertices[j + 1] = doubles[i + 1];
        }
        return {triangles, vertices};
    }
}
