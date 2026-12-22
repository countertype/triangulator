import type {NumericArray, FillRule, Triangulation} from './types.js';
import crossing from './crossing.js';
import fan from './fan.js';
import planar, {planarOrder} from './planar.js';

export type {FillRule, NumericArray, Triangulation} from './types.js';

/**
 * Triangulate one or more closed contours. The fill rule selects the interior
 * when contours overlap or cross. Each index refers to a vertex in the returned
 * `vertices`, which is the input itself unless the crossing sweep adds points.
 * New points follow the original vertices in a Float64Array with the same stride
 *
 * Calls share scratch space and must finish before another call starts
 *
 * @param data flat vertex coordinates, `dim` numbers per vertex (x and y first)
 * @param holeIndices vertex index at which each contour after the first starts
 * @param dim number of coordinates per vertex in `data`
 * @param rule fill rule (defaults to nonzero)
 * @returns The mesh, or null for invalid input or an unresolved crossing.
 */
export function triangulate<T extends NumericArray>(
    data: T,
    holeIndices?: NumericArray | null,
    dim = 2,
    rule: FillRule = 'nonzero'
): Triangulation<T> | null {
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
export function adaptive(data: NumericArray, holes: NumericArray | null | undefined, dim: number, nonzero: boolean): number[] | null {
    return planar(data, holes, dim, nonzero);
}

/**
 * The benchmark baseline tries a fan, then `crossing` for everything else. Same contract as `triangulate`
 */
export function triangulateOneSweep<T extends NumericArray>(
    data: T,
    holeIndices?: NumericArray | null,
    dim = 2,
    rule: FillRule = 'nonzero'
): Triangulation<T> | null {
    if (dim !== 2 && (!Number.isInteger(dim) || dim < 2)) return null;
    if (!(holeIndices && holeIndices.length) && data.length >= 3 * dim) {
        const triangles = fan(data, dim);
        if (triangles) return {triangles, vertices: data};
    }
    return crossing(data, holeIndices, dim, rule);
}
