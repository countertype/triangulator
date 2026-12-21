// Shared inputs for the JS and TS checks and the Rust fixture exporter
import {readFileSync} from 'node:fs';
import {flatten} from './earcut/earcut.js';
export {deviation} from './earcut/earcut.js';
export {readTilesFixture} from './earcut/tiles-fixture.js';

const read = file => JSON.parse(readFileSync(new URL('./earcut/' + file, import.meta.url), 'utf8'));

export function readCases() {
    return Object.keys(read('expected.json').triangles).map(id => ({
        id, ...flatten(read('polygons/' + id + '.json'))
    }));
}

export function xy({vertices, dimensions}) {
    return dimensions === 2 ? vertices : vertices.filter((_, i) => i % dimensions < 2);
}

// Keep the seed and draw order stable so all three implementations see the same contours
export function* randomCases(count) {
    let seed = 7;
    const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
    for (let k = 0; k < count; k++) {
        const n = 3 + (random() * (k % 10 === 0 ? 40 : k % 97 === 0 ? 300 : 9) | 0);
        const grid = [6, 50, 0][k % 3], vertices = [], holes = [];
        for (let i = 0; i < 2 * n; i++) vertices.push(grid ? random() * grid | 0 : random() * 100);
        if (k % 4 === 0 && n >= 6) holes.push(3 + (random() * (n - 5) | 0));
        yield {vertices, holes, dimensions: 2};
    }
}

// Each diamond splits and rejoins the same long chain of collinear vertices.
// There are 5n + 3 input vertices, of which 4n belong to holes
export function splitChain(n, sign = 1) {
    const vertices = [n, 0, 3 * n, 3 * n, -6 * n, 3 * n], holes = [];
    for (let i = n; i > 0; i--) vertices.push(n - i, i);
    for (let i = 1; i <= n; i++) {
        const x = -2 * i, y = n + i;
        holes.push(vertices.length / 2);
        vertices.push(x, y, x - 0.125, y + 0.25, x, y + 0.5, x + 0.125, y + 0.25);
    }
    for (let i = 0; i < vertices.length; i += 2) vertices[i] *= sign;
    return {vertices, holes};
}

// A row of squares touching only at opposite corners exercises a shared
// event at every join. Translate the row across x = 0 to test search hints
export function touchingSquares(count) {
    const vertices = [], holes = [];
    for (let i = 0; i < count; i++) {
        if (i) holes.push(4 * i);
        const x = i - count / 2;
        vertices.push(x, i, x + 1, i, x + 1, i + 1, x, i + 1);
    }
    return {vertices, holes};
}
