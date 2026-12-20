// Compare self-intersecting inputs with libtess-ts under both fill rules.
// Run node bench-vs-others.mjs [rounds] after installing libtess-ts@0.1.0
import {triangulate} from '../js/src/index.js';
import {trianglesArea, filledArea} from '../fixtures/areas.mjs';
import {randomCases} from '../fixtures/index.mjs';
import libtess from './bench-libtess-ts.mjs';

const rounds = Number(process.argv[2] || 15);
if (!Number.isInteger(rounds) || rounds < 1) throw new Error('Expected a positive number of passes');

// Keep every input in the timed pass, including calls that throw
function attempt(run, d) {
    try {
        return run(d);
    } catch (err) {
        return {error: err};
    }
}

function time(set, libraries) {
    const best = {};
    for (const name in libraries) best[name] = Infinity;
    for (let round = 0; round < rounds; round++) {
        for (const name in libraries) {
            const run = libraries[name], start = performance.now();
            for (let i = 0; i < set.length; i++) attempt(run, set[i]);
            best[name] = Math.min(best[name], performance.now() - start);
        }
    }
    return best;
}

// Compare triangle areas with an independent integration of the filled area
const few = [], many = [];
for (const d of randomCases(20000)) {
    (d.vertices.length <= 24 ? few : many).push(d);
}
console.log(process.version, 'V8', process.versions.v8, rounds, 'passes');
console.log('| vertices | rule | count | libtess-ts ms | triangulator ms | libtess-ts wrong | threw | triangulator wrong | threw |');
console.log('|---|---|--:|--:|--:|--:|--:|--:|--:|');
for (const [name, set] of [['up to 12', few], ['13 and more', many]]) {
    for (const rule of ['evenodd', 'nonzero']) {
        const libraries = {libtess: d => libtess(d.vertices, d.holes, rule), triangulator: d => triangulate(d.vertices, d.holes, 2, rule)};
        const best = time(set, libraries);
        const wrong = {libtess: 0, triangulator: 0};
        const threw = {libtess: 0, triangulator: 0};
        for (const [i, d] of set.entries()) {
            const want = filledArea(d.vertices, d.holes, rule);
            for (const library in libraries) {
                const result = attempt(libraries[library], d);
                if (result && 'error' in result) {
                    if (threw[library]++ === 0) console.warn(library, rule, name, 'first exception at', i, result.error?.message);
                    continue;
                }
                const area = result ? trianglesArea(result) : NaN;
                if (!Number.isFinite(area) || Math.abs(area - want) > 1e-7 * Math.max(1, want)) wrong[library]++;
            }
        }
        console.log(`| ${name} | ${rule} | ${set.length} | ${best.libtess.toFixed(1)} | ${best.triangulator.toFixed(1)} | ` +
            `${wrong.libtess} | ${threw.libtess} | ${wrong.triangulator} | ${threw.triangulator} |`);
    }
}
