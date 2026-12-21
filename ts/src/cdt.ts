import type {NumericArray, FillRule, Triangulation, Adjacency} from './types.js';
export type {NumericArray, FillRule, Triangulation} from './types.js';
// Triangulate the boundary of the fill. During a planar sweep each chain
// segment remembers the triangle facing it. Flips wait until the sweep
// finishes so they cannot invalidate a reference held by an active chain
import crossing from './crossing.js';
import fixed, {SIZE, fixedOrder} from './planar-fixed.js';
import planar, {planarOrder} from './planar.js';

let twin = new Int32Array(0), stack = new Int32Array(0), queued = new Uint8Array(0);
let pending = new Int32Array(0), splits = 0, count = 0;

function reset(length: number) {
    if (length > twin.length) {
        const capacity = Math.max(length, 2 * twin.length, 256);
        twin = new Int32Array(capacity);
        stack = new Int32Array(capacity);
        queued = new Uint8Array(capacity);
    }
    // A declined sweep may have left edges on the stack
    twin.fill(-1, 0, length);
    queued.fill(0, 0, length);
    count = 0;
}

function attach(tag: number, edge: number) {
    if (tag === -1) return;
    if (tag < -1) {
        // Either half of a split can produce its triangle first
        const slot = -2 - tag;
        tag = pending[slot];
        if (tag < 0) {
            pending[slot] = edge;
            return;
        }
    }
    twin[tag] = edge;
    twin[edge] = tag;
    queued[tag] = 1;
    stack[count++] = tag;
}

const adjacency: Adjacency = {
    // sides[k] faces the segment from chains[k] to chains[k+1]
    sides: new Int32Array(0),
    begin(n: number, slots: number) {
        if (slots > this.sides.length) this.sides = new Int32Array(slots);
        if (n > pending.length) pending = new Int32Array(2 * n);
        splits = 0;
        // A split can add three chain entries before a sweep declines
        reset(9 * n + 16);
    },
    grow(slots: number) {
        if (slots <= this.sides.length) return;
        const more = new Int32Array(slots);
        more.set(this.sides);
        this.sides = more;
    },
    copy(from: number, to: number, length: number) {
        this.sides.copyWithin(to, from, from + length);
    },
    split(from: number, to: number, length: number) {
        this.copy(from, to, length);
        pending[splits] = -1;
        return -(splits++ + 2);
    },
    cut(start: number, end: number, step: number, filled: number, incoming = -1) {
        // Every removed corner contributes one triangle in chain order.
        // Pair its two sides and carry the diagonal into the next triangle
        const right = step > 0;
        let edge = filled - 3 * (start - end) * step;
        for (let i = start; i !== end; i -= step) {
            attach(this.sides[right ? i - 2 : i + 1], right ? edge : edge + 1);
            attach(incoming, right ? edge + 1 : edge);
            incoming = edge + 2;
            edge += 3;
        }
        this.sides[right ? end - 1 : end] = incoming;
    }
};

function next(i: number) { return i % 3 === 2 ? i - 2 : i + 1; }
function prev(i: number) { return i % 3 === 0 ? i + 2 : i - 1; }

// Crossings can introduce vertices or cancel boundaries. Group the final
// corners by vertex so the other endpoint alone identifies each neighbor
function rebuild(t: number[], n: number) {
    if (t.length > 0x7fffffff) return false;
    reset(t.length);
    if (adjacency.sides.length < 2 * n) adjacency.sides = new Int32Array(2 * n);
    const slots = adjacency.sides;
    slots.fill(-1, 0, 2 * n);
    // Each corner belongs to one list, so its link can become its twin
    // as soon as we finish visiting that corner
    for (let i = 0; i < t.length; i++) {
        twin[i] = slots[t[i]];
        slots[t[i]] = i;
    }
    for (let v = 0; v < n; v++) {
        for (let i = slots[v]; i >= 0; i = twin[i]) {
            const key = n + t[prev(i)], other = slots[key];
            if (other >= 0 && t[other] === v) return false;
            slots[key] = i;
        }
        for (let i = slots[v]; i >= 0;) {
            const link = twin[i], other = slots[n + t[next(i)]];
            twin[i] = other >= 0 && t[other] === v ? prev(other) : -1;
            i = link;
        }
    }
    for (let i = 0; i < t.length; i++) {
        const j = twin[i];
        if (j >= 0 && j < i) {
            queued[j] = 1;
            stack[count++] = j;
        }
    }
    return true;
}

// Near a tie, roundoff can make both diagonals appear illegal. Evaluate
// uncertain signs exactly by expressing each binary64 value in units of
// 2^-1074. The common positive scale leaves the determinant sign unchanged
const bits = new DataView(new ArrayBuffer(8));
function exact(x: number) {
    bits.setFloat64(0, x);
    const word = bits.getBigUint64(0);
    const exponent = Number(word >> 52n) & 2047;
    const fraction = word & 0xfffffffffffffn;
    const magnitude = exponent ? (fraction | 0x10000000000000n) << BigInt(exponent - 1) : fraction;
    return x < 0 ? -magnitude : magnitude;
}

// A conservative margin above the first-stage orientation and in-circle
// error bounds. Subnormal determinants also take the exact path
const FILTER = 1e-14;
const MIN_NORMAL = 2 ** -1022;
function turn(v: NumericArray, a: number, b: number, c: number) {
    const l = (v[b] - v[a]) * (v[c + 1] - v[a + 1]);
    const r = (v[b + 1] - v[a + 1]) * (v[c] - v[a]);
    const det = l - r;
    if (Math.abs(det) > FILTER * (Math.abs(l) + Math.abs(r)) && Math.abs(det) >= MIN_NORMAL) return Math.sign(det);
    const x = exact(v[a]), y = exact(v[a + 1]);
    const value = (exact(v[b]) - x) * (exact(v[c + 1]) - y) - (exact(v[b + 1]) - y) * (exact(v[c]) - x);
    return value > 0n ? 1 : value < 0n ? -1 : 0;
}

// Error-free transforms from Shewchuk's predicates. Each returns the
// rounding error left out of an already computed sum or product
function sumError(a: number, b: number, sum: number) {
    const v = sum - a;
    return (a - (sum - v)) + (b - v);
}

function productError(a: number, b: number, product: number) {
    // 2^27 + 1 splits a double into parts whose products fit in 53 bits
    const sa = 134217729 * a, sb = 134217729 * b;
    const ah = sa - (sa - a), bh = sb - (sb - b);
    const al = a - ah, bl = b - bh;
    return al * bl - (((product - ah * bh) - al * bh) - ah * bl);
}

function termError(x: number, y: number, u: number, v: number, w: number, z: number) {
    const xx = x * x, yy = y * y, a = xx + yy;
    const uv = u * v, wz = w * z, b = uv - wz;
    const da = productError(x, x, xx) + productError(y, y, yy) + sumError(xx, yy, a);
    const db = productError(u, v, uv) - productError(w, z, wz) + sumError(uv, -wz, b);
    return productError(a, b, a * b) + da * b + db * a;
}

// Recover first-order rounding errors before resorting to large integers
function corrected(v: NumericArray, a: number, b: number, c: number, d: number, sum: number) {
    const x = v[d], y = v[d + 1];
    const ax = v[a] - x, ay = v[a + 1] - y;
    const bx = v[b] - x, by = v[b + 1] - y;
    const cx = v[c] - x, cy = v[c + 1] - y;
    const aa = ax * ax + ay * ay, bb = bx * bx + by * by, cc = cx * cx + cy * cy;
    const bc = bx * cy - by * cx, ca = cx * ay - cy * ax, ab = ax * by - ay * bx;
    const p = aa * bc, q = bb * ca, r = cc * ab;
    const det = p + q + r;
    let low = sumError(p, q, p + q) + sumError(p + q, r, det);
    low += termError(ax, ay, bx, cy, by, cx) + termError(bx, by, cx, ay, cy, ax) + termError(cx, cy, ax, by, ay, bx);
    const ex = sumError(v[a], -x, ax), ey = sumError(v[a + 1], -y, ay);
    const fx = sumError(v[b], -x, bx), fy = sumError(v[b + 1], -y, by);
    const gx = sumError(v[c], -x, cx), gy = sumError(v[c + 1], -y, cy);
    low += aa * (bx * gy + fx * cy - by * gx - fy * cx) + 2 * (ax * ex + ay * ey) * bc;
    low += bb * (cx * ey + gx * ay - cy * ex - gy * ax) + 2 * (bx * fx + by * fy) * ca;
    low += cc * (ax * fy + ex * by - ay * fx - ey * bx) + 2 * (cx * gx + cy * gy) * ab;
    // The correction accounts for first-order errors. If the remaining
    // second-order terms could decide the sign, use the original bits
    const value = det + low;
    if (Math.abs(value) > 1e-26 * sum * sum) return value > 0;
    return exactCircle(v, a, b, c, d);
}

function exactCircle(v: NumericArray, a: number, b: number, c: number, d: number) {
    const x = exact(v[d]), y = exact(v[d + 1]);
    const ax = exact(v[a]) - x, ay = exact(v[a + 1]) - y;
    const bx = exact(v[b]) - x, by = exact(v[b + 1]) - y;
    const cx = exact(v[c]) - x, cy = exact(v[c + 1]) - y;
    return (ax * ax + ay * ay) * (bx * cy - by * cx) +
        (bx * bx + by * by) * (cx * ay - cy * ax) +
        (cx * cx + cy * cy) * (ax * by - ay * bx) > 0n;
}

function inside(v: NumericArray, a: number, b: number, c: number, d: number, grid: boolean) {
    const x = v[d], y = v[d + 1];
    const ax = v[a] - x, ay = v[a + 1] - y;
    const bx = v[b] - x, by = v[b + 1] - y;
    const cx = v[c] - x, cy = v[c + 1] - y;
    const aa = ax * ax + ay * ay, bb = bx * bx + by * by, cc = cx * cx + cy * cy;
    const det = aa * (bx * cy - by * cx) + bb * (cx * ay - cy * ax) + cc * (ax * by - ay * bx);
    if (grid) return det > 0;
    return filtered(v, a, b, c, d, det, aa + bb + cc);
}

// A wide input can still contain small grid-aligned quadrilaterals
function filtered(v: NumericArray, a: number, b: number, c: number, d: number, det: number, sum: number) {
    // A single product can overflow even when the scaled error bound
    // stays finite. Its sign cannot decide which diagonal to keep
    if (Number.isFinite(det) && Math.abs(det) > FILTER * sum * sum && Math.abs(det) >= MIN_NORMAL) return det > 0;
    if (sum <= 4096 * 4096 && Number.isSafeInteger(v[a]) && Number.isSafeInteger(v[a + 1]) &&
        Number.isSafeInteger(v[b]) && Number.isSafeInteger(v[b + 1]) &&
        Number.isSafeInteger(v[c]) && Number.isSafeInteger(v[c + 1]) &&
        Number.isSafeInteger(v[d]) && Number.isSafeInteger(v[d + 1])) return det > 0;
    // Stay clear of overflow and underflow in the split products
    if (sum > 1e-110 && sum < 1e110) return corrected(v, a, b, c, d, sum);
    return exactCircle(v, a, b, c, d);
}

// If integer differences are bounded by R = 4096, even the sum of the
// absolute terms in the in-circle determinant is at most 12 R^4 < 2^53
function smallGrid(v: NumericArray, dim: number) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < v.length; i += dim) {
        const x = v[i], y = v[i + 1];
        if (!Number.isSafeInteger(x) || !Number.isSafeInteger(y)) return false;
        x0 = Math.min(x0, x); x1 = Math.max(x1, x);
        y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    return x1 - x0 <= 4096 && y1 - y0 <= 4096;
}

// Either half-edge suffices. A flip that moves a queued side to another
// slot also schedules the four surrounding edges again
function enqueue(i: number) {
    if (twin[i] >= 0 && !queued[i] && !queued[twin[i]]) {
        queued[i] = 1;
        stack[count++] = i;
    }
}

function join(a: number, b: number) {
    twin[a] = b;
    if (b >= 0) twin[b] = a;
}

function legalize(t: number[], v: NumericArray, dim: number, grid: boolean, fromCrossing: boolean) {
    if (!grid || fromCrossing) {
        // A rounded intersection can invert a thin face. The in-circle
        // test assumes positive winding on both sides of an interior edge
        for (let i = 0; i < t.length; i += 3) {
            if (turn(v, t[i] * dim, t[i + 1] * dim, t[i + 2] * dim) <= 0) return false;
        }
    }
    while (count) {
        const i = stack[--count], j = twin[i];
        queued[i] = 0;
        if (j < 0) continue;
        const p = prev(i), q = prev(j);
        const a = t[i] * dim, b = t[j] * dim, c = t[p] * dim, d = t[q] * dim;
        if (!inside(v, a, b, c, d, grid)) continue;
        // The new diagonal is legal by construction. Only the four outside
        // edges gained a different opposite vertex
        t[i] = t[q]; t[j] = t[p];
        const old = twin[p];
        join(i, twin[q]); join(j, old); join(p, q);
        enqueue(i); enqueue(j); enqueue(next(i)); enqueue(next(j));
    }
    return true;
}

// The two triangles must have the same winding along an interior diagonal.
// Neither diagonal qualifies in a bow tie, so the crossing sweep takes over
function smallRing(v: NumericArray, dim: number, n: number) {
    for (let i = 0; i < v.length; i += dim) {
        if (!Number.isFinite(v[i]) || !Number.isFinite(v[i + 1])) return null;
    }
    const b = dim, c = 2 * dim, d = 3 * dim;
    const first = turn(v, 0, b, c);
    if (!first) return null;
    if (n === 3) return first > 0 ? [0, 1, 2] : [0, 2, 1];
    if (turn(v, 0, c, d) === first) {
        const flip = first > 0 ? inside(v, 0, b, c, d, false) : inside(v, 0, c, b, d, false);
        if (!flip) return first > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
        return first > 0 ? [1, 2, 3, 1, 3, 0] : [1, 3, 2, 1, 0, 3];
    }
    const other = turn(v, b, c, d);
    if (!other || turn(v, b, d, 0) !== other) return null;
    return other > 0 ? [1, 2, 3, 1, 3, 0] : [1, 3, 2, 1, 0, 3];
}

// A ring visible from its first vertex needs no sort. Each adjacent pair
// of rays must turn in the same direction, over less than one revolution
function directFan(v: NumericArray, dim: number, n: number) {
    const x = v[0], y = v[1];
    const fx = v[dim] - x, fy = v[dim + 1] - y;
    const sign = Math.sign(fx * (v[2 * dim + 1] - y) - fy * (v[2 * dim] - x));
    let px = fx, py = fy, half = false;
    for (let j = 2 * dim; j < v.length; j += dim) {
        const qx = v[j] - x, qy = v[j + 1] - y;
        if ((px * qy - py * qx) * sign <= 0) return null;
        const turn = (fx * qy - fy * qx) * sign;
        if (half && turn >= 0) return null;
        half = turn <= 0;
        px = qx; py = qy;
    }
    // Adjacent triangles share a spoke. Walking in positive orientation
    // makes edge 2 of one triangle the twin of edge 0 of the next
    const t = [];
    reset(3 * (n - 2));
    let i = sign > 0 ? 1 : n - 1;
    for (let k = 0; k < n - 2; k++) {
        if (k) attach(3 * k - 1, 3 * k);
        t.push(0, i, i + sign);
        i += sign;
    }
    return t;
}

/**
 * Constrained Delaunay triangulation of the filled region. Indices refer
 * to the returned vertices, including any intersections added by the sweep
 */
export function cdt<T extends NumericArray>(
    data: T,
    holeIndices?: NumericArray | null,
    dim = 2,
    rule: FillRule = 'nonzero'
): Triangulation<T> | null {
    const n = data.length / dim;
    if (!Number.isInteger(dim) || dim < 2 || !Number.isInteger(n) || n < 3 || n > 0x0fffffff) return null;
    if (holeIndices) {
        if (!Number.isInteger(holeIndices.length) || holeIndices.length < 0) return null;
        let last = 0;
        for (let i = 0; i < holeIndices.length; i++) {
            const end = holeIndices[i];
            if (!Number.isInteger(end) || end < last || end > n) return null;
            last = end;
        }
    }
    if (n <= 4 && !holeIndices?.length) {
        const direct = smallRing(data, dim, n);
        if (direct) return {triangles: direct, vertices: data};
    }
    // Keep the direct fan short. Long runs of spokes can take more flips
    // than a sweep, and the grid bound makes the visibility test exact
    const grid = smallGrid(data, dim);
    if (grid && !holeIndices?.length && n > 4 && n <= 24) {
        const fan = directFan(data, dim, n);
        if (fan && legalize(fan, data, dim, true, false)) return {triangles: fan, vertices: data};
    }
    const sweep = n <= SIZE ? fixed : planar;
    const t = sweep(data, holeIndices, dim, rule === 'nonzero', adjacency);
    if (t && legalize(t, data, dim, grid, false)) return {triangles: t, vertices: data};

    const order = n <= SIZE ? fixedOrder() : planarOrder();
    const result = crossing(data, holeIndices, dim, rule, order);
    if (!result) return null;
    const {triangles, vertices} = result;
    if (!triangles.length) return result;
    return rebuild(triangles, vertices.length / dim) && legalize(triangles, vertices, dim, smallGrid(vertices, dim), true) ? result : null;
}

export default cdt;
