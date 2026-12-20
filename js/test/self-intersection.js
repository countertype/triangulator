// Brute-force test for whether a contour intersects itself. Test support only: the check scripts use it as
// an independent reference for the sweeps, and the library never loads it
//
// A contour intersects itself if any two of its edges touch or cross, other than consecutive edges at the
// vertex they share. A zero-length edge and an edge that folds back onto the previous one also count
//
// O(n^2): every pair of edges is tested. With coordinates whose cross products are exact (integers up to
// 2^25, for instance) the answer is exact. Otherwise rounding can make it report an intersection that is
// not there, but never miss one

/**
 * @param {ArrayLike<number>} data flat vertex coordinates of one contour
 * @param {number} dim number of coordinates per vertex
 * @returns {boolean}
 */
export default function selfIntersects(data, dim) {
    const end = data.length;
    for (let i = 0, p = end - dim; i < end; p = i, i += dim) {
        // edge a-b, and its direction e
        const ax = data[p], ay = data[p + 1], bx = data[i], by = data[i + 1];
        const ex = bx - ax, ey = by - ay;
        if (!(ex !== 0 || ey !== 0)) return true; // zero length, or NaN

        // the next edge must not fold back onto this one
        const q = i + dim < end ? i + dim : 0, fx = data[q] - bx, fy = data[q + 1] - by;
        if (ex * fy - ey * fx === 0 && ex * fx + ey * fy <= 0) return true;

        // every later edge c-d that is not adjacent to a-b
        for (let j = i + 2 * dim, last = i === 0 ? end - dim : end; j < last; j += dim) {
            const cx = data[j - dim], cy = data[j - dim + 1], dx = data[j], dy = data[j + 1];
            // c and d strictly on the same side of a-b: no contact
            const d1 = ex * (cy - ay) - ey * (cx - ax), d2 = ex * (dy - ay) - ey * (dx - ax);
            if ((d1 > 0 && d2 > 0) || (d1 < 0 && d2 < 0)) continue;
            if (d1 === 0 && d2 === 0) {
                // collinear: disjoint only if their extents along the dominant axis do not overlap
                if (ex * ex >= ey * ey) {
                    if (Math.max(cx, dx) < Math.min(ax, bx) || Math.min(cx, dx) > Math.max(ax, bx)) continue;
                } else if (Math.max(cy, dy) < Math.min(ay, by) || Math.min(cy, dy) > Math.max(ay, by)) continue;
                return true;
            }
            // a and b strictly on the same side of c-d: no contact
            const gx = dx - cx, gy = dy - cy;
            const d3 = gx * (ay - cy) - gy * (ax - cx), d4 = gx * (by - cy) - gy * (bx - cx);
            if ((d3 > 0 && d4 > 0) || (d3 < 0 && d4 < 0)) continue;
            return true;
        }
    }
    return false;
}
