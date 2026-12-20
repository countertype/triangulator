// Previous five-stage dispatcher retained for comparison only
import crossing from '../../js/src/crossing.js';
import fan from '../../js/src/fan.js';
import ring, {SIZE as RING_SIZE, why as ringWhy} from './ring.js';
import planarBounded, {SIZE as BOUNDED_SIZE, why as boundedWhy} from './planar-bounded.js';
import planar from './planar.js';

export function triangulate(data, holeIndices, dim = 2, rule = 'evenodd') {
    const nonzero = rule === 'nonzero', few = data.length <= BOUNDED_SIZE * dim && data.length >= 3 * dim;
    let triangles = null, crosses = false;

    // Each method below either returns a triangulation or declines, and the next one is tried. They are
    // ordered from the most restricted and fastest to the most general:
    //
    //   fan             one ring with at most one reflex vertex
    //   ring            one ring that does not touch or cross itself, up to RING_SIZE vertices
    //   planarBounded   rings that may share vertices but do not cross or overlap, up to BOUNDED_SIZE vertices
    //   planar          the same, any size
    //   crossing        anything; the only one that adds vertices
    //
    // `crosses` records that a method declined because the input crosses or overlaps itself. The two
    // planar methods decline exactly those inputs too, so they are skipped
    if (!(holeIndices && holeIndices.length) && data.length >= 3 * dim) {
        triangles = fan(data, dim) || (data.length <= RING_SIZE * dim ? ring(data, dim) : null);
        // ring declines for two reasons: a repeated point (which the planar methods accept) or a crossing
        crosses = !triangles && data.length <= RING_SIZE * dim && !ringWhy.shared;
    }
    if (!triangles && !crosses && few) {
        triangles = planarBounded(data, holeIndices, dim, nonzero);
        // it can also run out of its fixed chain storage, in which case planar may still succeed
        crosses = !triangles && !boundedWhy.room;
    }
    if (!triangles && !crosses) triangles = planar(data, holeIndices, dim, nonzero);
    return triangles ? {triangles, vertices: data} : crossing(data, holeIndices, dim, rule);
}

export default triangulate;
