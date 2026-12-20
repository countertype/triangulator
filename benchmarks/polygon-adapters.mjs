import poly2tri from 'poly2tri';
import cdt2d from 'cdt2d';

// All adapters start with flat xy coordinates and produce flat indices into those coordinates
export function poly2triIndices({vertices, holes}) {
    const rings = [];
    for (let h = 0; h <= holes.length; h++) {
        const ring = [];
        const first = h ? holes[h - 1] : 0, end = holes[h] ?? vertices.length / 2;
        for (let i = first; i < end; i++) {
            ring.push({x: vertices[2 * i], y: vertices[2 * i + 1], index: i});
        }
        rings.push(ring);
    }
    const sweep = new poly2tri.SweepContext(rings[0]);
    for (let i = 1; i < rings.length; i++) sweep.addHole(rings[i]);
    sweep.triangulate();
    const out = [];
    for (const tri of sweep.getTriangles()) {
        out.push(tri.getPoint(0).index, tri.getPoint(1).index, tri.getPoint(2).index);
    }
    return out;
}

export function cdtIndices({vertices, holes}) {
    const points = [], edges = [];
    for (let h = 0, first = 0; h <= holes.length; h++) {
        const end = holes[h] ?? vertices.length / 2;
        for (let i = first; i < end; i++) {
            points.push([vertices[2 * i], vertices[2 * i + 1]]);
            edges.push([i, i + 1 < end ? i + 1 : first]);
        }
        first = end;
    }
    const out = [];
    for (const face of cdt2d(points, edges, {exterior: false})) out.push(face[0], face[1], face[2]);
    return out;
}
