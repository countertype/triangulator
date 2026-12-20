import {readTilesFixture} from '../fixtures/index.mjs';
import triangulate from '../js/src/index.js';

const tiles = readTilesFixture();

function quality(polygons) {
    let count = 0, sum = 0, below1 = 0, below5 = 0;
    for (const {vertices, holes} of polygons) {
        const {vertices: xy, triangles} = triangulate(vertices, holes);
        for (let i = 0; i < triangles.length; i += 3) {
            const a = triangles[i] * 2, b = triangles[i + 1] * 2, c = triangles[i + 2] * 2;
            const ux = xy[b] - xy[a], uy = xy[b + 1] - xy[a + 1];
            const vx = xy[c] - xy[a], vy = xy[c + 1] - xy[a + 1];
            const ab = ux * ux + uy * uy, ac = vx * vx + vy * vy;
            const bc = (ux - vx) ** 2 + (uy - vy) ** 2;
            // The smallest angle faces the shortest side. Use atan2 to resolve very small angles
            const dot = (ab + ac + bc) / 2 - Math.min(ab, ac, bc);
            const angle = Math.atan2(Math.abs(ux * vy - uy * vx), dot) * 180 / Math.PI;
            sum += angle;
            if (angle < 1) below1++;
            if (angle < 5) below5++;
            count++;
        }
    }
    const percent = n => (100 * n / count).toFixed(2) + '%';
    return {polygons: polygons.length, triangles: count, 'mean minimum': (sum / count).toFixed(2) + '°',
        'below 1°': percent(below1), 'below 5°': percent(below5)};
}

console.table({
    '4 vertices': quality(tiles.filter(d => d.vertices.length === 8)),
    '129+ vertices': quality(tiles.filter(d => d.vertices.length > 256)),
    all: quality(tiles)
});
