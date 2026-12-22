import fan from './fan.js';
import planar from './planar.js';

/**
 * Triangulate a simple outline and its holes using only input vertices.
 * Contours close automatically. Either winding is accepted.
 *
 * @param {ArrayLike<number>} data Flat coordinates with finite x and y first
 * @param {ArrayLike<number> | null} [holeIndices] First vertex of each hole
 * @param {number} [dim=2] Coordinates per vertex
 * @returns {number[] | null} Counterclockwise triples, or null if the planar sweep declines
 */
export function triangulateIndices(data, holeIndices, dim = 2) {
    if (dim !== 2 && (!Number.isInteger(dim) || dim < 2)) return null;
    const n = data.length / dim;
    if (!Number.isInteger(n) || n < 3 || n > 0x40000000) return null;
    if (!holeIndices || holeIndices.length === 0) {
        const triangles = fan(data, dim, true);
        if (triangles) return triangles;
    } else if (!Number.isInteger(holeIndices.length) || holeIndices.length < 0) return null;
    // Every boundary toggles the fill, regardless of contour direction.
    return planar(data, holeIndices, dim, false);
}

export default triangulateIndices;
