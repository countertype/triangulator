// Cold scheduler for ambiguous crossings. Represent an input point by (x,y,1)
// on a common integer grid and a line or intersection by a cross product.
// Only output coordinates are rounded. The active list and region update
// are shared with the ordinary sweep.

// Both schedulers consume equal keys together. Use strict comparisons
// so a tie retains the parent on insertion and the left child on removal.
export function queue<T>(before: (a: T, b: T) => boolean) {
    const items: T[] = [];
    function push(value: T) {
        let i = items.length;
        while (i > 0) {
            const parent = (i - 1) >> 1;
            if (!before(value, items[parent])) break;
            items[i] = items[parent];
            i = parent;
        }
        items[i] = value;
    }
    function pop() {
        const last = items.pop()!;
        if (!items.length) return;
        let i = 0;
        while (2 * i + 1 < items.length) {
            let j = 2 * i + 1;
            if (j + 1 < items.length && before(items[j + 1], items[j])) j++;
            if (!before(items[j], last)) break;
            items[i] = items[j];
            i = j;
        }
        items[i] = last;
    }
    return {items, push, pop};
}

type Triple = [bigint, bigint, bigint];

// Points and lines use the same homogeneous coordinates.
const cross = ([x, y, w]: Triple, [u, v, z]: Triple): Triple => [y*z - w*v, w*u - x*z, x*v - y*u];
const side = ([a, b, c]: Triple, [x, y, w]: Triple) => a*x + b*y + c*w;
const sign = (x: bigint) => x < 0n ? -1 : x > 0n ? 1 : 0;
const compare = ([x, y, w]: Triple, [u, v, z]: Triple) => sign(y*z - v*w || x*z - u*w);

// Round (a / b) * 2^scale to nearest, ties to even, including subnormals.
function rounded(a: bigint, b: bigint, scale: number, other = false): number {
    if (!a) return 0;
    if (a < 0n) return -rounded(-a, b, scale, other);
    let e = a.toString(2).length - b.toString(2).length;
    if (e >= 0 ? a < (b << BigInt(e)) : (a << BigInt(-e)) < b) e--;
    const shift = Math.max(e - 52, -1074 - scale);
    if (shift < 0) a <<= BigInt(-shift);
    else b <<= BigInt(shift);
    let q = a / b;
    const twice = 2n * (a % b);
    const up = twice > b || (twice === b && (q & 1n) !== 0n);
    if (twice && up !== other) q++;
    return Number(q) * 2 ** (shift + scale);
}

export default function precise(x: Float64Array, y: Float64Array, n: number, order: Int32Array,
    top: Int32Array, bottom: Int32Array, prev: Int32Array, active: Int32Array,
    leaving: number[], triangles: number[], added: number[],
    update: (rep: number, lo: number, hi: number, k: number, turn: (a: number, b: number, c: number) => number) => boolean
): boolean {
    const bits = new DataView(new ArrayBuffer(8));
    // Only the smallest nonzero magnitude can set the input grid.
    let least = Infinity;
    for (let i = 0; i < n; i++) {
        least = Math.min(least, Math.abs(x[i]) || Infinity, Math.abs(y[i]) || Infinity);
    }
    bits.setFloat64(0, least);
    let scale = Math.max(1, (bits.getUint32(0) >>> 20) & 2047) - 1075;
    function integer(value: number) {
        if (!value) return 0n;
        bits.setFloat64(0, value);
        // The implicit leading bit and fraction fit exactly in a Number.
        const high = bits.getUint32(0), exp = (high >>> 20) & 2047;
        const mantissa = ((high & 0xfffff) + (exp ? 0x100000 : 0)) * 2 ** 32 + bits.getUint32(4);
        return BigInt(value < 0 ? -mantissa : mantissa) << BigInt(Math.max(exp, 1) - 1075 - scale);
    }
    // Retain exact positions only where a predicate needs them. Most
    // input events have no nearby crossing, even in a replay.
    const points: Triple[] = new Array(n), lines: Triple[] = [];
    const row = new Set<number>();
    const point = (i: number): Triple => points[i] ??= [integer(x[i]), integer(y[i]), 1n];
    const line = (e: number) => lines[e] ??= cross(point(top[e]), point(bottom[e]));
    function direction(a: number, b: number) {
        const u = line(a), v = line(b);
        return sign(u[0]*v[1] - u[1]*v[0]);
    }
    function turn(a: number, b: number, c: number) {
        if (a < n && b < n && c < n) {
            if (a === c || b === c) return 0;
            const l = (x[b] - x[a]) * (y[c] - y[a]), r = (y[b] - y[a]) * (x[c] - x[a]);
            const det = l - r;
            if (Math.abs(det) > 1e-14 * (Math.abs(l) + Math.abs(r)) && Math.abs(det) >= 2 ** -1022) return Math.sign(det);
        }
        return sign(side(cross(point(a), point(b)), point(c)));
    }

    // A queued point is on both original segments, even if a third edge
    // later comes between them. Consume equal keys together.
    const {items: heap, push, pop} = queue<Triple & {height?: number}>((a, b) => compare(a, b) < 0);
    let length = 0;
    function schedule(i: number, rep: number) {
        if (i < 0 || i + 1 >= length) return;
        const a = active[i], b = active[i + 1];
        // The earlier lower endpoint must lie strictly beyond the other edge.
        // Endpoint contacts will be collected by the input stream.
        const u = bottom[a], v = bottom[b];
        const first = y[u] < y[v] || (y[u] === y[v] && x[u] < x[v]);
        if (first ? turn(top[b], v, u) >= 0 : turn(top[a], u, v) <= 0) return;
        const q = cross(line(a), line(b));
        if (q[2] <= 0n || compare(q, point(rep)) <= 0 ||
            compare(q, point(u)) >= 0 || compare(q, point(v)) >= 0) return;
        push(q);
    }

    let cursor = 0;
    while (cursor < order.length || heap.length) {
        // An input height is representable. Its order against the rounded
        // crossing height is conclusive unless they tie.
        const item = heap[0];
        const topY = item ? (item.height ??= rounded(item[1], item[2], scale)) : Infinity;
        const cmp = cursor === order.length ? 1 : y[order[cursor]] < topY ? -1 :
            y[order[cursor]] > topY ? 1 : compare(point(order[cursor]), item);
        let k = 0, rep = order[cursor];
        if (cmp <= 0) {
            while (cursor < order.length && x[order[cursor]] === x[rep] && y[order[cursor]] === y[rep]) {
                const v = order[cursor++];
                if (top[prev[v]] === v) leaving[k++] = prev[v];
                if (top[v] === v) leaving[k++] = v;
            }
        } else {
            const u = rounded(item[0], item[2], scale), v = topY;
            // Rounding preserves height order. On entering a row, include
            // every input at this height, on either side of the cursor.
            if (!added.length || added[added.length - 1] !== v) {
                row.clear();
                for (let j = cursor; j < order.length && y[order[j]] === v; j++) row.add(x[order[j]]);
                for (let j = cursor - 1; j >= 0 && y[order[j]] === v; j--) row.add(x[order[j]]);
            }
            if (row.has(u)) return false;
            row.add(u);
            rep = points.length;
            points.push(item);
            added.push(u, v);
        }
        if (cmp >= 0) do { pop(); } while (heap.length && !compare(item, heap[0]));
        let lo = 0, hi = length;
        while (lo < hi) {
            const mid = (lo + hi) >> 1, e = active[mid];
            // Reuse the exact input line for synthetic events. At input
            // vertices the filtered orientation usually needs no big integers.
            if (cmp > 0 ? side(line(e), item) < 0n : turn(top[e], bottom[e], rep) < 0) lo = mid + 1;
            else hi = mid;
        }
        while (hi < length) {
            const e = active[hi], v = bottom[e];
            if (cmp > 0 ? side(line(e), item) : turn(top[e], v, rep)) break;
            if (cmp > 0 || x[v] !== x[rep] || y[v] !== y[rep]) leaving[k++] = e;
            hi++;
        }
        if (cmp > 0 && hi - lo < 2) return false;
        if (k === 2) {
            const a = leaving[0], b = leaving[1];
            // A proper crossing of exactly two through edges reverses them.
            const swap = cmp > 0 || (top[a] === rep && top[b] === rep ?
                turn(rep, bottom[a], bottom[b]) > 0 : direction(a, b) > 0);
            if (swap) { leaving[0] = b; leaving[1] = a; }
        } else if (k > 2) {
            leaving.length = k;
            leaving.sort(direction);
        }
        if (!update(rep, lo, hi, k, turn)) return false;
        length += k - (hi - lo);
        schedule(lo - 1, rep);
        if (k) schedule(lo + k - 1, rep);
    }

    // A rounded crossing may need a finer grid than any input coordinate.
    // Input-only faces were checked by turn during cutting.
    if (length) return false;
    const grid = scale, stored: Triple[] = [];
    // Include the next finer binade for a bracketing value just below
    // a power of two. Rounded zero needs the subnormal grid.
    for (const value of added) least = Math.min(least, Math.abs(value));
    bits.setFloat64(0, least);
    scale = Math.max(-1074, ((bits.getUint32(0) >>> 20) & 2047) - 1076);
    function output(i: number): Triple {
        const j = 2 * (i - n);
        return stored[i] ??= [integer(i < n ? x[i] : added[j]), integer(i < n ? y[i] : added[j + 1]), 1n];
    }
    function inverted() {
        for (let i = 0; i < triangles.length; i += 3) {
            const a = triangles[i], b = triangles[i + 1], c = triangles[i + 2];
            if (a < n && b < n && c < n) continue;
            if (side(cross(output(a), output(b)), output(c)) <= 0n) return i;
        }
        return -1;
    }
    const first = inverted();
    if (first < 0) return true;
    // Try one alternative crossing position in the first inverted face.
    // Each coordinate stays between the two consecutive binary64 values
    // bracketing the exact result. Accept only if all faces are positive.
    for (let i = first; i < first + 3; i++) {
        const v = triangles[i];
        if (v < n) continue;
        const [a, b, w] = points[v], old = stored[v], j = 2 * (v - n);
        const u = rounded(a, w, grid, true), t = rounded(b, w, grid, true);
        for (let mask = 1; mask <= 3; mask++) {
            const px = mask & 1 ? u : added[j], py = mask & 2 ? t : added[j + 1];
            // A repair can revisit an earlier row. There are at most nine
            // candidates and each needs a full mesh check anyway.
            if (order.some(i => x[i] === px && y[i] === py) ||
                added.some((x, i) => !(i & 1) && x === px && added[i + 1] === py)) continue;
            stored[v] = [integer(px), integer(py), 1n];
            if (inverted() < 0) {
                added[j] = px;
                added[j + 1] = py;
                return true;
            }
        }
        stored[v] = old;
    }
    return false;
}
