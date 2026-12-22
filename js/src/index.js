import crossing from './crossing.js';
import fan from './fan.js';
import planar, {planarOrder} from './planar.js';

/**
 * Triangulate the filled region of one or more closed contours
 *
 * Each triple in `triangles` indexes `vertices`. Only the crossing sweep can
 * add vertices. When it does, `vertices` is a Float64Array with the input
 * followed by the intersections, with zeros beyond x and y. Otherwise
 * `vertices` is the original input.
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
    if (dim !== 2 && (!Number.isInteger(dim) || dim < 2)) return null;
    if (!(holeIndices && holeIndices.length) && data.length >= 3 * dim) {
        const triangles = fan(data, dim);
        if (triangles) return {triangles, vertices: data};
    }
    const triangles = planar(data, holeIndices, dim, rule === 'nonzero');
    if (triangles) return {triangles, vertices: data};
    return crossing(data, holeIndices, dim, rule, planarOrder(data.length / dim));
}

export default triangulate;
export {default as triangulateIndices} from './indices.js';

// The planar pass either returns indices into the input or declines
export function adaptive(data, holes, dim, nonzero) {
    return planar(data, holes, dim, nonzero);
}

/**
 * The benchmark baseline tries a fan, then `crossing` for everything else. Same contract as `triangulate`
 */
export function triangulateOneSweep(data, holeIndices, dim = 2, rule = 'nonzero') {
    if (dim !== 2 && (!Number.isInteger(dim) || dim < 2)) return null;
    if (!(holeIndices && holeIndices.length) && data.length >= 3 * dim) {
        const triangles = fan(data, dim);
        if (triangles) return {triangles, vertices: data};
    }
    return crossing(data, holeIndices, dim, rule);
}
