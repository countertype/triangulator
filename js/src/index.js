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
 * Triangulate one or more closed contours. The fill rule selects the interior
 * when contours overlap or cross. Each index refers to a vertex in the returned
 * `vertices`, which is the input itself unless the sweep adds intersection points.
 * New points follow the original vertices in a Float64Array with the same stride
 *
 * Calls share scratch space and must finish before another call starts
 *
 * @param {ArrayLike<number>} data flat vertex coordinates, `dim` numbers per vertex (x and y first)
 * @param {ArrayLike<number> | null} [holeIndices] vertex index at which each contour after the first starts
 * @param {number} [dim=2] number of coordinates per vertex in `data`
 * @param {'nonzero' | 'evenodd'} [rule='nonzero'] fill rule
 * @returns {{triangles: number[], vertices: ArrayLike<number>} | null} null for fewer than three vertices
 *     or a nonfinite x or y coordinate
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
