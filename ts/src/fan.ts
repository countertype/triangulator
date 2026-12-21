import type {NumericArray} from './types.js';
// A fan joins a vertex to each nonadjacent edge. Its triangles must all turn the same
// way and together sweep less than a full revolution. Then their interiors are disjoint
// and their outline is the input ring. A failed test leaves the ring for the sweep
//
// A convex ring admits a fan from any vertex. To avoid long thin fans, cut alternate
// vertices off as ears and repeat on the remaining ring

const CACHE_LIMIT = 128;
const SHORT_LIMIT = 12;
const patterns: number[][] = [];

/**
 * @param data flat vertex coordinates of one contour of at least 3 vertices
 * @param dim number of coordinates per vertex
 * @returns triangle vertex indices, or null if the contour needs a sweep
 */
export default function fan(data: NumericArray, dim: number): number[] | null {
    const end = data.length, n = end / dim;

    // n = 3: a triangle, unless degenerate
    if (n === 3) {
        const x = data[0], y = data[1];
        const t = (data[dim] - x) * (data[2 * dim + 1] - y) - (data[dim + 1] - y) * (data[2 * dim] - x);
        return t !== 0 && t - t === 0 ? [0, 1, 2] : null; // t - t is zero only for finite t
    }
    // n = 4: decided from the four turn signs alone. All equal is convex (four vertices cannot wind
    // twice). Three against one is a simple quad with one reflex vertex, fanned from that vertex. Two
    // against two is a bow tie. Any zero turn is declined
    if (n === 4) {
        const x0 = data[0], y0 = data[1], x1 = data[dim], y1 = data[dim + 1];
        const x2 = data[2 * dim], y2 = data[2 * dim + 1], x3 = data[3 * dim], y3 = data[3 * dim + 1];
        const t0 = (x0 - x3) * (y1 - y0) - (y0 - y3) * (x1 - x0), t1 = (x1 - x0) * (y2 - y1) - (y1 - y0) * (x2 - x1);
        const t2 = (x2 - x1) * (y3 - y2) - (y2 - y1) * (x3 - x2), t3 = (x3 - x2) * (y0 - y3) - (y3 - y2) * (x0 - x3);
        const lefts = (t0 > 0 ? 1 : 0) + (t1 > 0 ? 1 : 0) + (t2 > 0 ? 1 : 0) + (t3 > 0 ? 1 : 0);
        const rights = (t0 < 0 ? 1 : 0) + (t1 < 0 ? 1 : 0) + (t2 < 0 ? 1 : 0) + (t3 < 0 ? 1 : 0);
        if (lefts + rights !== 4 || lefts === 2) return null;
        if (lefts === 4 || rights === 4) {
            // Both diagonals are interior. Prefer the shorter one
            const a = x2 - x0, b = y2 - y0, c = x3 - x1, d = y3 - y1;
            return a * a + b * b <= c * c + d * d ? [0, 1, 2, 0, 2, 3] : [1, 2, 3, 1, 3, 0];
        }
        const odd = lefts === 1; // the minority sign is positive
        if (odd ? t0 > 0 : t0 < 0) return [0, 1, 2, 0, 2, 3];
        if (odd ? t1 > 0 : t1 < 0) return [1, 2, 3, 1, 3, 0];
        if (odd ? t2 > 0 : t2 < 0) return [2, 3, 0, 2, 0, 1];
        return [3, 0, 1, 3, 1, 2];
    }

    // One fan usually suffices for smaller rings. Bound the search for a
    // separating diagonal to keep its cost off the path for larger rings
    if (n >= 7 && n <= SHORT_LIMIT && Number.isInteger(n)) return shortRing(data, n, dim);

    // Count left and right turns, remember the last vertex of each kind, and accumulate twice the
    // signed area. Stops as soon as both counts exceed one. A zero turn (collinear vertex) is declined
    let left = 0, right = 0, lastLeft = 0, lastRight = 0, area = 0;
    let ax = data[end - 2 * dim], ay = data[end - 2 * dim + 1], bx = data[end - dim], by = data[end - dim + 1];
    for (let i = 0, k = n - 1; i < end; i += dim) { // k is the vertex the turn is measured at: b
        const cx = data[i], cy = data[i + 1];
        const turn = (bx - ax) * (cy - by) - (by - ay) * (cx - bx);
        if (turn > 0) { left++; lastLeft = k; } else if (turn < 0) { right++; lastRight = k; } else return null;
        if (left > 1 && right > 1) return null;
        area += bx * cy - cx * by;
        ax = bx; ay = by; bx = cx; by = cy;
        k = k + 1 < n ? k + 1 : 0;
    }
    if (!(area !== 0)) return null;
    // A single reflex vertex must be the fan center
    const against = area > 0 ? right : left;
    if (against > 1) return null;
    const v = against === 0 ? 0 : area > 0 ? lastRight : lastLeft;

    return finish(data, dim, n, v, area, against === 0);
}

// A short ring with several inward corners may split into two fans
function shortRing(data: NumericArray, n: number, dim: number) {
    const end = data.length;
    let ax = data[end - 2 * dim], ay = data[end - 2 * dim + 1], bx = data[end - dim], by = data[end - dim + 1];
    let area = 0, bits = 0, bit = 1;
    for (let j = 0; j < end; j += dim) {
        const cx = data[j], cy = data[j + 1];
        const turn = (bx - ax) * (cy - by) - (by - ay) * (cx - bx);
        if (!turn) return null;
        bits |= -(turn < 0) & bit; // set this bit for a negative turn
        bit <<= 1;
        area += bx * cy - cx * by;
        ax = bx; ay = by; bx = cx; by = cy;
    }
    if (!area || !Number.isFinite(area)) return null;

    // The first turn was at the last vertex. Rotate it into place and take
    // the turns opposite the contour's winding
    const all = (1 << n) - 1;
    bits = (bits >>> 1) | ((bits & 1) << (n - 1));
    const reflex = area > 0 ? bits : bits ^ all;
    if (!(reflex & (reflex - 1))) {
        const v = reflex ? 31 - Math.clz32(reflex) : 0;
        return finish(data, dim, n, v, area, !reflex);
    }

    // Opposite vertices divide the ring into arcs whose lengths differ by at most one
    // For even n the second half of the walk would repeat the same diagonals
    const span = n >> 1, count = n & 1 ? n : span, sign = Math.sign(area);
    let indices: number[] | undefined;
    for (let i = 0; i < count; i++) {
        const j = i + span < n ? i + span : i + span - n;
        const a = Math.min(i, j), b = Math.max(i, j);

        // Only the endpoints can change turns. On each open arc, clearing the
        // lowest set bit must leave no other inward corner
        const inner = reflex & ((1 << b) - (2 << a));
        const outer = reflex & ~((2 << b) - (1 << a));
        if ((inner & (inner - 1)) | (outer & (outer - 1))) continue;
        if (!separates(data, dim, a, b, sign)) continue;

        // Failed attempts can reuse the array. A successful pair overwrites every entry
        indices ||= new Array(3 * (n - 2));
        if (arc(data, dim, n, a, b, inner, reflex, sign, indices, 0) &&
            arc(data, dim, n, b, a, outer, reflex, sign, indices, 3 * (b - a - 1))) return indices;
    }
    return null;
}

// Walk the arc from a to b and close it along the diagonal. Fan from the inward
// corner if there is one, otherwise prefer an endpoint that was inward before the split
function arc(data: NumericArray, dim: number, n: number, a: number, b: number, inner: number, reflex: number, sign: number, indices: number[], k: number) {
    const endpoint = (reflex & (1 << a)) || !(reflex & (1 << b)) ? a : b;
    const v = inner ? 31 - Math.clz32(inner) : endpoint;
    const x = data[v * dim], y = data[v * dim + 1];
    let i = v === b ? a : v + 1 === n ? 0 : v + 1;
    const fx = data[i * dim] - x, fy = data[i * dim + 1] - y;
    let px = fx, py = fy, prevSq = fx * fx + fy * fy, pastHalf = 0;
    for (;;) {
        const j = i === b ? a : i + 1 === n ? 0 : i + 1;
        if (j === v) return true;
        const qx = data[j * dim] - x, qy = data[j * dim + 1] - y;
        const sq = qx * qx + qy * qy;
        // Twice the area and squared spoke lengths scale together. The second
        // test rejects a fan that wraps around its center
        const round = (fx * qy - fy * qx) * sign;
        if (!((px * qy - py * qx) * sign > (prevSq + sq) / 128) || (pastHalf & +(round >= 0))) return false;
        pastHalf |= +(round <= 0);
        indices[k++] = v;
        indices[k++] = sign > 0 ? i : j;
        indices[k++] = sign > 0 ? j : i;
        px = qx; py = qy; prevSq = sq; i = j;
    }
}

// The open arcs must lie in opposite open half-planes. Their fans can
// then meet only along the common diagonal
function separates(data: NumericArray, dim: number, a: number, b: number, sign: number) {
    const x = data[a * dim], y = data[a * dim + 1];
    const dx = (data[b * dim] - x) * sign, dy = (data[b * dim + 1] - y) * sign;
    for (let i = (a + 1) * dim; i < b * dim; i += dim) {
        if (!((data[i] - x) * dy > (data[i + 1] - y) * dx)) return false;
    }
    for (let i = 0; i < a * dim; i += dim) {
        if (!((data[i] - x) * dy < (data[i + 1] - y) * dx)) return false;
    }
    for (let i = (b + 1) * dim; i < data.length; i += dim) {
        if (!((data[i] - x) * dy < (data[i + 1] - y) * dx)) return false;
    }
    return true;
}

// Verify a single fan, then return its triangles or the convex pattern
function finish(data: NumericArray, dim: number, n: number, v: number, area: number, convex: boolean) {
    const end = data.length;
    const vi = v * dim, vx = data[vi], vy = data[vi + 1];
    let i = vi + dim < end ? vi + dim : 0;
    const fx = data[i] - vx, fy = data[i + 1] - vy;
    for (let k = 2, px = fx, py = fy, pastHalf = false; k < n; k++) {
        i = i + dim < end ? i + dim : 0;
        const qx = data[i] - vx, qy = data[i + 1] - vy;
        if (!((px * qy - py * qx) * area > 0)) return null;
        const round = (fx * qy - fy * qx) * area;
        if (!pastHalf) pastHalf = !(round > 0);
        else if (round > 0 || (round === 0 && fx * qx + fy * qy > 0)) return null;
        px = qx; py = qy;
    }

    const triangles: number[] = [];
    if (!convex) {
        // one reflex vertex: fan from it
        for (let k = 2, a = v + 1 < n ? v + 1 : 0; k < n; k++) {
            const b = a + 1 < n ? a + 1 : 0;
            triangles.push(v, a, b);
            a = b;
        }
        return triangles;
    }
    // These are the first four outputs of the stride loop below. V8 can
    // share a literal's storage until the caller writes to the array
    if (n === 5) return [0, 1, 2, 2, 3, 4, 0, 2, 4];
    if (n === 6) return [0, 1, 2, 2, 3, 4, 4, 5, 0, 0, 2, 4];
    if (n === 7) return [0, 1, 2, 2, 3, 4, 4, 5, 6, 0, 2, 4, 4, 6, 0];
    if (n === 8) return [0, 1, 2, 2, 3, 4, 4, 5, 6, 6, 7, 0, 0, 2, 4, 4, 6, 0];
    // Convex rings of the same size have identical diagonals. Keep the cached array private
    if (n <= CACHE_LIMIT && patterns[n]) return patterns[n].slice();

    // Each round removes every second vertex, doubling the stride of the survivors
    for (let step = 1; 2 * step < n; step *= 2) {
        for (let a = 0; a + step < n; a += 2 * step) {
            triangles.push(a, a + step, a + 2 * step < n ? a + 2 * step : 0);
        }
    }
    if (n <= CACHE_LIMIT) patterns[n] = triangles.slice();
    return triangles;
}
