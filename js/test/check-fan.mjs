import fan from '../src/fan.js';
import selfIntersects from './self-intersection.js';
import {deviation} from '../../fixtures/index.mjs';
let seed = 11; const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
let fans = 0, notSimple = 0, badArea = 0, simple = 0, overEight = 0; const total = 600000;
for (let k = 0; k < total; k++) {
    const c = [];
    if (k % 3 === 2) { // near-convex rings of any size, some with a dent, some going around twice
        const n = 5 + (random() * 60 | 0), turns = random() < 0.15 ? 2 : 1, dent = random() < 0.4 ? (random() * n | 0) : -1;
        for (let i = 0; i < n; i++) { const t = 2 * Math.PI * turns * i / n, r = i === dent ? 30 + 40 * random() : 100 + (turns > 1 ? 0 : 3 * random()); c.push(Math.round(1000 * r * Math.cos(t)), Math.round(1000 * r * Math.sin(t))); }
    } else {
        const n = 3 + (random() * 10 | 0), grid = k % 2 ? 8 : 40;
        for (let i = 0; i < n; i++) c.push(random() * grid | 0, random() * grid | 0);
    }
    const t = fan(c, 2);
    if (!t) continue;
    fans++; if (c.length > 16) overEight++;
    const s = c.length <= 160 ? !selfIntersects(c, 2) : true;
    if (s) simple++;
    if (!s) { notSimple++; if (notSimple < 4) console.log('fan for a ring that is not simple', JSON.stringify(c)); }
    else if (deviation(c, null, 2, t) !== 0 || t.length !== 3 * (c.length / 2 - 2)) { badArea++; if (badArea < 4) console.log('bad', JSON.stringify(c), JSON.stringify(t)); }
}
console.log({total, fans, 'of them over 8 vertices': overEight, notSimple, badArea});
if (notSimple || badArea) process.exitCode = 1;
