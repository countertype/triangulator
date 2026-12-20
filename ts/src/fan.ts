import type {NumericArray} from './types.js';
// Fan triangulation of a single contour that has at most one reflex vertex. Returns null for any other contour,
// including one that is not simple
//
// Such a contour is star-shaped as seen from its reflex vertex (or from any vertex, if it is convex), so the
// triangles (v, a, b) over the edges a-b not incident to v triangulate it. The same triangles prove the
// contour simple: if they all have the contour's orientation and together sweep less than a full turn around v,
// they cannot overlap, and the contour is their outline. No sweep and no ear search are needed
//
// A convex contour is not fanned, which would give slivers. Every second vertex is cut off as an ear, and
// the remaining contour is treated the same way until a triangle is left
//
// O(n) time. Not re-entrant: `scratch` is shared between calls

// vertex indices of the contour still to be cut, for the convex case
let scratch = new Int32Array(64);

/**
 * @param data flat vertex coordinates of one contour of at least 3 vertices
 * @param dim number of coordinates per vertex
 * @returns triangle vertex indices, or null if the contour is not a simple fan
 */
export default function fan(data: NumericArray, dim: number): number[] | null {
    const end = data.length, n = end / dim;

    // n = 3: a triangle, unless degenerate
    if (n === 3) {
        const x = data[0], y = data[1];
        const t = (data[dim] - x) * (data[2 * dim + 1] - y) - (data[dim + 1] - y) * (data[2 * dim] - x);
        return t !== 0 && t - t === 0 ? [0, 1, 2] : null; // t - t is NaN for a coordinate that is not finite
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

    // Pass 1: count left and right turns, remember the last vertex of each kind, and accumulate twice the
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
    if (!(area !== 0)) return null; // also rejects NaN
    // `against` is the number of reflex vertices; v is the fan apex
    const against = area > 0 ? right : left;
    if (against > 1) return null;
    const v = against === 0 ? 0 : area > 0 ? lastRight : lastLeft;

    // Pass 2, the star test. Walk the contour from the vertex after v to the one before it. Every fan
    // triangle must have the contour's orientation, and the direction from v must never come back around to
    // where it started: `pastHalf` is set once it has turned at least 180 degrees from the first
    // direction f, and after that it must stay short of f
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
    if (against === 1) {
        // one reflex vertex: fan from it
        for (let k = 2, a = v + 1 < n ? v + 1 : 0; k < n; k++) {
            const b = a + 1 < n ? a + 1 : 0;
            triangles.push(v, a, b);
            a = b;
        }
        return triangles;
    }
    // convex: cut every second vertex off as an ear, and repeat on the vertices that are left
    if (n > scratch.length) scratch = new Int32Array(2 * n);
    for (let k = 0; k < n; k++) scratch[k] = k;
    for (let length = n; length > 2;) {
        let kept = 0;
        for (let k = 0; k < length; k += 2) {
            if (k + 1 < length) triangles.push(scratch[k], scratch[k + 1], scratch[k + 2 < length ? k + 2 : 0]);
            scratch[kept++] = scratch[k];
        }
        length = kept;
    }
    return triangles;
}
