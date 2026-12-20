export function trianglesArea(r) {
    const c = r.vertices, t = r.triangles;
    let sum = 0;
    for (let i = 0; i < t.length; i += 3) {
        const a = 2 * t[i], b = 2 * t[i + 1], e = 2 * t[i + 2];
        sum += Math.abs((c[b] - c[a]) * (c[e + 1] - c[a + 1]) - (c[b + 1] - c[a + 1]) * (c[e] - c[a])) / 2;
    }
    return sum;
}

// filled area: between consecutive heights where anything happens, edges don't cross, so the area is
// that of the trapezoids between neighboring edges that have a winding number that counts as inside
export function filledArea(c, holes, rule) {
    const n = c.length / 2, edges = [];
    for (let h = 0; h <= holes.length; h++) {
        const from = h ? holes[h - 1] : 0, to = h < holes.length ? holes[h] : n;
        if (to - from < 3) continue;
        for (let i = from; i < to; i++) {
            const j = i + 1 < to ? i + 1 : from;
            if (c[2 * i + 1] !== c[2 * j + 1]) edges.push(c[2 * i + 1] < c[2 * j + 1] ? [c[2 * i], c[2 * i + 1], c[2 * j], c[2 * j + 1], 1] : [c[2 * j], c[2 * j + 1], c[2 * i], c[2 * i + 1], -1]);
        }
    }
    const ys = new Set();
    for (let i = 0; i < n; i++) ys.add(c[2 * i + 1]);
    for (let i = 0; i < edges.length; i++) for (let j = i + 1; j < edges.length; j++) {
        const [ax, ay, bx, by] = edges[i], [cx, cy, dx, dy] = edges[j];
        const den = (bx - ax) * (dy - cy) - (by - ay) * (dx - cx);
        if (den === 0) continue;
        const t = ((cx - ax) * (dy - cy) - (cy - ay) * (dx - cx)) / den, u = ((cx - ax) * (by - ay) - (cy - ay) * (bx - ax)) / den;
        if (t > 0 && t < 1 && u > 0 && u < 1) ys.add(ay + t * (by - ay));
    }
    const levels = [...ys].sort((a, b) => a - b);
    let area = 0;
    for (let k = 0; k + 1 < levels.length; k++) {
        const y0 = levels[k], y1 = levels[k + 1], ym = (y0 + y1) / 2, xs = [];
        for (const [ax, ay, bx, by, wind] of edges) {
            if (ay <= y0 && by >= y1) { const at = y => ax + (y - ay) / (by - ay) * (bx - ax); xs.push([at(ym), at(y0) + at(y1), wind]); }
        }
        xs.sort((p, q) => p[0] - q[0]);
        for (let i = 0, wind = 0; i + 1 < xs.length; i++) {
            wind += xs[i][2];
            if (rule === 'nonzero' ? wind !== 0 : wind & 1) area += (xs[i + 1][1] - xs[i][1]) / 2 * (y1 - y0);
        }
    }
    return area;
}

