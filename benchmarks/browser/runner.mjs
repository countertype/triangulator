import earcut from '../../fixtures/earcut/earcut.js';
import triangulate from '../../js/src/index.js';
import {decodeTilesFixture} from '../../fixtures/earcut/tiles-decode.js';
import {trianglesArea, filledArea} from '../../fixtures/areas.mjs';
import {groupTiles, polygonArea, sample} from '../sample.mjs';

const demos = [
    null, // The page supplies the flattened SVG on the first preview
    {vertices: [0, 0, 12, 0, 12, 4, 9, 4, 9, 7, 5, 7, 5, 5, 0, 5, 2, 1, 2, 4, 4, 4, 4, 1, 6, 2, 6, 5, 8, 5, 8, 2], holes: [8, 12]},
    {crossing: true, vertices: [0, 0, 10, 6, 0, 6, 10, 0], holes: []},
    {crossing: true, vertices: [-3, 0, 3, 0, 2, 2, -2, -2, 2, -2, -2, 2], holes: []}
];
const methods = [
    (d, rule = 'nonzero') => triangulate(d.vertices, d.holes, 2, rule),
    d => ({triangles: earcut(d.vertices, d.holes, 2), vertices: d.vertices})
];

function inspect(fn, d, area, rule) {
    try {
        const result = fn(d, rule);
        if (!result) return {error: 'No result'};
        const {vertices, triangles} = result;
        if (triangles.length % 3 || triangles.some(i => !Number.isInteger(i) || i < 0 || i * 2 >= vertices.length)) {
            return {error: 'Invalid indices'};
        }
        const error = Math.abs(trianglesArea(result) - area);
        return {...result, error: error <= 1e-7 * Math.max(1, area) ? '' : 'Area mismatch'};
    } catch (err) {
        return {error: err.message || 'Exception'};
    }
}

function preview(group, index, rule, samples) {
    const set = group === 'demo' ? demos : samples[group];
    index = (index + set.length) % set.length;
    const d = set[index];
    const area = group === 'demo' ? filledArea(d.vertices, d.holes, rule) : polygonArea(d);
    return {type: 'mesh', group, index, rule, ...d, results: methods.map(fn => inspect(fn, d, area, rule))};
}

function* run(name, set, passes) {
    // Keep input decoding, validation, preview drawing and messaging outside the timer
    const failures = [0, 0];
    for (let j = 0; j < set.length; j++) {
        if (j && j % 4096 === 0) yield {type: 'progress', name, pass: -1};
        const d = set[j];
        const area = polygonArea(d);
        for (let i = 0; i < 2; i++) if (inspect(methods[i], d, area).error) failures[i]++;
    }
    const times = [[], []];
    let checksum = 0;
    // Batch fast groups to keep each measurement well above the browser clock resolution
    let repeats = 1;
    for (let pass = -2; pass < passes; pass++) {
        let fastest = Infinity;
        for (let j = 0; j < 2; j++) {
            const i = (pass + j) & 1, fn = methods[i];
            if (failures[i]) continue;
            const start = performance.now();
            for (let k = 0; k < repeats; k++) {
                for (const d of set) checksum += fn(d).triangles.length;
            }
            const ms = performance.now() - start;
            fastest = Math.min(fastest, ms);
            if (pass >= 0) times[i].push(ms / repeats);
            if (j === 0 && ms > 50) yield {type: 'progress', name, pass};
        }
        if (pass === -2) repeats = Math.min(128, Math.max(1, Math.ceil(10 / Math.max(fastest, 0.05))));
        yield {type: 'progress', name, pass: pass + 1};
    }
    const medians = times.map(t => t.length ? t.sort((a, b) => a - b)[passes >> 1] : null);
    yield {type: 'row', name, medians, failures, checksum};
}

// The page and the worker consume identical steps. Only the page yields to
// the event loop between steps, outside the measured intervals
export function createRunner(bytes) {
    const tiles = decodeTilesFixture(bytes);
    const groups = groupTiles(tiles);
    const samples = Object.fromEntries(Object.entries(groups).map(([key, set]) => [key, sample(set)]));
    const sets = {...samples, all: tiles, rings: groups.other};
    const counts = Object.fromEntries(Object.entries(sets).map(([key, set]) => [key, set.length]));

    function* steps(data) {
        if (data.type === 'preview') {
            if (data.glyph) demos[0] = {vertices: data.glyph, holes: [], glyph: true, crossing: true};
            yield preview(data.group, data.index, data.rule, samples);
            return;
        }
        for (const key of data.keys) yield* run(key, sets[key], data.passes);
        yield {type: 'done'};
    }
    return {counts, steps};
}
