function strictlyConvex(c) {
    let sign = 0;
    for (let i = 0; i < c.length; i += 2) {
        const j = (i + 2) % c.length, k = (i + 4) % c.length;
        const turn = Math.sign((c[j] - c[i]) * (c[k + 1] - c[j + 1]) - (c[j + 1] - c[i + 1]) * (c[k] - c[j]));
        if (!turn || (sign && sign !== turn)) return false;
        sign = turn;
    }
    return true;
}

export function polygonArea({vertices: c, holes}) {
    let area = 0;
    for (let h = 0, first = 0; h <= holes.length; h++) {
        const end = holes[h] ?? c.length / 2;
        let sum = 0;
        for (let i = first, j = end - 1; i < end; j = i++) {
            sum += c[2 * j] * c[2 * i + 1] - c[2 * i] * c[2 * j + 1];
        }
        area += (h ? -1 : 1) * Math.abs(sum) / 2;
        first = end;
    }
    return area;
}

// Group tiles in fixture order. The comparison libraries require distinct input points
export function groupTiles(tiles) {
    const groups = {convex: [], other: [], holes: [], large: []};
    for (const d of tiles) {
        const n = d.vertices.length / 2;
        if (n < 5 || n > 512) continue;
        const seen = new Set();
        for (let i = 0; i < d.vertices.length; i += 2) seen.add(d.vertices[i] + ',' + d.vertices[i + 1]);
        if (seen.size !== n) continue;
        const key = n > 80 ? 'large' : d.holes.length ? 'holes' : strictlyConvex(d.vertices) ? 'convex' : 'other';
        groups[key].push(d);
    }
    return groups;
}

export function sample(group) {
    const count = Math.min(1000, group.length);
    return Array.from({length: count}, (_, i) => group[Math.floor(i * group.length / count)]);
}
