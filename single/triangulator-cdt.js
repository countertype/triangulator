// triangulator 0.0.7 · Constrained Delaunay triangulation
// https://github.com/countertype/triangulator
// Generated from js/src by js/scripts/build-single.mjs
//
//     import cdt from './triangulator-cdt.js';
//     const mesh = cdt([0, 0, 4, 4, 0, 4, 4, 0]);
//
// The two diagonals meet at (2, 2). Both triangles refer to vertex 4
// in mesh.vertices, just beyond the four input vertices

// The planar sweep visits vertices in (y, x) order. Each filled interval
// on the scanline has a chain of unfinished edges above it. A new vertex
// can cut several triangles from one end of the chain. Collinear vertices
// stay on the chain so neighboring triangles share complete edges
//
// For small inputs each chain fits in a fixed row of byte-sized indices.
// If the active edges change order or the fill needs the full winding
// number, the crossing sweep takes over
const {fixed, SIZE, fixedOrder} = (() => {
    const SIZE = 128;
    const STRIDE = 4 * SIZE + 4;
    const X = new Float64Array(SIZE + 4);
    const Y = new Float64Array(SIZE + 4);
    const SORTY = new Float64Array(SIZE); // Y[ORDER[i]] without a second dependent load
    const ORDER = new Int32Array(SIZE); // vertices in sweep order
    const SAME = new Uint8Array(SIZE); // SAME[k] = 1 if ORDER[k + 1] has the same coordinates as ORDER[k]
    const RANK = new Int32Array(SIZE); // inverse of ORDER
    const EVENTS = new Int32Array(SIZE);
    const UP = new Int32Array(SIZE + 2); // first endpoint in sweep order
    const LO = new Int32Array(SIZE + 2); // second endpoint
    const LEFT = new Int32Array(SIZE + 2);
    const RIGHT = new Int32Array(SIZE + 2);
    const REGION = new Int32Array(SIZE + 2); // region the edge bounds
    const RSIDE = new Uint8Array(SIZE + 2); // 1 if the edge is the right boundary of REGION, 0 if the left
    const rLo = new Int32Array(SIZE + 2);
    const rHi = new Int32Array(SIZE + 2);
    const rLast = new Int32Array(SIZE + 2);
    const chains = new Uint8Array(STRIDE * SIZE);

    let numRegions = 0;
    let links = null;
    const zeros = [];
    for (let i = 0; i < 6 * SIZE; i++) zeros.push(0);
    let out = zeros; // triangles of the current call
    let filled = 0; // entries of `out` written so far
    let foundLeft = 0, foundRight = 0; // from `locate`
    const ends = [];
    const starts = [];

    function initFences() {
        X[SIZE] = X[SIZE + 1] = -Number.MAX_VALUE;
        X[SIZE + 2] = X[SIZE + 3] = Number.MAX_VALUE;
        Y[SIZE + 1] = Y[SIZE + 3] = 1;
        UP[SIZE] = SIZE; LO[SIZE] = SIZE + 1;
        UP[SIZE + 1] = SIZE + 2; LO[SIZE + 1] = SIZE + 3;
        LEFT[SIZE] = SIZE; RIGHT[SIZE + 1] = SIZE + 1;
        RSIDE[SIZE] = 1;
    }

    initFences();

    function side(e, v) {
        const a = UP[e], b = LO[e];
        return (X[b] - X[a]) * (Y[v] - Y[a]) - (Y[b] - Y[a]) * (X[v] - X[a]);
    }

    function locate(v, leftFence) {
        let l = leftFence, e = RIGHT[l], s = side(e, v);
        while (s < 0) { l = e; e = RIGHT[e]; s = side(e, v); }
        if (!(s > 0)) return false;
        foundLeft = l; foundRight = e;
        return true;
    }

    function newRegion(v) {
        const r = numRegions++, base = r * STRIDE;
        const start = base + SIZE;
        chains[start] = v;
        rLo[r] = rLast[r] = start; rHi[r] = start + 1;
        return r;
    }

    function push(r, right, v, incoming) {
        const d = right ? 1 : -1, vx = X[v], vy = Y[v], lo = rLo[r], hi = rHi[r];
        let e = right ? hi : lo - 1;
        for (let count = hi - lo; count >= 2; count--) {
            const b = chains[e - d], a = chains[e - 2 * d];
            const t = d * ((X[b] - X[a]) * (vy - Y[b]) - (Y[b] - Y[a]) * (vx - X[b]));
            if (!(t > 0)) break;
            out[filled++] = right ? a : v;
            out[filled++] = b;
            out[filled++] = right ? v : a;
            e -= d;
        }
        if (links) links.cut(right ? hi : lo - 1, e, d, filled, incoming);
        chains[e] = v;
        rLast[r] = e;
        if (right) rHi[r] = e + 1; else rLo[r] = e;
    }

    function open(el, er, v) {
        const r = newRegion(v);
        REGION[el] = r; RSIDE[el] = 0;
        REGION[er] = r; RSIDE[er] = 1;
    }

    function split(a, vLeft, vRight) {
        const hi = rHi[a], last = rLast[a], moved = hi - last;
        const b = numRegions++, base = b * STRIDE;
        const start = base + SIZE;
        for (let i = 0; i < moved; i++) chains[start + 1 + i] = chains[last + i];
        rLo[b] = start + 1; rHi[b] = start + 1 + moved;
        const diagonal = links ? links.split(last, start + 1, moved - 1) : -1;
        push(b, false, vRight, diagonal);
        rHi[a] = last + 1;
        push(a, true, vLeft, diagonal);
        return b;
    }

    function close(a, v) {
        push(a, true, v);
        return rHi[a] - rLo[a] === 2;
    }

    function merge(a, b, va, vb) {
        push(a, true, va);
        push(b, false, vb);
        const from = rLo[b] + 1, moved = rHi[b] - from;
        const hi = rHi[a];
        for (let i = 0; i < moved; i++) chains[hi + i] = chains[from + i];
        if (links) links.copy(from - 1, hi - 1, moved);
        rHi[a] = hi + moved; rLast[a] = hi - 1;
    }

    function endsHere(e, from, to, leftFence) {
        if (e >= leftFence) return false;
        const k = RANK[LO[e]];
        return k >= from && k < to;
    }

    function sameDirection(a, b) {
        return (UP[a] === a) === (UP[b] === b);
    }

    function point(from, to, leftFence, nonzero) {
        const v0 = EVENTS[from] & 255;
        ends.length = 0;
        starts.length = 0;
        for (let k = from; k < to; k++) {
            const event = EVENTS[k], v = event & 255;
            for (let i = 0; i < 2; i++) {
                const e = i ? v : (event >>> 8) & 255, other = UP[e] === v ? LO[e] : UP[e];
                if (RANK[other] >= from && RANK[other] < to) return false;
                if (LO[e] === v) ends.push(e); else starts.push(e);
            }
        }
        let l, r;
        const m = ends.length, t = starts.length;
        if (m > 0) {
            let first = ends[0];
            while (endsHere(LEFT[first], from, to, leftFence)) first = LEFT[first];
            l = LEFT[first];
            ends.length = 0;
            let e = first;
            while (endsHere(e, from, to, leftFence)) { ends.push(e); e = RIGHT[e]; }
            r = e;
            if (ends.length !== m || !(side(l, v0) < 0 && side(r, v0) > 0)) return false;
            for (let i = 0; i + 1 < m; i++) if (!(side(ends[i], UP[ends[i + 1]]) < 0)) return false;
        } else {
            if (!locate(v0, leftFence)) return false;
            l = foundLeft; r = foundRight;
        }
        for (let i = 1; i < t; i++) {
            const s = starts[i], q = LO[s];
            let j = i;
            while (j > 0) {
                const c = side(starts[j - 1], q);
                if (c < 0) break;
                if (!(c > 0)) return false;
                starts[j] = starts[j - 1];
                j--;
            }
            starts[j] = s;
        }
        const insideLeft = RSIDE[l] === 0;
        if (m > 0) {
            for (let i = 0; i < m; i++) if ((RSIDE[ends[i]] === 1) !== (insideLeft !== ((i & 1) === 1))) return false;
            for (let i = 0; i + 1 < m; i++) if (RSIDE[ends[i]] === 0 && !close(REGION[ends[i]], links ? v0 : LO[ends[i]])) return false;
            const a = REGION[ends[0]], b = REGION[ends[m - 1]], insideRight = RSIDE[ends[m - 1]] === 0;
            if (t === 0) {
                if (insideLeft) {
                    merge(a, b, links ? v0 : LO[ends[0]], links ? v0 : LO[ends[m - 1]]);
                    REGION[r] = a;
                }
            } else {
                if (insideLeft) {
                    push(a, true, links ? v0 : UP[starts[0]]);
                    REGION[starts[0]] = a; RSIDE[starts[0]] = 1;
                }
                if (insideRight) {
                    push(b, false, links ? v0 : UP[starts[t - 1]]);
                    REGION[starts[t - 1]] = b; RSIDE[starts[t - 1]] = 0;
                }
            }
        } else if (insideLeft) {
            const a = REGION[l], b = split(a, links ? v0 : UP[starts[0]], links ? v0 : UP[starts[t - 1]]);
            REGION[starts[0]] = a; RSIDE[starts[0]] = 1;
            REGION[starts[t - 1]] = b; RSIDE[starts[t - 1]] = 0;
            REGION[r] = b;
        }
        let before = l, inside = insideLeft;
        for (let j = 0; j < t; j++) {
            const s = starts[j];
            if (j + 1 < t) {
                if (!inside) open(s, starts[j + 1], links ? v0 : UP[s]);
                else if (nonzero && sameDirection(before, s)) return false;
            }
            LEFT[s] = before;
            RIGHT[before] = s;
            before = s;
            inside = !inside;
        }
        RIGHT[before] = r;
        LEFT[r] = before;
        return true;
    }

    const fixedOrder = () => ORDER;

    function planarFixed(data, holeIndices, dim, nonzero, adjacency = null) {
        links = adjacency;
        const n = data.length / dim, numHoles = holeIndices ? holeIndices.length : 0;
        if (!(n >= 3 && n <= SIZE) || n !== (n | 0)) return null;

        let shared = false;
        for (let v = 0, j = 0; v < n; v++, j += dim) {
            const x = data[j], y = data[j + 1];
            if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
            X[v] = x; Y[v] = y;
            let i = v - 1;
            while (i >= 0) {
                const uy = SORTY[i];
                if (uy < y) break;
                if (uy === y) {
                    const ux = X[ORDER[i]];
                    if (ux < x) break;
                    if (ux === x) { shared = true; break; }
                }
                SORTY[i + 1] = uy; ORDER[i + 1] = ORDER[i];
                i--;
            }
            SORTY[i + 1] = y; ORDER[i + 1] = v;
        }
        for (let k = 0; k < n; k++) RANK[ORDER[k]] = k;
        if (shared) {
            for (let k = 0; k < n; k++) {
                const v = ORDER[k], u = ORDER[k + 1];
                SAME[k] = k + 1 < n && X[u] === X[v] && Y[u] === Y[v] ? 1 : 0;
            }
        }

        for (let h = 0, first = 0; h <= numHoles; h++) {
            const end = h < numHoles ? holeIndices[h] : n; // the contour is vertices first..end-1
            if (!(end <= n && end >= first + 3)) return null;
            let p = end - 1, rank = RANK[first], prevEnds = +(RANK[p] < rank);
            for (let e = first; e < end; e++) {
                const f = e + 1 < end ? e + 1 : first;
                const next = RANK[f], mask = (next - rank) >> 31;
                UP[e] = (f & mask) | (e & ~mask);
                LO[e] = (e & mask) | (f & ~mask);
                EVENTS[rank] = e | (p << 8) | (prevEnds << 16) | ((mask & 1) << 17);
                rank = next; prevEnds = mask + 1;
                p = e;
            }
            first = end;
        }
        const left = SIZE, right = SIZE + 1;
        LEFT[right] = left; RIGHT[left] = right;

        if (links) links.begin(n, chains.length);
        numRegions = 0;
        const most = 3 * (n + 2 * numHoles - 2);
        out = zeros.slice(0, most);
        filled = 0;

        for (let k = 0; k < n;) {
            if (shared && SAME[k] === 1) {
                let end = k + 1;
                while (SAME[end] === 1) end++;
                end++;
                if (!point(k, end, left, nonzero)) return null;
                k = end;
                continue;
            }
            const event = EVENTS[k++], v = event & 255, p = (event >>> 8) & 255;
            const kind = event >>> 16;
            if (kind === 0) {
                if (!locate(v, left)) return null;
                const l = foundLeft, e = foundRight, q = LO[v];
                const turn = (X[p] - X[v]) * (Y[q] - Y[v]) - (Y[p] - Y[v]) * (X[q] - X[v]);
                if (!turn) return null;
                const el = turn < 0 ? p : v, er = turn < 0 ? v : p;
                const inside = RSIDE[l] === 0;
                if (nonzero && inside && sameDirection(l, el)) return null;
                LEFT[el] = l; RIGHT[el] = er;
                LEFT[er] = el; RIGHT[er] = e;
                RIGHT[l] = el; LEFT[e] = er;
                if (!inside) open(el, er, v);
                else {
                    const a = REGION[l], b = split(a, v, v);
                    REGION[el] = a; RSIDE[el] = 1;
                    REGION[er] = b; RSIDE[er] = 0;
                    REGION[e] = b;
                }
            } else if (kind === 3) {
                const pLeft = RIGHT[p] === v;
                if (!pLeft && RIGHT[v] !== p) return null;
                const el = pLeft ? p : v, er = pLeft ? v : p, l = LEFT[el], r = RIGHT[er], c = UP[p], d = UP[v];
                const along = (X[v] - X[c]) * (Y[v] - Y[d]) - (Y[v] - Y[c]) * (X[v] - X[d]);
                if (!(side(l, v) < 0 && side(r, v) > 0 && along)) return null;
                const a = REGION[el];
                if (RSIDE[el] === 0) {
                    if (!close(a, v)) return null;
                } else {
                    merge(a, REGION[er], v, v);
                    REGION[r] = a;
                }
                RIGHT[l] = r; LEFT[r] = l;
            } else {
                const up = kind === 1 ? p : v, down = kind === 1 ? v : p, l = LEFT[up], r = RIGHT[up], region = REGION[up], rside = RSIDE[up];
                LEFT[down] = l; RIGHT[down] = r; REGION[down] = region; RSIDE[down] = rside;
                RIGHT[l] = down; LEFT[r] = down;
                push(region, rside === 1, v);
                if (!(side(l, v) < 0 && side(r, v) > 0)) return null;
            }
        }
        if (RIGHT[left] !== right) return null; // edges left active
        if (filled !== out.length) out.length = filled;
        return out;
    }

    return {fixed: planarFixed, SIZE, fixedOrder};
})();

// Larger inputs use the same sweep with growable chains. A nearby edge
// in each vertical strip gives the search a starting point. The side
// tests still determine which edges enclose a vertex
const {planar, planarOrder} = (() => {
    let size = 128; // vertex capacity of the arrays below
    let X = new Float64Array(size + 4);
    let Y = new Float64Array(size + 4);
    let ORDER = new Int32Array(size); // vertices in sweep order, sign bit set if the next vertex coincides
    let RANK = new Int32Array(size); // inverse of ORDER
    let EVENT = new Int32Array(size); // previous contour vertex and two flags for edges ending here
    let UP = new Int32Array(size + 2); // first endpoint in sweep order
    let LO = new Int32Array(size + 2); // second endpoint
    let LEFT = new Int32Array(size + 2);
    let RIGHT = new Int32Array(size + 2);
    let REGION = new Int32Array(size + 2); // region the edge bounds
    let RSIDE = new Uint8Array(size + 2); // 1 if the edge is the right boundary of REGION, 0 if the left
    let ACTIVE = new Uint8Array(size + 2); // 1 while the edge is in the active list
    let rLo = new Int32Array(size + 2);
    let rHi = new Int32Array(size + 2);
    let rLast = new Int32Array(size + 2);
    let rBase = new Int32Array(size + 2);
    let rEnd = new Int32Array(size + 2);
    let KEY = new Uint32Array(size);
    let KEY2 = new Uint32Array(size);
    let IDX = new Int32Array(size);
    let IDX2 = new Int32Array(size);
    let chains = new Int32Array(4096);
    const COUNT = new Int32Array(1024); // digit histogram
    let top = 0; // arena entries handed out
    let numRegions = 0;
    let links = null;
    let hints = new Int32Array(64);
    let places = 1, hintMin = 0, hintScale = 0; // strip of x is floor((x - hintMin) * hintScale)
    const zeros = [];
    for (let i = 0; i < 6 * size; i++) zeros.push(0);
    let out = zeros; // triangles of the current call
    let filled = 0; // entries of `out` written so far
    let foundLeft = 0, foundRight = 0; // from `locate`

    function growChains() {
        const more = new Int32Array(Math.max(2 * chains.length, top + 1024));
        more.set(chains);
        chains = more;
        if (links) links.grow(more.length);
    }

    function grow(n) {
        size = Math.max(2 * size, n);
        X = new Float64Array(size + 4); Y = new Float64Array(size + 4);
        ORDER = new Int32Array(size); RANK = new Int32Array(size); EVENT = new Int32Array(size);
        UP = new Int32Array(size + 2); LO = new Int32Array(size + 2); LEFT = new Int32Array(size + 2); RIGHT = new Int32Array(size + 2);
        REGION = new Int32Array(size + 2); RSIDE = new Uint8Array(size + 2);
        ACTIVE = new Uint8Array(size + 2);
        rLo = new Int32Array(size + 2); rHi = new Int32Array(size + 2); rLast = new Int32Array(size + 2); rBase = new Int32Array(size + 2); rEnd = new Int32Array(size + 2);
        KEY = new Uint32Array(size); KEY2 = new Uint32Array(size); IDX = new Int32Array(size); IDX2 = new Int32Array(size);
        initFences();
    }

    function initFences() {
        X[size] = X[size + 1] = -Number.MAX_VALUE;
        X[size + 2] = X[size + 3] = Number.MAX_VALUE;
        Y[size + 1] = Y[size + 3] = 1;
        UP[size] = size; LO[size] = size + 1;
        UP[size + 1] = size + 2; LO[size + 1] = size + 3;
        LEFT[size] = size; RIGHT[size + 1] = size + 1;
        RSIDE[size] = 1;
        ACTIVE[size] = ACTIVE[size + 1] = 1;
    }

    initFences();

    function side(e, v) {
        const a = UP[e], b = LO[e];
        return (X[b] - X[a]) * (Y[v] - Y[a]) - (Y[b] - Y[a]) * (X[v] - X[a]);
    }

    function place(v) {
        const p = ((X[v] - hintMin) * hintScale) | 0;
        return p < places ? p : places - 1;
    }

    function locate(v, leftFence) {
        let e = hints[place(v)];
        while (ACTIVE[e] === 0) e = LEFT[e];
        let s = side(e, v), l = e;
        if (s < 0) {
            while (s < 0) { l = e; e = RIGHT[e]; s = side(e, v); }
        } else {
            for (;;) {
                if (e === leftFence) return false; // the search reached the left fence
                l = LEFT[e];
                const sl = side(l, v);
                if (sl < 0) break;
                e = l; s = sl;
            }
        }
        if (!(s > 0)) return false;
        foundLeft = l; foundRight = e;
        return true;
    }

    function room(count) {
        const base = top;
        top += count;
        if (top > chains.length) growChains();
        return base;
    }

    function growRegion(r, left, right) {
        const lo = rLo[r], len = rHi[r] - lo, before = len + left + 8, after = len + right + 8;
        const base = room(before + len + after);
        chains.copyWithin(base + before, lo, lo + len);
        if (links) links.copy(lo, base + before, len - 1);
        rLast[r] += base + before - lo;
        rLo[r] = base + before; rHi[r] = base + before + len;
        rBase[r] = base; rEnd[r] = base + before + len + after;
    }

    function newRegion(v) {
        const r = numRegions++, base = room(16);
        const start = base + 8;
        chains[start] = v;
        rLo[r] = rLast[r] = start; rHi[r] = start + 1;
        rBase[r] = base; rEnd[r] = base + 16;
        return r;
    }

    function push(r, right, v, incoming) {
        if (right ? rHi[r] === rEnd[r] : rLo[r] === rBase[r]) growRegion(r, 1, 1);
        const d = right ? 1 : -1, vx = X[v], vy = Y[v], lo = rLo[r], hi = rHi[r];
        const o = out;
        const prev = links ? -1 : filled - 2;
        let e = right ? hi : lo - 1, end = filled;
        for (let count = hi - lo; count >= 2; count--) {
            const b = chains[e - d], a = chains[e - 2 * d];

            const t = d * ((X[b] - X[a]) * (vy - Y[b]) - (Y[b] - Y[a]) * (vx - X[b]));
            if (!(t > 0)) break;
            let mid = b;
            if (prev >= 0 && o[prev - d] === a && o[prev + d] === b) {
                const p = o[prev];
                const ax = X[a] - vx, ay = Y[a] - vy, bx = X[b] - vx, by = Y[b] - vy;
                const dx = X[p] - vx, dy = Y[p] - vy;
                const u = d * (ax * dy - ay * dx), w = d * (dx * by - dy * bx);
                if (u > 0 && w > 0 && (ax * ax + ay * ay) * w + (bx * bx + by * by) * u > (dx * dx + dy * dy) * t) {
                    o[prev - d] = v;
                    mid = p;
                }
            }
            o[end++] = right ? a : v;
            o[end++] = mid;
            o[end++] = right ? v : a;
            e -= d;
        }
        filled = end;
        if (links) links.cut(right ? hi : lo - 1, e, d, filled, incoming);
        chains[e] = v;
        rLast[r] = e;
        if (right) rHi[r] = e + 1; else rLo[r] = e;
    }

    function open(el, er, v) {
        const r = newRegion(v);
        REGION[el] = r; RSIDE[el] = 0;
        REGION[er] = r; RSIDE[er] = 1;
    }

    function split(a, vLeft, vRight) {
        const hi = rHi[a], last = rLast[a], moved = hi - last;
        const b = numRegions++, base = room(moved + 17);
        const start = base + 8;
        for (let i = 0; i < moved; i++) chains[start + 1 + i] = chains[last + i];
        rLo[b] = start + 1; rHi[b] = start + 1 + moved;
        rBase[b] = base; rEnd[b] = base + moved + 17;
        const diagonal = links ? links.split(last, start + 1, moved - 1) : -1;
        push(b, false, vRight, diagonal);
        rHi[a] = last + 1;
        push(a, true, vLeft, diagonal);
        return b;
    }

    function close(a, v) {
        push(a, true, v);
        return rHi[a] - rLo[a] === 2;
    }

    function merge(a, b, va, vb) {
        push(a, true, va);
        push(b, false, vb);
        const from = rLo[b] + 1, moved = rHi[b] - from;
        if (rHi[a] + moved > rEnd[a]) growRegion(a, 0, moved);
        const hi = rHi[a];
        for (let i = 0; i < moved; i++) chains[hi + i] = chains[from + i];
        if (links) links.copy(from - 1, hi - 1, moved);
        rHi[a] = hi + moved; rLast[a] = hi - 1;
    }

    function sortRows(n, minY, maxY) {
        const rows = n >> 1, scale = (rows - 1) / (maxY - minY);
        const counts = IDX, row = IDX2;
        counts.fill(0, 0, rows);
        for (let v = 0; v < n; v++) {
            const r = (Y[v] - minY) * scale | 0;
            row[v] = r;
            counts[r]++;
        }
        for (let r = 0, sum = 0; r < rows; r++) {
            const count = counts[r];
            counts[r] = sum;
            sum += count;
        }
        for (let v = 0; v < n; v++) ORDER[counts[row[v]]++] = v;
        let budget = 4 * n;
        for (let i = 1; i < n; i++) {
            const v = ORDER[i], y = Y[v], x = X[v];
            let j = i;
            while (j > 0) {
                const u = ORDER[j - 1];
                if (Y[u] < y || (Y[u] === y && X[u] <= x)) break;
                ORDER[j--] = u;
            }
            ORDER[j] = v;
            budget -= i - j;
            if (budget < 0) {
                ORDER.subarray(0, n).sort((a, b) => Y[a] - Y[b] || X[a] - X[b] || a - b);
                return;
            }
        }
    }

    function sort(n, minX, minY, maxX, maxY, whole) {
        const wide = maxX - minX, high = maxY - minY;
        const shift = wide < 4294967296 ? 32 - Math.clz32(wide) : 33, bits = high < 4294967296 ? shift + 32 - Math.clz32(high) : 99;
        if (whole && bits <= 32) {
            const above = 2 ** shift;
            COUNT.fill(0);
            for (let v = 0; v < n; v++) {
                const key = (Y[v] - minY) * above + (X[v] - minX);
                KEY[v] = key; IDX[v] = v;
                COUNT[key & 255]++; COUNT[256 + ((key >>> 8) & 255)]++;
                COUNT[512 + ((key >>> 16) & 255)]++; COUNT[768 + (key >>> 24)]++;
            }
            let keys = KEY, idx = IDX, keys2 = KEY2, idx2 = IDX2;
            for (let at = 0, base = 0; at < bits; at += 8, base += 256) {
                for (let i = base, sum = 0; i < base + 256; i++) { const c = COUNT[i]; COUNT[i] = sum; sum += c; }
                for (let i = 0; i < n; i++) {
                    const key = keys[i], to = COUNT[base + ((key >>> at) & 255)]++;
                    keys2[to] = key; idx2[to] = idx[i];
                }
                const k = keys; keys = keys2; keys2 = k;
                const j = idx; idx = idx2; idx2 = j;
            }
            for (let k = 0; k < n; k++) {
                const v = idx[k];
                RANK[v] = k;
                ORDER[k] = k + 1 < n && keys[k] === keys[k + 1] ? v | 0x80000000 : v;
            }
        } else {
            sortRows(n, minY, maxY);
            for (let k = 0; k < n; k++) {
                const v = ORDER[k], u = ORDER[k + 1];
                RANK[v] = k;
                if (k + 1 < n && X[u] === X[v] && Y[u] === Y[v]) ORDER[k] = v | 0x80000000;
            }
        }
    }

    function endsHere(e, from, to, leftFence) {
        if (e >= leftFence) return false;
        const k = RANK[LO[e]];
        return k >= from && k < to;
    }

    function sameDirection(a, b) {
        return (UP[a] === a) === (UP[b] === b);
    }

    function point(from, to, leftFence, nonzero) {
        const v0 = ORDER[from] & 0x7fffffff;
        const ends = IDX, starts = IDX2; // reuse the sort buffers
        let m = 0, t = 0, first = -1;
        for (let k = from; k < to; k++) {
            const v = ORDER[k] & 0x7fffffff;
            for (let i = 0; i < 2; i++) {
                const e = i ? v : EVENT[k] >>> 2, other = UP[e] === v ? LO[e] : UP[e];
                if (RANK[other] >= from && RANK[other] < to) return false;
                if (LO[e] === v) { m++; first = e; } else starts[t++] = e;
            }
        }
        let l, r;

        if (m > 0) {
            while (endsHere(LEFT[first], from, to, leftFence)) first = LEFT[first];
            l = LEFT[first];
            let count = 0;
            let e = first;
            while (endsHere(e, from, to, leftFence)) { ends[count++] = e; e = RIGHT[e]; }
            r = e;
            if (count !== m || !(side(l, v0) < 0 && side(r, v0) > 0)) return false;
            for (let i = 0; i + 1 < m; i++) if (!(side(ends[i], UP[ends[i + 1]]) < 0)) return false;
            for (let i = 0; i < m; i++) { ACTIVE[ends[i]] = 0; LEFT[ends[i]] = l; }
        } else {
            if (!locate(v0, leftFence)) return false;
            l = foundLeft; r = foundRight;
        }
        for (let i = 1; i < t; i++) {
            const s = starts[i], q = LO[s];
            let j = i;
            while (j > 0) {
                const c = side(starts[j - 1], q);
                if (c < 0) break;
                if (!(c > 0)) return false;
                starts[j] = starts[j - 1];
                j--;
            }
            starts[j] = s;
        }
        const insideLeft = RSIDE[l] === 0;
        if (m > 0) {
            for (let i = 0; i < m; i++) if ((RSIDE[ends[i]] === 1) !== (insideLeft !== ((i & 1) === 1))) return false;
            for (let i = 0; i + 1 < m; i++) if (RSIDE[ends[i]] === 0 && !close(REGION[ends[i]], links ? v0 : LO[ends[i]])) return false;
            const a = REGION[ends[0]], b = REGION[ends[m - 1]], insideRight = RSIDE[ends[m - 1]] === 0;
            if (t === 0) {
                if (insideLeft) {
                    merge(a, b, links ? v0 : LO[ends[0]], links ? v0 : LO[ends[m - 1]]);
                    REGION[r] = a;
                }
            } else {
                if (insideLeft) {
                    push(a, true, links ? v0 : UP[starts[0]]);
                    REGION[starts[0]] = a; RSIDE[starts[0]] = 1;
                }
                if (insideRight) {
                    push(b, false, links ? v0 : UP[starts[t - 1]]);
                    REGION[starts[t - 1]] = b; RSIDE[starts[t - 1]] = 0;
                }
            }
        } else if (insideLeft) {
            const a = REGION[l], b = split(a, links ? v0 : UP[starts[0]], links ? v0 : UP[starts[t - 1]]);
            REGION[starts[0]] = a; RSIDE[starts[0]] = 1;
            REGION[starts[t - 1]] = b; RSIDE[starts[t - 1]] = 0;
            REGION[r] = b;
        }
        let before = l, inside = insideLeft;
        for (let j = 0; j < t; j++) {
            const s = starts[j];
            if (j + 1 < t) {
                if (!inside) open(s, starts[j + 1], links ? v0 : UP[s]);
                else if (nonzero && sameDirection(before, s)) return false;
            }
            LEFT[s] = before; ACTIVE[s] = 1;
            RIGHT[before] = s;
            before = s;
            inside = !inside;
        }
        RIGHT[before] = r;
        LEFT[r] = before;
        hints[place(v0)] = before;
        return true;
    }

    const planarOrder = () => ORDER;

    function planar(data, holeIndices, dim, nonzero, adjacency = null) {
        links = adjacency;
        const n = data.length / dim, numHoles = holeIndices ? holeIndices.length : 0;
        if (!(n >= 3) || n !== (n | 0)) return null;
        if (n > 0x40000000) return null; // EVENT reserves two bits for the incident edges
        if (n > size) grow(n);

        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        let whole = true;
        for (let v = 0, j = 0; v < n; v++, j += dim) {
            const x = data[j], y = data[j + 1];
            if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
            X[v] = x; Y[v] = y;
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
            if (!Number.isInteger(x) || !Number.isInteger(y)) whole = false;
        }
        sort(n, minX, minY, maxX, maxY, whole);
        for (let h = 0, first = 0; h <= numHoles; h++) {
            const end = h < numHoles ? holeIndices[h] : n; // the contour is vertices first..end-1
            if (!(end <= n && end >= first + 3)) return null;
            let p = end - 1, rank = RANK[first], prevEnds = RANK[p] < rank ? 1 : 0;
            for (let e = first; e < end; e++) {
                const f = e + 1 < end ? e + 1 : first;
                const next = RANK[f], mask = (next - rank) >> 31;
                UP[e] = (f & mask) | (e & ~mask);
                LO[e] = (e & mask) | (f & ~mask);
                EVENT[rank] = (p << 2) | prevEnds | (mask & 2);
                p = e; prevEnds = mask + 1; rank = next;
            }
            first = end;
        }
        const left = size, right = size + 1;
        LEFT[right] = left; RIGHT[left] = right;
        places = Math.max(1, Math.sqrt(n) / 2 | 0);
        if (places > hints.length) hints = new Int32Array(2 * places);
        for (let i = 0; i < places; i++) hints[i] = left;
        hintMin = minX; hintScale = places / (maxX - minX + 1);

        if (links) links.begin(n, chains.length);
        numRegions = 0;
        top = 0;
        const most = 3 * (n + 2 * numHoles - 2);
        while (zeros.length < most) zeros.push(0);
        out = zeros.slice(0, most);
        filled = 0;

        for (let k = 0; k < n;) {
            if (ORDER[k] < 0) {
                let end = k + 1;
                while (ORDER[end] < 0) end++;
                end++;
                if (!point(k, end, left, nonzero)) return null;
                k = end;
                continue;
            }
            const v = ORDER[k], event = EVENT[k++], p = event >>> 2, prevEnds = event & 1;
            if ((event & 3) === 0) {
                if (!locate(v, left)) return null;
                const l = foundLeft, e = foundRight, q = LO[v];
                const turn = (X[p] - X[v]) * (Y[q] - Y[v]) - (Y[p] - Y[v]) * (X[q] - X[v]);
                if (!turn) return null;
                const el = turn < 0 ? p : v, er = turn < 0 ? v : p;
                const inside = RSIDE[l] === 0;
                if (nonzero && inside && sameDirection(l, el)) return null;
                LEFT[el] = l; RIGHT[el] = er;
                LEFT[er] = el; RIGHT[er] = e;
                RIGHT[l] = el; LEFT[e] = er;
                ACTIVE[el] = ACTIVE[er] = 1;
                hints[place(v)] = el;
                if (!inside) open(el, er, v);
                else {
                    const a = REGION[l], b = split(a, v, v);
                    REGION[el] = a; RSIDE[el] = 1;
                    REGION[er] = b; RSIDE[er] = 0;
                    REGION[e] = b;
                }
            } else if ((event & 3) === 3) {
                const pLeft = RIGHT[p] === v;
                if (!pLeft && RIGHT[v] !== p) return null;
                const el = pLeft ? p : v, er = pLeft ? v : p, l = LEFT[el], r = RIGHT[er], c = UP[p], d = UP[v];
                const along = (X[v] - X[c]) * (Y[v] - Y[d]) - (Y[v] - Y[c]) * (X[v] - X[d]);
                if (!(side(l, v) < 0 && side(r, v) > 0 && along)) return null;
                const a = REGION[el];
                if (RSIDE[el] === 0) {
                    if (!close(a, v)) return null;
                } else {
                    merge(a, REGION[er], v, v);
                    REGION[r] = a;
                }
                RIGHT[l] = r; LEFT[r] = l;
                ACTIVE[el] = ACTIVE[er] = 0;
                LEFT[el] = LEFT[er] = l; // forward both to their left neighbour
                hints[place(v)] = l;
            } else {
                const up = prevEnds ? p : v, down = prevEnds ? v : p, l = LEFT[up], r = RIGHT[up], region = REGION[up], rside = RSIDE[up];
                LEFT[down] = l; RIGHT[down] = r; REGION[down] = region; RSIDE[down] = rside;
                RIGHT[l] = down; LEFT[r] = down;
                ACTIVE[down] = 1; ACTIVE[up] = 0; LEFT[up] = down;
                hints[place(v)] = down;
                push(region, rside === 1, v);
                if (!(side(l, v) < 0 && side(r, v) > 0)) return null;
            }
        }
        if (RIGHT[left] !== right) return null; // edges left active
        if (filled !== out.length) out.length = filled;
        return out;
    }

    return {planar, planarOrder};
})();

// When two edges become neighbors, the sweep checks for a crossing.
// The next event is the earliest queued crossing or input vertex.
// Edges meeting at one point share a vertex. A change in fill across
// an edge makes it part of the boundary
//
// An intersection can round slightly off its line. Each edge piece keeps
// the original endpoints for later orientation tests
const {crossing} = (() => {
    let cap = 0; // input vertex and edge capacity
    let X;
    let Y;
    let VE0; // the two edges incident to each input vertex
    let VE1;
    let UP; // per edge: first endpoint in sweep order
    let LO; // per edge: second endpoint
    let TOP; // original upper vertex, used with LO for line tests
    let SPLIT; // last split of each edge in this sweep
    let ORDER; // input vertices in sweep order
    let ORDER2; // sort buffer, then the inverse of ORDER
    let POS; // per edge: its index in `act` when it was last placed
    let K0; // radix sort keys, and a second buffer to sort into
    let K1;
    const counts = new Int32Array(256); // radix sort digit histogram
    let act; // active edge list, left to right
    let WIND; // per edge: +1 if it runs downwards along its contour, -1 if upwards
    let windOf; // per active edge: winding number of the interval to its right
    let regionOf; // per active edge: region of that interval, or -1 if outside
    let regLeft;
    let regRight;
    let regLast;
    let cv;
    let cp;
    let cn;
    let numVertices = 0; // input vertices followed by intersections in output order
    let splits = 0; // serial number shared by all edge splits in this sweep
    let na = 0; // number of active edges
    let numRegions = 0;
    let numNodes = 0; // chain nodes allocated
    let nonzero = false; // fill rule of the current call
    let out = []; // triangles of the current call
    let filled = 0; // entries of `out` written so far
    const zeros = [];
    let added = []; // x, y of each vertex added at a crossing, in output order
    const leaving = []; // edges leaving the current event, left to right
    const leavingWind = []; // winding number of the interval to the right of each
    const here = []; // input vertices at the current event

    let heapSize = 0;
    const heapX = [];
    const heapY = [];
    const heapA = [];
    const heapB = [];
    const heapStamp = [];

    const why = {reason: '', leftover: 0, widened: 0};

    function alloc(size) {
        cap = size;
        X = new Float64Array(size); Y = new Float64Array(size);
        VE0 = new Int32Array(size); VE1 = new Int32Array(size);
        UP = new Int32Array(size); LO = new Int32Array(size); TOP = new Int32Array(size);
        SPLIT = new Float64Array(size);
        ORDER = new Int32Array(size); ORDER2 = new Int32Array(size); POS = new Int32Array(size);
        K0 = new Uint32Array(size); K1 = new Uint32Array(size);
        WIND = new Int8Array(size);
        act = new Int32Array(size + 4); windOf = new Int32Array(size); regionOf = new Int32Array(size);
        regLeft = new Int32Array(size); regRight = new Int32Array(size); regLast = new Int32Array(size);
        cv = new Int32Array(2 * size); cp = new Int32Array(2 * size); cn = new Int32Array(2 * size);
    }

    function growInts(old) {
        const more = new Int32Array(2 * old.length);
        more.set(old);
        return more;
    }

    function growPoints() {
        const x = new Float64Array(2 * X.length), y = new Float64Array(2 * Y.length);
        x.set(X); y.set(Y);
        X = x; Y = y;
    }

    function above(ax, ay, bx, by) {
        return ay < by || (ay === by && ax < bx);
    }

    function side(e, px, py) {
        const a = TOP[e], b = LO[e];
        return (X[b] - X[a]) * (py - Y[a]) - (Y[b] - Y[a]) * (px - X[a]);
    }

    function concurrent(e, f, g) {
        const e1 = TOP[e], e2 = LO[e], f1 = TOP[f], f2 = LO[f], g1 = TOP[g], g2 = LO[g];
        const a1 = Y[e2] - Y[e1], b1 = X[e1] - X[e2], c1 = a1 * X[e1] + b1 * Y[e1];
        const a2 = Y[f2] - Y[f1], b2 = X[f1] - X[f2], c2 = a2 * X[f1] + b2 * Y[f1];
        const a3 = Y[g2] - Y[g1], b3 = X[g1] - X[g2], c3 = a3 * X[g1] + b3 * Y[g1];
        return a1 * (b2 * c3 - b3 * c2) - b1 * (a2 * c3 - a3 * c2) + c1 * (a2 * b3 - a3 * b2) === 0;
    }

    function sameLine(e, f) {
        const a = TOP[f], b = LO[f];
        return side(e, X[a], Y[a]) === 0 && side(e, X[b], Y[b]) === 0;
    }

    const SIDE_MARGIN = Math.sqrt(Number.EPSILON);
    function clearSide(e, x, y, sign) {
        const a = TOP[e], b = LO[e];
        const u = (X[b] - X[a]) * (y - Y[a]), v = (Y[b] - Y[a]) * (x - X[a]);
        return sign * (u - v) > (Math.abs(u) + Math.abs(v)) * SIDE_MARGIN;
    }

    function findPos(px, py) {
        let lo = 0, hi = na;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (side(act[mid], px, py) < 0) lo = mid + 1; else hi = mid;
        }
        return lo;
    }

    function newRegion() {
        if (numRegions === regLeft.length) {
            regLeft = growInts(regLeft); regRight = growInts(regRight); regLast = growInts(regLast);
        }
        return numRegions++;
    }

    function node(v, prev, next) {
        if (numNodes === cv.length) {
            cv = growInts(cv); cp = growInts(cp); cn = growInts(cn);
        }
        const k = numNodes++;
        cv[k] = v; cp[k] = prev; cn[k] = next;
        return k;
    }

    function bends(a, b, c) {
        const dx = X[b] - X[a], dy = Y[b] - Y[a];
        const turn = dx * (Y[c] - Y[b]) - dy * (X[c] - X[b]);
        if (turn === 0 && Math.abs(X[a] - X[c]) + Math.abs(Y[a] - Y[c]) < Number.EPSILON * (Math.abs(dx) + Math.abs(dy))) {
            return dx * (Y[c] - Y[a]) - dy * (X[c] - X[a]);
        }
        return turn;
    }

    function triangle(a, b, c) {
        out[filled] = a; out[filled + 1] = b; out[filled + 2] = c;
        filled += 3;
    }

    function cutLeftwards(k) {
        const v = cv[k];
        for (;;) {
            const b = cp[k];
            if (b < 0) return;
            const a = cp[b];
            if (a < 0) return;
            const t = bends(cv[a], cv[b], v);
            if (!(t > 0)) return;
            triangle(cv[a], cv[b], v);
            cn[a] = k; cp[k] = a;
        }
    }

    function cutRightwards(k) {
        const v = cv[k];
        for (;;) {
            const b = cn[k];
            if (b < 0) return;
            const c = cn[b];
            if (c < 0) return;
            const t = bends(v, cv[b], cv[c]);
            if (!(t > 0)) return;
            triangle(v, cv[b], cv[c]);
            cn[k] = c; cp[c] = k;
        }
    }

    function appendRight(r, v) {
        const k = node(v, regRight[r], -1);
        cn[regRight[r]] = k;
        regRight[r] = regLast[r] = k;
        cutLeftwards(k);
    }

    function prependLeft(r, v) {
        const k = node(v, -1, regLeft[r]);
        cp[regLeft[r]] = k;
        regLeft[r] = regLast[r] = k;
        cutRightwards(k);
    }

    function pushCrossing(x, y, a, b) {
        let i = heapSize++;
        while (i > 0) {
            const parent = (i - 1) >> 1;
            if (!above(x, y, heapX[parent], heapY[parent])) break;
            heapX[i] = heapX[parent]; heapY[i] = heapY[parent]; heapA[i] = heapA[parent]; heapB[i] = heapB[parent]; heapStamp[i] = heapStamp[parent];
            i = parent;
        }
        heapX[i] = x; heapY[i] = y; heapA[i] = a; heapB[i] = b; heapStamp[i] = splits;
    }

    function popCrossing() {
        const last = --heapSize;
        const x = heapX[last], y = heapY[last], a = heapA[last], b = heapB[last];
        let i = 0;
        for (;;) {
            let child = 2 * i + 1;
            if (child >= last) break;
            if (child + 1 < last && above(heapX[child + 1], heapY[child + 1], heapX[child], heapY[child])) child++;
            if (!above(heapX[child], heapY[child], x, y)) break;
            heapX[i] = heapX[child]; heapY[i] = heapY[child]; heapA[i] = heapA[child]; heapB[i] = heapB[child]; heapStamp[i] = heapStamp[child];
            i = child;
        }
        if (last > 0) { heapX[i] = x; heapY[i] = y; heapA[i] = a; heapB[i] = b; heapStamp[i] = heapStamp[last]; }
    }

    function checkCrossing(i, px, py, leaving) {
        if (i < 0 || i + 1 >= na) return;
        const e = act[i], f = act[i + 1];
        const a = LO[e], b = LO[f];
        const ax = X[a], ay = Y[a], bx = X[b], by = Y[b];
        if (ax === bx && ay === by) return;
        const eFirst = ay < by || (ay === by && ax < bx);
        const g = eFirst ? f : e, t = TOP[g], u = LO[g], tx = X[t], ty = Y[t];
        const s = eFirst ? (Y[u] - ty) * (ax - tx) - (X[u] - tx) * (ay - ty) : (X[u] - tx) * (by - ty) - (Y[u] - ty) * (bx - tx);
        if (s >= 0) noteCrossing(e, f, a, b, eFirst, s, px, py, leaving);
    }

    function noteCrossing(e, f, a, b, eFirst, s, px, py, leaving) {
        if (s === 0) {
            if (leaving && X[TOP[e]] === X[TOP[f]] && Y[TOP[e]] === Y[TOP[f]] && leavesLeft(e, f)) return;
            if (eFirst) pushCrossing(X[a], Y[a], e, f); else pushCrossing(X[b], Y[b], e, f);
            return;
        }

        const a1 = TOP[e], a2 = LO[e], b1 = TOP[f], b2 = LO[f];
        const ax = X[a1], ay = Y[a1], bx = X[a2], by = Y[a2], cx = X[b1], cy = Y[b1], dx = X[b2], dy = Y[b2];
        const o3 = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx);
        const o4 = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx);
        const t = o3 / (o3 - o4);
        let x = ax + t * (bx - ax), y = ay + t * (by - ay);

        const first = eFirst ? a : b, c = UP[e], d = UP[f];
        if (!above(px, py, x, y) || (X[c] === X[d] && Y[c] === Y[d])) {
            if (leaving) return;
            x = px; y = py;
        } else if (above(X[first], Y[first], x, y)) { x = X[first]; y = Y[first]; }
        pushCrossing(x, y, e, f);
    }

    function leavesLeft(a, b) {
        const a1 = TOP[a], a2 = LO[a], b1 = TOP[b], b2 = LO[b];
        const dx = X[a2] - X[a1], dy = Y[a2] - Y[a1];
        const turn = dx * (Y[b2] - Y[b1]) - dy * (X[b2] - X[b1]);
        if (turn === 0 && X[a1] === X[b1] && Y[a1] === Y[b1]) {
            return dx * (Y[b2] - Y[a2]) < dy * (X[b2] - X[a2]);
        }
        return turn < 0;
    }

    function moveEdges(to, from, end) {
        const by = to - from;
        if (by < 0) for (let i = from; i < end; i++) { const e = act[i]; act[i + by] = e; POS[e] = i + by; }
        else for (let i = end - 1; i >= from; i--) { const e = act[i]; act[i + by] = e; POS[e] = i + by; }
    }

    function sortOrder(m) {
        const RUN = 16;
        for (let s = 0; s < m; s += RUN) {
            const e = s + RUN < m ? s + RUN : m;
            for (let i = s + 1; i < e; i++) {
                const v = ORDER[i], x = X[v], y = Y[v];
                let j = i - 1;
                while (j >= s) {
                    const u = ORDER[j];
                    if (!(Y[u] > y || (Y[u] === y && X[u] > x))) break;
                    ORDER[j + 1] = u;
                    j--;
                }
                ORDER[j + 1] = v;
            }
        }
        let a = ORDER, b = ORDER2;
        for (let w = RUN; w < m; w *= 2) {
            for (let s = 0; s < m; s += 2 * w) {
                const mid = s + w < m ? s + w : m, e = s + 2 * w < m ? s + 2 * w : m;
                let i = s, j = mid, o = s;
                while (i < mid && j < e) {
                    const u = a[i], v = a[j];
                    if (Y[v] < Y[u] || (Y[v] === Y[u] && X[v] < X[u])) { b[o++] = v; j++; } else { b[o++] = u; i++; }
                }
                while (i < mid) b[o++] = a[i++];
                while (j < e) b[o++] = a[j++];
            }
            const t = a; a = b; b = t;
        }
        if (a !== ORDER) for (let i = 0; i < m; i++) ORDER[i] = a[i];
    }

    function sortOrderInts(m, minX, minY, w, size) {
        for (let k = 0; k < m; k++) { const v = ORDER[k]; K0[k] = (Y[v] - minY) * w + (X[v] - minX); }
        if (m <= 48) {
            for (let k = 1; k < m; k++) {
                const key = K0[k], v = ORDER[k];
                let j = k - 1;
                while (j >= 0 && K0[j] > key) { K0[j + 1] = K0[j]; ORDER[j + 1] = ORDER[j]; j--; }
                K0[j + 1] = key; ORDER[j + 1] = v;
            }
            return;
        }
        const bits = 32 - Math.clz32(size - 1);
        let ka = K0, kb = K1, oa = ORDER, ob = ORDER2;
        for (let shift = 0; shift < bits; shift += 8) {
            counts.fill(0);
            for (let k = 0; k < m; k++) counts[(ka[k] >>> shift) & 255]++;
            for (let d = 0, sum = 0; d < 256; d++) { const c = counts[d]; counts[d] = sum; sum += c; }
            for (let k = 0; k < m; k++) { const key = ka[k], at = counts[(key >>> shift) & 255]++; kb[at] = key; ob[at] = oa[k]; }
            const tk = ka; ka = kb; kb = tk;
            const to = oa; oa = ob; ob = to;
        }
        if (oa !== ORDER) for (let k = 0; k < m; k++) ORDER[k] = oa[k];
    }

    function sortVertices(m) {
        if (m <= 48) {
            for (let i = 1; i < m; i++) {
                const v = ORDER[i], x = X[v], y = Y[v];
                let j = i - 1;
                while (j >= 0) {
                    const u = ORDER[j];
                    if (!(Y[u] > y || (Y[u] === y && X[u] > x))) break;
                    ORDER[j + 1] = u;
                    j--;
                }
                ORDER[j + 1] = v;
            }
            return;
        }
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, ints = true;
        for (let k = 0; k < m; k++) {
            const v = ORDER[k], x = X[v], y = Y[v];
            if (x < minX) minX = x; if (x > maxX) maxX = x;
            if (y < minY) minY = y; if (y > maxY) maxY = y;
            if ((x | 0) !== x || (y | 0) !== y) ints = false;
        }
        const boxWidth = maxX - minX + 1, boxSize = (maxY - minY + 1) * boxWidth;
        if (ints && boxSize <= 4294967296) sortOrderInts(m, minX, minY, boxWidth, boxSize); else sortOrder(m);
    }

    function inside(wind) {
        return nonzero ? wind !== 0 : (wind & 1) !== 0;
    }

    function splitRegion(a, v) {
        const b = newRegion();
        const h = regLast[a];
        const h2 = node(cv[h], -1, cn[h]);
        if (cn[h] >= 0) cp[cn[h]] = h2;
        regRight[b] = regRight[a] === h ? h2 : regRight[a];
        const vl = node(v, h, -1), vr = node(v, -1, h2);
        cn[h] = vl; cp[h2] = vr;
        regRight[a] = regLast[a] = vl;
        regLeft[b] = regLast[b] = vr;
        cutLeftwards(vl);
        cutRightwards(vr);
        return b;
    }

    function joinRegions(a, b) {
        const va = regRight[a], vb = regLeft[b], after = cn[vb];
        cn[va] = after; cp[after] = va;
        regRight[a] = regRight[b];
        regLast[a] = va;
    }

    function handleVertex(px, py, v, lo, hi) {
        const e0 = VE0[v], e1 = VE1[v], starts0 = UP[e0] === v, starts1 = UP[e1] === v;
        const windLeft = lo > 0 ? windOf[act[lo - 1]] : 0, inLeft = inside(windLeft);

        if (starts0 !== starts1) {
            const up = starts0 ? e1 : e0, down = starts0 ? e0 : e1;
            if (hi - lo !== 1 || act[lo] !== up) return false;
            const wind = windOf[up], region = regionOf[up];
            windOf[down] = wind; regionOf[down] = region;
            act[lo] = down;
            POS[down] = lo;
            if (inside(wind) !== inLeft) {
                if (inLeft) appendRight(regionOf[act[lo - 1]], v); else prependLeft(region, v);
            }
            checkCrossing(lo - 1, px, py, false);
            checkCrossing(lo, px, py, false);
            return true;
        }

        if (starts0) {
            if (hi !== lo) return false;
            const el = leavesLeft(e1, e0) ? e1 : e0, er = el === e0 ? e1 : e0;
            const wind = windLeft + WIND[el];
            if (wind + WIND[er] !== windLeft) return false;
            moveEdges(lo + 2, lo, na);
            na += 2;
            act[lo] = el; act[lo + 1] = er;
            POS[el] = lo; POS[er] = lo + 1;
            windOf[el] = wind; windOf[er] = windLeft;
            if (inside(wind) === inLeft) {
                regionOf[el] = regionOf[er] = inLeft ? regionOf[act[lo - 1]] : -1;
            } else if (!inLeft) {
                const r = newRegion();
                regLeft[r] = regRight[r] = regLast[r] = node(v, -1, -1);
                regionOf[el] = r; regionOf[er] = -1;
            } else {
                const a = regionOf[act[lo - 1]], b = splitRegion(a, v);
                regionOf[el] = -1; regionOf[er] = b;
                for (let i = lo + 2; i < na && regionOf[act[i]] === a; i++) regionOf[act[i]] = b;
            }
            checkCrossing(lo - 1, px, py, false);
            checkCrossing(lo, px, py, true);
            checkCrossing(lo + 1, px, py, false);
            return true;
        }

        if (hi - lo !== 2) return false;
        const f0 = act[lo], f1 = act[lo + 1];
        if (windOf[f1] !== windLeft || !((f0 === e0 && f1 === e1) || (f0 === e1 && f1 === e0))) return false;
        let a = -1, renamed = -1;
        if (inside(windOf[f0]) !== inLeft) {
            if (!inLeft) {
                const r = regionOf[f0];
                appendRight(r, v);
                fanLeftover(r, v);
            } else {
                a = regionOf[act[lo - 1]];
                renamed = regionOf[f1];
                appendRight(a, v);
                prependLeft(renamed, v);
                joinRegions(a, renamed);
            }
        }
        moveEdges(lo, lo + 2, na);
        na -= 2;
        if (renamed >= 0) for (let i = lo; i < na && regionOf[act[i]] === renamed; i++) regionOf[act[i]] = a;
        checkCrossing(lo - 1, px, py, false);
        return true;
    }

    function fanLeftover(r, v) {
        for (let c = regLeft[r], last = regRight[r]; cn[c] !== last; c = cn[c]) {
            if (bends(cv[c], cv[cn[c]], v) !== 0) triangle(cv[c], cv[cn[c]], v);
            why.leftover++;
        }
    }

    function handlePoint(px, py, rep, count, lo, hi) {
        let k = 0;
        for (let i = 0; i < count; i++) {
            const v = here[i], e0 = VE0[v], e1 = VE1[v];
            for (let s = 0; s < 2; s++) {
                const e = s ? e1 : e0;
                if (UP[e] === v) leaving[k++] = e;
                else {
                    let j = lo;
                    while (j < hi && act[j] !== e) j++;
                    if (j < hi) continue;
                    for (j = 0; j < na && act[j] !== e; j++);
                    if (j === na) { why.reason = 'edge that ends at a point is not there'; return false; }
                    if (j < lo) lo = j; else hi = j + 1;
                    why.widened++;
                }
            }
        }
        for (let j = lo; j < hi; j++) {
            const e = act[j], w = LO[e];
            if (X[w] === px && Y[w] === py) continue; // ends here
            UP[e] = rep;
            SPLIT[e] = ++splits;
            leaving[k++] = e;
        }
        for (let i = 1; i < k; i++) {
            const e = leaving[i];
            let j = i - 1;
            while (j >= 0 && leavesLeft(e, leaving[j])) { leaving[j + 1] = leaving[j]; j--; }
            leaving[j + 1] = e;
        }

        const m = hi - lo;
        if (m === 0 && k === 0) return true;

        const windLeft = lo > 0 ? windOf[act[lo - 1]] : 0, windRight = hi > 0 ? windOf[act[hi - 1]] : 0;
        const inLeft = inside(windLeft), inRight = inside(windRight);

        let wind = windLeft, boundariesLeaving = 0;
        for (let i = 0, was = inLeft; i < k; i++) {
            wind += WIND[leaving[i]];
            leavingWind[i] = wind;
            const now = inside(wind);
            if (now !== was) boundariesLeaving++;
            was = now;
        }
        if (wind !== windRight) { why.reason = 'winding numbers at a point do not add up'; return false; }

        let a = -1, b = -1, boundaries = 0;
        for (let i = lo, was = inLeft; i < hi; i++) {
            const now = inside(windOf[act[i]]);
            if (now === was) continue;
            boundaries++;
            if (was) {
                const r = boundaries === 1 ? regionOf[act[lo - 1]] : regionOf[act[i - 1]];
                appendRight(r, rep);
                if (boundaries === 1) a = r; else fanLeftover(r, rep);
            }
            was = now;
        }
        let renamed = -1; // previous region index for intervals to the right
        if (boundaries > 0) {
            if (inRight) { b = regionOf[act[hi - 1]]; prependLeft(b, rep); }
            if (boundariesLeaving === 0 && a >= 0) {
                joinRegions(a, b);
                renamed = b;
                b = a;
            }
        } else if (inLeft) {
            a = b = regionOf[act[lo - 1]];
            if (boundariesLeaving > 0) {
                renamed = a;
                b = splitRegion(a, rep);
            }
        }

        if (k !== m) moveEdges(lo + k, hi, na);
        na += k - m;
        let region = inLeft ? a : -1;
        for (let i = 0, was = inLeft, crossed = 0; i < k; i++) {
            const now = inside(leavingWind[i]);
            if (now !== was) {
                crossed++;
                if (!now) region = -1;
                else if (crossed === boundariesLeaving) region = b;
                else {
                    region = newRegion();
                    regLeft[region] = regRight[region] = regLast[region] = node(rep, -1, -1);
                }
            }
            was = now;
            act[lo + i] = leaving[i];
            POS[leaving[i]] = lo + i;
            windOf[leaving[i]] = leavingWind[i];
            regionOf[leaving[i]] = region;
        }
        if (k === 0 && lo > 0) regionOf[act[lo - 1]] = region;
        if (renamed >= 0) for (let i = lo + k; i < na && regionOf[act[i]] === renamed; i++) regionOf[act[i]] = b;

        checkCrossing(lo - 1, px, py, false);
        for (let i = lo; i < lo + k - 1; i++) checkCrossing(i, px, py, true);
        if (k > 0) checkCrossing(lo + k - 1, px, py, false);
        return true;
    }

    function crossing(data, holeIndices, dim = 2, rule = 'nonzero', order = null) {
        const n = data.length / dim | 0;
        why.reason = ''; why.leftover = why.widened = 0;
        nonzero = rule === 'nonzero';
        if (n < 3 || n * dim !== data.length) { why.reason = 'fewer than 3 vertices'; return null; }
        if (2 * n + 64 > cap) alloc(2 * n + 64);

        const numHoles = holeIndices ? holeIndices.length : 0;
        let m = 0;
        splits = 0;
        for (let h = 0; h <= numHoles; h++) {
            const from = h === 0 ? 0 : holeIndices[h - 1], to = h === numHoles ? n : holeIndices[h];
            let first = -1, last = -1, count = 0, lastX = 0, lastY = 0;
            for (let i = from, j = from * dim; i < to; i++, j += dim) {
                const x = data[j], y = data[j + 1];
                if (typeof x !== 'number' || typeof y !== 'number' || !(x - x === 0) || !(y - y === 0)) { why.reason = 'coordinate that is not a finite number'; return null; }
                X[i] = x; Y[i] = y;
                if (last < 0) first = i;
                else if (x === lastX && y === lastY) continue;
                else VE1[last] = i; // for now: the next vertex
                last = i; lastX = x; lastY = y;
                count++;
            }
            while (count > 1 && X[first] === X[last] && Y[first] === Y[last]) {
                let p = first;
                while (VE1[p] !== last) p = VE1[p];
                last = p;
                count--;
            }
            if (count < 3) continue; // no area
            VE1[last] = first;
            for (let i = first, c = 0, prev = last; c < count; c++) {
                const j = VE1[i];
                LO[i] = j; // for now: its other end
                ORDER[m++] = i;
                VE0[i] = prev; // edge from the vertex before
                VE1[i] = i; // edge to the vertex after
                prev = i;
                i = j;
            }
        }
        if (m === 0) return {triangles: [], vertices: data};
        if (order && m === n && m <= order.length) {
            for (let i = 0; i < m; i++) ORDER[i] = order[i] & 0x7fffffff;
        } else sortVertices(m);

        const rank = ORDER2;
        for (let k = 0; k < m; k++) rank[ORDER[k]] = k;
        for (let k = 0; k < m; k++) {
            const i = ORDER[k], j = LO[i];
            const jUpper = (rank[j] - k) >> 31; // all ones if j comes first, else zero
            UP[i] = TOP[i] = (j & jUpper) | (i & ~jUpper);
            SPLIT[i] = 0;
            LO[i] = (i & jUpper) | (j & ~jUpper);
            WIND[i] = 1 + 2 * jUpper;
        }

        numVertices = n; na = 0; numRegions = 0; numNodes = 0;
        const expected = 3 * (m + 2 * numHoles);
        while (zeros.length < expected) zeros.push(0);
        out = zeros.slice(0, expected);
        filled = 0;
        added = [];
        heapSize = 0;

        let k = 0, lastX = NaN, lastY = NaN, lastRep = -1;
        while (k < m || heapSize > 0) {
            if (k < m) {
                const v = ORDER[k], vx = X[v], vy = Y[v];
                if ((heapSize === 0 || above(vx, vy, heapX[0], heapY[0])) && (k + 1 === m || X[ORDER[k + 1]] !== vx || Y[ORDER[k + 1]] !== vy)) {
                    const e0 = VE0[v], e1 = VE1[v], starts0 = UP[e0] === v;
                    if (starts0 !== (UP[e1] === v)) {
                        const up = starts0 ? e1 : e0, at = POS[up];
                        if (at < na && act[at] === up) {
                            const down = starts0 ? e0 : e1;
                            const wind = windOf[up], region = regionOf[up], inRight = inside(wind);
                            windOf[down] = wind; regionOf[down] = region;
                            act[at] = down;
                            POS[down] = at;
                            if (inRight !== inside(at > 0 ? windOf[act[at - 1]] : 0)) {
                                if (inRight) prependLeft(region, v); else appendRight(regionOf[act[at - 1]], v);
                            }
                            checkCrossing(at - 1, vx, vy, false);
                            checkCrossing(at, vx, vy, false);
                            lastX = vx; lastY = vy; lastRep = v;
                            k++;
                            continue;
                        }
                    } else {
                        let from = -1;
                        if (starts0) {
                            from = findPos(vx, vy);
                            if (from < na && side(act[from], vx, vy) === 0) from = -1;
                        } else {
                            const at = POS[e0];
                            if (at < na && act[at] === e0) {
                                from = at > 0 && act[at - 1] === e1 ? at - 1 : at;
                                if (from + 2 > na) from = -1;
                            }
                        }
                        if (from >= 0 && handleVertex(vx, vy, v, from, starts0 ? from : from + 2)) {
                            lastX = vx; lastY = vy; lastRep = v;
                            k++;
                            continue;
                        }
                    }
                }
            }

            let px = 0, py = 0;
            if (heapSize > 0 && (k >= m || above(heapX[0], heapY[0], X[ORDER[k]], Y[ORDER[k]]))) { px = heapX[0]; py = heapY[0]; } else { px = X[ORDER[k]]; py = Y[ORDER[k]]; }

            let count = 0;
            while (k < m && X[ORDER[k]] === px && Y[ORDER[k]] === py) here[count++] = ORDER[k++];
            let lo = -1, hi = 0, any = count > 0;
            if (any) {
                const v = here[0];
                let e = VE0[v];
                if (UP[e] === v) e = VE1[v];
                if (UP[e] !== v) {
                    const hint = POS[e];
                    if (hint < na && act[hint] === e) lo = hint;
                }
                if (count === 1 && !(heapSize > 0 && heapX[0] === px && heapY[0] === py)) {
                    let from = lo, to = lo + 1;
                    if (lo >= 0) {
                        const other = VE0[v] === e ? VE1[v] : VE0[v];
                        if (UP[other] !== v) { // both end here
                            if (lo > 0 && act[lo - 1] === other) from = lo - 1; else to = lo + 2;
                        }
                    } else if (UP[e] === v) {
                        from = to = findPos(px, py);
                        if (from < na && side(act[from], px, py) === 0) from = -1;
                    }
                    if (from >= 0 && handleVertex(px, py, v, from, to)) { lastX = px; lastY = py; lastRep = v; continue; }
                }
            }
            if (lo >= 0) {
                hi = lo + 1;
                while (lo > 0 && side(act[lo - 1], px, py) === 0) lo--;
            } else if (any) hi = lo = findPos(px, py);
            while (any && hi < na && side(act[hi], px, py) === 0) hi++;
            let crossing = false;
            while (heapSize > 0 && heapX[0] === px && heapY[0] === py) {
                const e = heapA[0], f = heapB[0], stamp = heapStamp[0];
                popCrossing();
                crossing = true;
                const i = POS[e];
                if (SPLIT[e] > stamp || SPLIT[f] > stamp || i + 1 >= na || act[i] !== e || act[i + 1] !== f) continue;
                if (!any) {
                    lo = i; hi = i + 2;
                    if ((lo > 0 && !clearSide(act[lo - 1], px, py, -1)) || (hi < na && !clearSide(act[hi], px, py, 1))) {
                        const first = findPos(px, py);
                        let end = first;
                        while (end < na && side(act[end], px, py) === 0) end++;
                        if (first < end) { lo = Math.min(lo, first); hi = Math.max(hi, end); }
                    }
                } else {
                    if (i < lo) lo = i;
                    if (i + 2 > hi) hi = i + 2;
                }
                any = true;
                if (leavesLeft(e, f) || leavesLeft(f, e)) {
                    while (lo > 0 && concurrent(e, f, act[lo - 1])) lo--;
                    while (hi < na && concurrent(e, f, act[hi])) hi++;
                }
            }
            if (!any) continue;
            if (hi > lo) {
                while (lo > 0 && sameLine(act[lo - 1], act[lo])) lo--;
                while (hi < na && sameLine(act[hi - 1], act[hi])) hi++;
            }

            let rep = count > 0 ? here[0] : px === lastX && py === lastY ? lastRep : -1;
            if (rep < 0) {
                if (added.length > n * (n - 1)) { why.reason = 'more crossings than the edges can have'; return null; }
                if (numVertices === X.length) growPoints();
                rep = numVertices++;
                X[rep] = px; Y[rep] = py;
                added.push(px, py);
            }
            lastX = px; lastY = py; lastRep = rep;
            if (count === 1 && !crossing && handleVertex(px, py, rep, lo, hi)) continue;
            if (!handlePoint(px, py, rep, count, lo, hi)) return null;
        }
        if (na !== 0) { why.reason = 'edges left at the end'; return null; }
        if (out.length !== filled) out.length = filled;

        if (added.length === 0) return {triangles: out, vertices: data};

        const vertices = new Float64Array(data.length + added.length / 2 * dim);
        for (let i = 0; i < data.length; i++) vertices[i] = data[i];
        for (let i = 0, j = data.length; i < added.length; i += 2, j += dim) { vertices[j] = added[i]; vertices[j + 1] = added[i + 1]; }
        return {triangles: out, vertices};
    }

    return {crossing};
})();

// The edges bounding the fill are fixed. Each interior edge links two
// triangles. Flipping their diagonal changes the opposite vertices of
// only the four surrounding edges, so only those need another check.
// Near a tie the in-circle test can fall back to exact arithmetic
let twin = new Int32Array(0), stack = new Int32Array(0), queued = new Uint8Array(0);
let pending = new Int32Array(0), splits = 0, count = 0;

function reset(length) {
    if (length > twin.length) {
        const capacity = Math.max(length, 2 * twin.length, 256);
        twin = new Int32Array(capacity);
        stack = new Int32Array(capacity);
        queued = new Uint8Array(capacity);
    }
    twin.fill(-1, 0, length);
    queued.fill(0, 0, length);
    count = 0;
}

function attach(tag, edge) {
    if (tag === -1) return;
    if (tag < -1) {
        const slot = -2 - tag;
        tag = pending[slot];
        if (tag < 0) {
            pending[slot] = edge;
            return;
        }
    }
    twin[tag] = edge;
    twin[edge] = tag;
    queued[tag] = 1;
    stack[count++] = tag;
}

const adjacency = {
    sides: new Int32Array(0),
    begin(n, slots) {
        if (slots > this.sides.length) this.sides = new Int32Array(slots);
        if (n > pending.length) pending = new Int32Array(2 * n);
        splits = 0;
        reset(9 * n + 16);
    },
    grow(slots) {
        if (slots <= this.sides.length) return;
        const more = new Int32Array(slots);
        more.set(this.sides);
        this.sides = more;
    },
    copy(from, to, length) {
        this.sides.copyWithin(to, from, from + length);
    },
    split(from, to, length) {
        this.copy(from, to, length);
        pending[splits] = -1;
        return -(splits++ + 2);
    },
    cut(start, end, step, filled, incoming = -1) {
        const right = step > 0;
        let edge = filled - 3 * (start - end) * step;
        for (let i = start; i !== end; i -= step) {
            attach(this.sides[right ? i - 2 : i + 1], right ? edge : edge + 1);
            attach(incoming, right ? edge + 1 : edge);
            incoming = edge + 2;
            edge += 3;
        }
        this.sides[right ? end - 1 : end] = incoming;
    }
};

function next(i) { return i % 3 === 2 ? i - 2 : i + 1; }
function prev(i) { return i % 3 === 0 ? i + 2 : i - 1; }

function rebuild(t, n) {
    if (t.length > 0x7fffffff) return false;
    reset(t.length);
    if (adjacency.sides.length < 2 * n) adjacency.sides = new Int32Array(2 * n);
    const slots = adjacency.sides;
    slots.fill(-1, 0, 2 * n);
    for (let i = 0; i < t.length; i++) {
        twin[i] = slots[t[i]];
        slots[t[i]] = i;
    }
    for (let v = 0; v < n; v++) {
        for (let i = slots[v]; i >= 0; i = twin[i]) {
            const key = n + t[prev(i)], other = slots[key];
            if (other >= 0 && t[other] === v) return false;
            slots[key] = i;
        }
        for (let i = slots[v]; i >= 0;) {
            const link = twin[i], other = slots[n + t[next(i)]];
            twin[i] = other >= 0 && t[other] === v ? prev(other) : -1;
            i = link;
        }
    }
    for (let i = 0; i < t.length; i++) {
        const j = twin[i];
        if (j >= 0 && j < i) {
            queued[j] = 1;
            stack[count++] = j;
        }
    }
    return true;
}

const bits = new DataView(new ArrayBuffer(8));
function exact(x) {
    bits.setFloat64(0, x);
    const word = bits.getBigUint64(0);
    const exponent = Number(word >> 52n) & 2047;
    const fraction = word & 0xfffffffffffffn;
    const magnitude = exponent ? (fraction | 0x10000000000000n) << BigInt(exponent - 1) : fraction;
    return x < 0 ? -magnitude : magnitude;
}

const FILTER = 1e-14;
const MIN_NORMAL = 2 ** -1022;
function turn(v, a, b, c) {
    const l = (v[b] - v[a]) * (v[c + 1] - v[a + 1]);
    const r = (v[b + 1] - v[a + 1]) * (v[c] - v[a]);
    const det = l - r;
    if (Math.abs(det) > FILTER * (Math.abs(l) + Math.abs(r)) && Math.abs(det) >= MIN_NORMAL) return Math.sign(det);
    const x = exact(v[a]), y = exact(v[a + 1]);
    const value = (exact(v[b]) - x) * (exact(v[c + 1]) - y) - (exact(v[b + 1]) - y) * (exact(v[c]) - x);
    return value > 0n ? 1 : value < 0n ? -1 : 0;
}

function sumError(a, b, sum) {
    const v = sum - a;
    return (a - (sum - v)) + (b - v);
}

function productError(a, b, product) {
    const sa = 134217729 * a, sb = 134217729 * b;
    const ah = sa - (sa - a), bh = sb - (sb - b);
    const al = a - ah, bl = b - bh;
    return al * bl - (((product - ah * bh) - al * bh) - ah * bl);
}

function termError(x, y, u, v, w, z) {
    const xx = x * x, yy = y * y, a = xx + yy;
    const uv = u * v, wz = w * z, b = uv - wz;
    const da = productError(x, x, xx) + productError(y, y, yy) + sumError(xx, yy, a);
    const db = productError(u, v, uv) - productError(w, z, wz) + sumError(uv, -wz, b);
    return productError(a, b, a * b) + da * b + db * a;
}

function corrected(v, a, b, c, d, sum) {
    const x = v[d], y = v[d + 1];
    const ax = v[a] - x, ay = v[a + 1] - y;
    const bx = v[b] - x, by = v[b + 1] - y;
    const cx = v[c] - x, cy = v[c + 1] - y;
    const aa = ax * ax + ay * ay, bb = bx * bx + by * by, cc = cx * cx + cy * cy;
    const bc = bx * cy - by * cx, ca = cx * ay - cy * ax, ab = ax * by - ay * bx;
    const p = aa * bc, q = bb * ca, r = cc * ab;
    const det = p + q + r;
    let low = sumError(p, q, p + q) + sumError(p + q, r, det);
    low += termError(ax, ay, bx, cy, by, cx) + termError(bx, by, cx, ay, cy, ax) + termError(cx, cy, ax, by, ay, bx);
    const ex = sumError(v[a], -x, ax), ey = sumError(v[a + 1], -y, ay);
    const fx = sumError(v[b], -x, bx), fy = sumError(v[b + 1], -y, by);
    const gx = sumError(v[c], -x, cx), gy = sumError(v[c + 1], -y, cy);
    low += aa * (bx * gy + fx * cy - by * gx - fy * cx) + 2 * (ax * ex + ay * ey) * bc;
    low += bb * (cx * ey + gx * ay - cy * ex - gy * ax) + 2 * (bx * fx + by * fy) * ca;
    low += cc * (ax * fy + ex * by - ay * fx - ey * bx) + 2 * (cx * gx + cy * gy) * ab;
    const value = det + low;
    if (Math.abs(value) > 1e-26 * sum * sum) return value > 0;
    return exactCircle(v, a, b, c, d);
}

function exactCircle(v, a, b, c, d) {
    const x = exact(v[d]), y = exact(v[d + 1]);
    const ax = exact(v[a]) - x, ay = exact(v[a + 1]) - y;
    const bx = exact(v[b]) - x, by = exact(v[b + 1]) - y;
    const cx = exact(v[c]) - x, cy = exact(v[c + 1]) - y;
    return (ax * ax + ay * ay) * (bx * cy - by * cx) +
        (bx * bx + by * by) * (cx * ay - cy * ax) +
        (cx * cx + cy * cy) * (ax * by - ay * bx) > 0n;
}

function inside(v, a, b, c, d, grid) {
    const x = v[d], y = v[d + 1];
    const ax = v[a] - x, ay = v[a + 1] - y;
    const bx = v[b] - x, by = v[b + 1] - y;
    const cx = v[c] - x, cy = v[c + 1] - y;
    const aa = ax * ax + ay * ay, bb = bx * bx + by * by, cc = cx * cx + cy * cy;
    const det = aa * (bx * cy - by * cx) + bb * (cx * ay - cy * ax) + cc * (ax * by - ay * bx);
    if (grid) return det > 0;
    return filtered(v, a, b, c, d, det, aa + bb + cc);
}

function filtered(v, a, b, c, d, det, sum) {
    if (Number.isFinite(det) && Math.abs(det) > FILTER * sum * sum && Math.abs(det) >= MIN_NORMAL) return det > 0;
    if (sum <= 4096 * 4096 && Number.isSafeInteger(v[a]) && Number.isSafeInteger(v[a + 1]) &&
        Number.isSafeInteger(v[b]) && Number.isSafeInteger(v[b + 1]) &&
        Number.isSafeInteger(v[c]) && Number.isSafeInteger(v[c + 1]) &&
        Number.isSafeInteger(v[d]) && Number.isSafeInteger(v[d + 1])) return det > 0;
    if (sum > 1e-110 && sum < 1e110) return corrected(v, a, b, c, d, sum);
    return exactCircle(v, a, b, c, d);
}

function smallGrid(v, dim) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < v.length; i += dim) {
        const x = v[i], y = v[i + 1];
        if (!Number.isSafeInteger(x) || !Number.isSafeInteger(y)) return false;
        x0 = Math.min(x0, x); x1 = Math.max(x1, x);
        y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    return x1 - x0 <= 4096 && y1 - y0 <= 4096;
}

function enqueue(i) {
    if (twin[i] >= 0 && !queued[i] && !queued[twin[i]]) {
        queued[i] = 1;
        stack[count++] = i;
    }
}

function join(a, b) {
    twin[a] = b;
    if (b >= 0) twin[b] = a;
}

function legalize(t, v, dim, grid, fromCrossing) {
    if (!grid || fromCrossing) {
        for (let i = 0; i < t.length; i += 3) {
            if (turn(v, t[i] * dim, t[i + 1] * dim, t[i + 2] * dim) <= 0) return false;
        }
    }
    while (count) {
        const i = stack[--count], j = twin[i];
        queued[i] = 0;
        if (j < 0) continue;
        const p = prev(i), q = prev(j);
        const a = t[i] * dim, b = t[j] * dim, c = t[p] * dim, d = t[q] * dim;
        if (!inside(v, a, b, c, d, grid)) continue;
        t[i] = t[q]; t[j] = t[p];
        const old = twin[p];
        join(i, twin[q]); join(j, old); join(p, q);
        enqueue(i); enqueue(j); enqueue(next(i)); enqueue(next(j));
    }
    return true;
}

function smallRing(v, dim, n) {
    for (let i = 0; i < v.length; i += dim) {
        if (!Number.isFinite(v[i]) || !Number.isFinite(v[i + 1])) return null;
    }
    const b = dim, c = 2 * dim, d = 3 * dim;
    const first = turn(v, 0, b, c);
    if (!first) return null;
    if (n === 3) return first > 0 ? [0, 1, 2] : [0, 2, 1];
    if (turn(v, 0, c, d) === first) {
        const flip = first > 0 ? inside(v, 0, b, c, d, false) : inside(v, 0, c, b, d, false);
        if (!flip) return first > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
        return first > 0 ? [1, 2, 3, 1, 3, 0] : [1, 3, 2, 1, 0, 3];
    }
    const other = turn(v, b, c, d);
    if (!other || turn(v, b, d, 0) !== other) return null;
    return other > 0 ? [1, 2, 3, 1, 3, 0] : [1, 3, 2, 1, 0, 3];
}

function directFan(v, dim, n) {
    const x = v[0], y = v[1];
    const fx = v[dim] - x, fy = v[dim + 1] - y;
    const sign = Math.sign(fx * (v[2 * dim + 1] - y) - fy * (v[2 * dim] - x));
    let px = fx, py = fy, half = false;
    for (let j = 2 * dim; j < v.length; j += dim) {
        const qx = v[j] - x, qy = v[j + 1] - y;
        if ((px * qy - py * qx) * sign <= 0) return null;
        const turn = (fx * qy - fy * qx) * sign;
        if (half && turn >= 0) return null;
        half = turn <= 0;
        px = qx; py = qy;
    }
    const t = [];
    reset(3 * (n - 2));
    let i = sign > 0 ? 1 : n - 1;
    for (let k = 0; k < n - 2; k++) {
        if (k) attach(3 * k - 1, 3 * k);
        t.push(0, i, i + sign);
        i += sign;
    }
    return t;
}

/**
 * Compute a constrained Delaunay triangulation of the filled region.
 * Edges along its boundary remain fixed during edge flips
 *
 * Each triple in `triangles` indexes `vertices`. If a crossing needs a new
 * point, `vertices` is a Float64Array containing the input followed by the
 * new points, with zeros beyond x and y. Otherwise it is the input itself
 *
 * Calls share working memory. Let each call finish before starting another
 *
 * @param {ArrayLike<number>} data Flat coordinates with finite x and y first
 * @param {ArrayLike<number> | null} [holeIndices] Starting vertex index of each additional contour
 * @param {number} [dim=2] Number of coordinates per vertex
 * @param {'nonzero' | 'evenodd'} [rule='nonzero'] Fill rule for overlapping contours
 * @returns {{triangles: number[], vertices: ArrayLike<number>} | null} The mesh, or null on failure
 */
export function cdt(data, holeIndices, dim = 2, rule = 'nonzero') {
    const n = data.length / dim;
    if (!Number.isInteger(dim) || dim < 2 || !Number.isInteger(n) || n < 3 || n > 0x0fffffff) return null;
    if (holeIndices) {
        if (!Number.isInteger(holeIndices.length) || holeIndices.length < 0) return null;
        let last = 0;
        for (let i = 0; i < holeIndices.length; i++) {
            const end = holeIndices[i];
            if (!Number.isInteger(end) || end < last || end > n) return null;
            last = end;
        }
    }
    if (n <= 4 && !holeIndices?.length) {
        const direct = smallRing(data, dim, n);
        if (direct) return {triangles: direct, vertices: data};
    }
    // Keep the direct fan short. Long runs of spokes can take more flips
    // than a sweep, and the grid bound makes the visibility test exact
    const grid = smallGrid(data, dim);
    if (grid && !holeIndices?.length && n > 4 && n <= 24) {
        const fan = directFan(data, dim, n);
        if (fan && legalize(fan, data, dim, true, false)) return {triangles: fan, vertices: data};
    }
    const sweep = n <= SIZE ? fixed : planar;
    const t = sweep(data, holeIndices, dim, rule === 'nonzero', adjacency);
    if (t && legalize(t, data, dim, grid, false)) return {triangles: t, vertices: data};

    const order = n <= SIZE ? fixedOrder() : planarOrder();
    const result = crossing(data, holeIndices, dim, rule, order);
    if (!result) return null;
    const {triangles, vertices} = result;
    if (!triangles.length) return result;
    return rebuild(triangles, vertices.length / dim) && legalize(triangles, vertices, dim, smallGrid(vertices, dim), true) ? result : null;
}

export default cdt;

/*!
MIT License

Copyright (c) 2026 Countertype LLC

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
