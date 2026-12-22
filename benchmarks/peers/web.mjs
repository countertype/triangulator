import {readFileSync} from 'node:fs';
import {incircle} from 'robust-predicates';
import Delaunator from 'delaunator';
import earstrip, {ready} from 'earstrip';
import {poly2triIndices, cdtIndices} from '../polygon-adapters.mjs';
import {groupTiles, polygonArea, sample} from '../sample.mjs';
import libtess from '../bench-libtess-ts.mjs';
import {readTilesFixture} from '../../fixtures/index.mjs';
import {trianglesArea} from '../../fixtures/areas.mjs';
import earcut, {refine} from '../../fixtures/earcut/earcut.js';
import jsCdt from 'triangulator/cdt';
import tsCdt from 'triangulator-ts/cdt';
import js from '../../js/src/index.js';
import ts from '../../ts/dist/index.js';
import wasm from '../../wasm/dist/triangulator.js';
import {createTriangulator} from '../../wasm/index.js';

await ready;
const standardOnly = process.argv.includes('--standard');
let Constrainautor, tf, Triangle;
if (!standardOnly) {
    Constrainautor = (await import('@kninnug/constrainautor')).default;
    tf = await import('@polydera/trueform');
    Triangle = (await import('triangle-wasm')).default;

    // The Triangle loader predates Node's fetch and needs its filesystem path
    const fetch = globalThis.fetch;
    try {
        globalThis.fetch = undefined;
        await Triangle.init();
    } finally {
        globalThis.fetch = fetch;
    }
}

function cdtBuild() {
    const file = '../../wasm/target/peers/wasm32-unknown-unknown/release/triangulator_wasm.wasm';
    return createTriangulator(readFileSync(new URL(file, import.meta.url)));
}

function segments({vertices, holes}) {
    const edges = new Int32Array(vertices.length);
    let first = 0;
    for (const end of [...holes, vertices.length / 2]) {
        for (let i = first; i < end; i++) {
            edges[2*i] = i;
            edges[2*i+1] = i+1 < end ? i+1 : first;
        }
        first = end;
    }
    return edges;
}

function trueform(d) {
    const shape = [d.vertices.length / 2, 2];
    const points = tf.ndarray(Float64Array.from(d.vertices), shape);
    const edges = tf.ndarray(segments(d), shape);
    let result;
    try {
        result = tf.cdt(points, {edges, splitConstraints: false, returnIndexMap: true});
        const ids = result.indexMap.keptIds.data;
        return result.faces.data.map(i => ids[i]);
    } finally {
        result?.indexMap.delete();
        result?.faces.delete();
        result?.points.delete();
        points.delete();
        edges.delete();
    }
}

// Triangle needs one interior sample per hole. The first open strip above
// the lowest y has no intervening vertices, even for a concave hole
function seed(v, start, end) {
    let lo = Infinity, hi = Infinity;
    for (let i = start; i < end; i++) {
        const y = v[2*i+1];
        if (y < lo) { hi = lo; lo = y; }
        else if (y > lo && y < hi) hi = y;
    }
    const y = (lo + hi) / 2, xs = [];
    for (let i = start, j = end-1; i < end; j = i++) {
        const a = v[2*i+1], b = v[2*j+1];
        if ((a < y) !== (b < y)) xs.push(v[2*i] + (y-a) * (v[2*j]-v[2*i]) / (b-a));
    }
    xs.sort((a, b) => a-b);
    return [(xs[0]+xs[1])/2, y];
}

function triangle(d) {
    const {vertices, holes} = d;
    const holelist = [];
    for (let i = 0; i < holes.length; i++) holelist.push(...seed(vertices, holes[i], holes[i+1] ?? vertices.length/2));
    const input = Triangle.makeIO({pointlist: vertices, segmentlist: segments(d), holelist});
    const output = Triangle.makeIO();
    try {
        Triangle.triangulate('pzQB', input, output);
        return output.trianglelist.slice();
    } finally {
        Triangle.freeIO(output);
        Triangle.freeIO(input, true);
    }
}

function constrained(d) {
    const del = new Delaunator(d.vertices), con = new Constrainautor(del);
    const edges = segments(d);
    for (let i = 0; i < edges.length; i += 2) con.constrainOne(edges[i], edges[i+1]);
    // The mesh still covers the convex hull. Walk from the exterior and
    // toggle parity at each constrained segment to recover the polygon
    const {triangles: t, halfedges: twin} = del;
    const state = new Uint8Array(t.length / 3), todo = [], out = [];
    function visit(edge, inside) {
        const face = Math.floor(edge / 3);
        if (state[face]) return;
        state[face] = inside !== con.isConstrained(edge) ? 2 : 1;
        todo.push(3*face);
    }
    for (let i = 0; i < t.length; i++) if (twin[i] < 0) visit(i, false);
    while (todo.length) {
        const i = todo.pop(), inside = state[i/3] === 2;
        if (inside) out.push(t[i],t[i+1],t[i+2]);
        for (let j = i; j < i+3; j++) if (twin[j] >= 0) visit(twin[j], inside);
    }
    return out;
}

const from = fn => d => fn(d.vertices, d.holes, 2, 'evenodd').triangles;
const refined = run => d => {
    const t = run(d);
    refine(t, d.vertices);
    return t;
};
// Keep eligibility separate too. A JS exclusion should never change
// which polygons are timed by a WebAssembly method
const plain = {
    JS: from(js), TS: from(ts),
    earcut: d => earcut(d.vertices, d.holes),
    libtess: d => libtess(d.vertices, d.holes, 'evenodd').triangles
};
const groupsByRuntime = [
    ['JavaScript', false, plain],
    ['JavaScript', true, !standardOnly && {
        JS: from(jsCdt), TS: from(tsCdt), earcut: refined(plain.earcut),
        constrained, poly2tri: poly2triIndices, cdt2d: cdtIndices
    }],
    ['WebAssembly', false, {
        WASM: from(wasm),
        earstrip: d => earstrip(d.vertices, d.holes)
    }],
    ['WebAssembly', true, !standardOnly && {
        WASM: from(cdtBuild()), trueform, triangle
    }]
];

function validate(d, t, cdt) {
    const {vertices: v, holes} = d, n = v.length / 2;
    if (t.length % 3 || t.some(i => !Number.isInteger(i) || i < 0 || i >= n)) return 'indices';
    if (trianglesArea({vertices: v, triangles: t}) !== polygonArea(d)) return 'area';
    if (!cdt) return;
    if (t.length !== 3 * (n + 2 * holes.length - 2)) return 'count';

    // Normalize winding before checking the opposite vertex. An edge on
    // the boundary has no twin, and a cocircular tie admits either diagonal
    const edges = new Map();
    for (let i = 0; i < t.length; i += 3) {
        let a = t[i], b = t[i + 1], c = t[i + 2];
        const turn = (v[2*b] - v[2*a]) * (v[2*c+1] - v[2*a+1]) - (v[2*c] - v[2*a]) * (v[2*b+1] - v[2*a+1]);
        if (!turn) return 'degenerate';
        if (turn < 0) [a, b] = [b, a];
        for (let j = 0; j < 3; j++) {
            if (edges.has(a*n + b)) return 'duplicate';
            edges.set(a*n + b, c);
            const k = edges.get(b*n + a);
            if (k !== undefined && incircle(v[2*a], v[2*a+1], v[2*b], v[2*b+1],
                v[2*c], v[2*c+1], v[2*k], v[2*k+1]) > 0) return 'circle';
            [a, b, c] = [b, c, a];
        }
    }
    let start = 0;
    for (const end of [...holes, n]) {
        for (let i = start, j = end - 1; i < end; j = i++) {
            if (edges.delete(i*n + j) === edges.delete(j*n + i)) return 'boundary';
        }
        start = end;
    }
    for (const key of edges.keys()) {
        if (!edges.has(key % n * n + Math.floor(key / n))) return 'unpaired';
    }
}

const groups = groupTiles(readTilesFixture());
let sink = 0;
console.log(process.version, process.versions.v8);
for (const [runtime, cdt, methods] of groupsByRuntime) {
    if (!methods) continue;
    console.log(runtime, cdt ? 'CDT' : 'standard');
    for (const [name, group] of Object.entries(groups)) {
        const rows = Object.entries(methods);
        if (runtime === 'JavaScript' && name === 'convex') rows.push(['Delaunator', d => new Delaunator(d.vertices).triangles]);
        const excluded = {};
        const valid = sample(group).filter(d => {
            let accepted = true;
            for (const [key, run] of rows) {
                let reason;
                try {
                    reason = validate(d, run(d), cdt);
                } catch (err) {
                    reason = 'exception';
                    if (!excluded[key]) console.warn(key, err.message);
                }
                if (!reason) continue;
                accepted = false;
                const failures = excluded[key] ??= {};
                failures[reason] = (failures[reason] || 0) + 1;
            }
            return accepted;
        });
        console.log(name, valid.length, 'excluded', excluded);
        if (!valid.length) throw Error('No common inputs');
        if (process.argv.includes('--check')) continue;
        // Repeat short samples so a single timer interval covers several milliseconds
        const repeats = (cdt ? {convex: 8, other: 4, holes: 1, large: 1}
            : {convex: 64, other: 16, holes: 4, large: 1})[name];
        const times = rows.map(() => []);
        for (let round = 0; round < 13; round++) {
            for (let k = 0; k < rows.length; k++) {
                const i = (k + round) % rows.length, run = rows[i][1], start = performance.now();
                for (let r = 0; r < repeats; r++) {
                    for (const d of valid) {
                        const t = run(d);
                        sink += t.length + t[0];
                    }
                }
                if (round >= 4) times[i].push((performance.now() - start) / repeats);
            }
        }
        console.log('ms', Object.fromEntries(rows.map(([key], i) => [key, +times[i].sort((a, b) => a - b)[4].toFixed(3)])));
    }
}
console.log('checksum', sink);
