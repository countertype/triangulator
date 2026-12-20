// Write the polygons that the Rust port is checked and timed on, as plain binary files:
//   cases.bin  the repo's fixtures and random self-crossing polygons, each with the area it has to come out
//              with under the even-odd and the nonzero rule
//   tiles.bin  the tile polygons of the benchmark
// A polygon is: u32 vertices, u32 holes, f64 even-odd area, f64 nonzero area, u32 per hole, f64 x and y per vertex
import fs from 'fs';
import {triangulate} from '../js/src/index.js';
import {trianglesArea, filledArea} from './areas.mjs';
import {readCases, readTilesFixture, randomCases, xy} from './index.mjs';

// SkPath stores float coordinates. Compute the reference after that conversion
// and keep the original double-precision fixtures intact
const f32 = process.argv.includes('--f32');
const rust = new URL(f32 ? '../rust/target/skia/' : '../rust/', import.meta.url);
if (f32) fs.mkdirSync(rust, {recursive: true});

function write(path, polygons) {
    let size = 0;
    for (const p of polygons) size += 24 + 4 * p.holes.length + 8 * p.vertices.length;
    const buf = Buffer.alloc(size);
    let at = 0;
    for (const p of polygons) {
        buf.writeUInt32LE(p.vertices.length / 2, at); buf.writeUInt32LE(p.holes.length, at + 4);
        buf.writeDoubleLE(p.evenodd, at + 8); buf.writeDoubleLE(p.nonzero, at + 16);
        at += 24;
        for (const h of p.holes) { buf.writeUInt32LE(h, at); at += 4; }
        for (const v of p.vertices) { buf.writeDoubleLE(v, at); at += 8; }
    }
    fs.writeFileSync(new URL(path, rust), buf);
    console.log(path, polygons.length, 'polygons,', size, 'bytes');
}

// the area by an independent method where that is quick enough, else what the JavaScript version gives
function withAreas(vertices, holes) {
    if (f32) vertices = vertices.map(Math.fround);
    const out = {vertices, holes};
    for (const rule of ['evenodd', 'nonzero']) {
        if (vertices.length / 2 <= 3000) out[rule] = filledArea(vertices, holes, rule);
        else { const r = triangulate(vertices, holes, 2, rule); out[rule] = r ? trianglesArea(r) : NaN; }
    }
    return out;
}

const cases = [];
for (const d of readCases()) {
    const vertices = xy(d);
    cases.push(withAreas(vertices, d.holes));
}
for (const {vertices, holes} of randomCases(+process.argv[2] || 30000)) {
    cases.push(withAreas(vertices, holes));
}
write('cases.bin', cases);

// tiles: valid input, so the area is that of the outline less the holes under either rule
const ringArea = (c, from, to) => { let s = 0; for (let i = from, j = to - 1; i < to; j = i++) s += (c[2 * j] - c[2 * i]) * (c[2 * i + 1] + c[2 * j + 1]); return Math.abs(s) / 2; };
write('tiles.bin', readTilesFixture().map((d) => {
    const vertices = f32 ? d.vertices.map(Math.fround) : d.vertices;
    const n = vertices.length / 2;
    let area = ringArea(vertices, 0, d.holes.length ? d.holes[0] : n);
    for (let h = 0; h < d.holes.length; h++) area -= ringArea(vertices, d.holes[h], h + 1 < d.holes.length ? d.holes[h + 1] : n);
    return {vertices, holes: d.holes, evenodd: area, nonzero: area};
}));
