import crossing from './crossing.js';
import fan from './fan.js';
import fixed, {SIZE, fixedOrder} from './planar-fixed.js';
import planar, {planarOrder} from './planar.js';

// The two planar sweeps accept the same geometry. Pick one by total vertex
// count. A decline goes straight to the sweep that can add intersections
export function adaptive(data, holes, dim, nonzero) {
    return data.length <= SIZE * dim ? fixed(data, holes, dim, nonzero) : planar(data, holes, dim, nonzero);
}

/**
 * Triangulate the filled region of one or more closed contours
 *
 * Each triple in `triangles` indexes `vertices`. If a crossing needs a new
 * point, `vertices` is a Float64Array containing the input followed by the
 * new points, with zeros beyond x and y. Otherwise it is the input itself
 *
 * Calls share working memory. Let each call finish before starting another
 *
 * @param {ArrayLike<number>} data Flat coordinates with finite x and y first
 * @param {ArrayLike<number> | null} [holeIndices] Starting vertex index of each additional contour
 * @param {number} [dim=2] Number of coordinates per vertex
 * @param {'nonzero' | 'evenodd'} [rule='nonzero'] Fill rule for overlapping contours
 * @returns {{triangles: number[], vertices: ArrayLike<number>} | null} The mesh, or null on failure
 */
export function triangulate(data, holeIndices, dim = 2, rule = 'nonzero') {
    if (!(holeIndices && holeIndices.length) && data.length >= 3 * dim) {
        const triangles = fan(data, dim);
        if (triangles) return {triangles, vertices: data};
    }
    const triangles = adaptive(data, holeIndices, dim, rule === 'nonzero');
    if (triangles) return {triangles, vertices: data};
    const order = data.length <= SIZE * dim ? fixedOrder() : planarOrder();
    return crossing(data, holeIndices, dim, rule, order);
}

export default triangulate;

/**
 * Benchmark baseline: fan, then `crossing` for everything else. Same contract as `triangulate`
 */
export function triangulateOneSweep(data, holeIndices, dim = 2, rule = 'nonzero') {
    if (!(holeIndices && holeIndices.length) && data.length >= 3 * dim) {
        const triangles = fan(data, dim);
        if (triangles) return {triangles, vertices: data};
    }
    return crossing(data, holeIndices, dim, rule);
}
