import type {NumericArray, FillRule, Triangulation} from './types.js';
import crossing from './crossing.js';
import fan from './fan.js';
import fixed, {SIZE, fixedOrder} from './planar-fixed.js';
import planar, {planarOrder} from './planar.js';

export type {FillRule, NumericArray, Triangulation} from './types.js';

// The two planar sweeps accept the same geometry. Pick one by total vertex
// count. A decline goes straight to the sweep that can add intersections
export function adaptive(data: NumericArray, holes: NumericArray | null | undefined, dim: number, nonzero: boolean): number[] | null {
    return data.length <= SIZE * dim ? fixed(data, holes, dim, nonzero) : planar(data, holes, dim, nonzero);
}

/**
 * Triangulate an outline made of one or more closed contours. The contours may touch, overlap or cross
 * themselves and each other; `rule` decides what counts as inside. A polygon with holes is the common
 * case: an outer contour followed by its holes
 *
 * The result indexes `vertices`. This is `data` itself unless new intersection points are needed.
 * In that case a new Float64Array holds the input followed by the added vertices
 *
 * Not re-entrant: the working memory is shared between calls
 *
 * @param data flat vertex coordinates, `dim` numbers per vertex (x and y first)
 * @param holeIndices vertex index at which each contour after the first starts
 * @param dim number of coordinates per vertex in `data`
 * @param rule fill rule (defaults to nonzero)
 * @returns null for fewer than three vertices
 *     or a coordinate that is not a finite number
 */
export function triangulate<T extends NumericArray>(
    data: T,
    holeIndices?: NumericArray | null,
    dim = 2,
    rule: FillRule = 'nonzero'
): Triangulation<T> | null {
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
export function triangulateOneSweep<T extends NumericArray>(
    data: T,
    holeIndices?: NumericArray | null,
    dim = 2,
    rule: FillRule = 'nonzero'
): Triangulation<T> | null {
    if (!(holeIndices && holeIndices.length) && data.length >= 3 * dim) {
        const triangles = fan(data, dim);
        if (triangles) return {triangles, vertices: data};
    }
    return crossing(data, holeIndices, dim, rule);
}
