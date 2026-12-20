import {readFileSync} from 'node:fs';
import {GluTesselator, GLU_TESS} from 'libtess-ts';

const manifest = new URL('../package.json', import.meta.resolve('libtess-ts'));
console.log('libtess-ts', JSON.parse(readFileSync(manifest, 'utf8')).version);

// libtess-ts through its GLU-style interface: one tessellator per fill rule, kept between polygons.
// It reports triangle vertices one at a time and asks for a new vertex wherever edges cross
let tessVertices = [], tessTriangles = [];
function tessellator(rule) {
    const tess = new GluTesselator();
    // Version 0.1.0 can return null for a zero payload. Give both input and
    // combined vertices one-based IDs, then convert the callback to indices
    tess.gluTessCallback(GLU_TESS.VERTEX_DATA, i => tessTriangles.push(i - 1));
    tess.gluTessCallback(GLU_TESS.EDGE_FLAG, () => {}); // asks for triangles rather than fans and strips
    tess.gluTessCallback(GLU_TESS.COMBINE, coords => { tessVertices.push(coords[0], coords[1]); return tessVertices.length / 2; });
    tess.gluTessProperty(GLU_TESS.WINDING_RULE, rule === 'nonzero' ? 1 : 0);
    tess.gluTessNormal(0, 0, 1);
    return tess;
}
const tessellators = {evenodd: tessellator('evenodd'), nonzero: tessellator('nonzero')};
export default function libtess(data, holes, rule = 'evenodd') {
    const tess = tessellators[rule], n = data.length / 2;
    tessVertices = Array.from(data);
    tessTriangles = [];
    tess.gluTessBeginPolygon();
    for (let h = 0; h <= holes.length; h++) {
        const from = h ? holes[h - 1] : 0, to = h < holes.length ? holes[h] : n;
        tess.gluTessBeginContour();
        for (let i = from; i < to; i++) tess.gluTessVertex([data[2 * i], data[2 * i + 1], 0], i + 1);
        tess.gluTessEndContour();
    }
    try {
        tess.gluTessEndPolygon();
    } catch (err) {
        // A failed sweep may leave the tessellator partway through a polygon
        tessellators[rule] = tessellator(rule);
        throw err;
    }
    return {triangles: tessTriangles, vertices: tessVertices};
}
