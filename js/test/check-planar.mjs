// Check planar.js and planar-fixed.js. Either may decline an input, but whatever it accepts must be
// triangulated correctly. Neither adds vertices, so accepting an input that crosses itself would show up
// as a wrong area
//
// Inputs: random polygons, most of which cross themselves, compared with the filled area computed
// independently (areas.mjs); and every tile polygon, compared with crossing.js. Both fill rules
import planar from '../src/planar.js';
import planarFixed, {SIZE} from '../src/planar-fixed.js';
import sweep from '../src/crossing.js';
import {trianglesArea, filledArea} from '../../fixtures/areas.mjs';
import {readTilesFixture, randomCases} from '../../fixtures/index.mjs';

// `most` is the vertex limit of the method under test
for (const [name, plain, most] of [['planar', planar, Infinity], ['planar-fixed', planarFixed, SIZE]]) for (const rule of ['evenodd', 'nonzero']) {
    let right = 0, wrong = 0, declined = 0, first = null;
    const cases = +process.argv[2] || 60000;
    for (const {vertices: c, holes} of randomCases(cases)) {
        const n = c.length / 2;
        if (n > most) continue;
        const t = plain(c, holes, 2, rule === 'nonzero');
        if (!t) { declined++; continue; }
        const want = filledArea(c, holes, rule), got = trianglesArea({triangles: t, vertices: c});
        if (Math.abs(got - want) <= 1e-7 * Math.max(1, want)) right++; else { wrong++; first = first || {c, holes, why: `area ${got} instead of ${want}`}; }
    }
    console.log(`${name} ${rule} random: ${right} right, ${wrong} wrong, ${declined} not taken, of ${cases}`);
    if (first) console.log('first failure:', JSON.stringify(first));

    let tiles = 0, taken = 0, bad = 0;
    for (const d of readTilesFixture()) {
        if (d.vertices.length > 2 * most) continue;
        tiles++;
        const t = plain(d.vertices, d.holes, 2, rule === 'nonzero');
        if (!t) continue;
        taken++;
        const want = trianglesArea(sweep(d.vertices, d.holes, 2, rule)), got = trianglesArea({triangles: t, vertices: d.vertices});
        if (Math.abs(got - want) > 1e-7 * Math.max(1, want)) { bad++; if (bad < 4) console.log('wrong area on a tile polygon', got, want, d.vertices.length / 2); }
    }
    console.log(`${name} ${rule} tiles:`, {tiles, taken, wrong: bad});
}
