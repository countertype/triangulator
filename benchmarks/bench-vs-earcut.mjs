import published from '../fixtures/earcut/earcut.js';
import {triangulate, triangulateOneSweep} from '../js/src/index.js';
import fan from '../js/src/fan.js';
import {readTilesFixture} from '../fixtures/index.mjs';
const all = readTilesFixture();
const buckets = [['3-4', 3, 4, 0], ['5-8', 5, 8, 0], ['9-12', 9, 12, 0], ['13-16', 13, 16, 0], ['17-24', 17, 24, 0], ['25-40', 25, 40, 0], ['41-80', 41, 80, 0], ['81+', 81, 1e9, 0], ['holes, up to 80', 3, 80, 1], ['holes, 81+', 81, 1e9, 1]];
const fns = {'earcut 3.2.5': d => published(d.vertices, d.holes, 2), 'fan + robust only': d => triangulateOneSweep(d.vertices, d.holes, 2), triangulate: d => triangulate(d.vertices, d.holes, 2)};
const rows = {}, total = {polygons: 0, fanned: 0};
for (const [name, lo, hi, holes] of buckets) {
    const set = all.filter(d => { const n = d.vertices.length / 2; return n >= lo && n <= hi && (d.holes.length > 0) === !!holes; });
    const row = {polygons: set.length, fanned: holes ? 0 : set.filter(d => fan(d.vertices, 2)).length};
    for (const k in fns) row[k] = Infinity;
    for (let r = 0; r < 9; r++) for (const k in fns) { const fn = fns[k], s = performance.now(); for (let i = 0; i < set.length; i++) fn(set[i]); row[k] = Math.min(row[k], performance.now() - s); }
    total.polygons += set.length; total.fanned += row.fanned;
    for (const k in fns) { total[k] = (total[k] || 0) + row[k]; row[k] = +row[k].toFixed(1); }
    row['triangulate vs earcut'] = (row['earcut 3.2.5'] / row.triangulate).toFixed(2) + 'x';
    rows[name] = row;
}
for (const k in fns) total[k] = +total[k].toFixed(1);
total['triangulate vs earcut'] = (total['earcut 3.2.5'] / total.triangulate).toFixed(2) + 'x';
rows.all = total;
console.table(rows);
