// triangulator 0.0.11 | Constrained Delaunay triangulation
// https://github.com/countertype/triangulator
// Generated from js/src by js/scripts/build-single.mjs
// MIT license (see LICENSE). Copyright (c) 2026 Countertype LLC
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
// Small inputs pack coordinate offsets or a height prefix with the vertex
// index. Original coordinates resolve ties. Shared points and
// large inputs use linked chains so splitting a region moves only its pivot
const {planar, planarOrder, outputBuffer} = (() => {
    const zeros = [];
    function outputBuffer(count) {
        const n = 3 * count;
        while (zeros.length < n) zeros.push(0);
        return zeros.slice(0, n);
    }

    const SIZE = 128;
    const {fixed, fixedOrder} = fixedWorkspace();

    function planar(data, holes, dim, nonzero, adjacency = null) {
        return (data.length <= SIZE * dim ? fixed : general)(data, holes, dim, nonzero, adjacency);
    }

    const planarOrder = (n) => n <= SIZE ? fixedOrder : ORDER;

    function edgeStorage(size) {
        const X = new Float64Array(size + 4), Y = new Float64Array(size + 4);
        const UP = new Int32Array(size + 2), LO = new Int32Array(size + 2);
        const LEFT = new Int32Array(size + 2), RIGHT = new Int32Array(size + 2);
        const REGION = new Int32Array(size + 2);
        X[size] = X[size + 1] = -Number.MAX_VALUE;
        X[size + 2] = X[size + 3] = Number.MAX_VALUE;
        Y[size + 1] = Y[size + 3] = 1;
        UP[size] = size; LO[size] = size + 1;
        UP[size + 1] = size + 2; LO[size + 1] = size + 3;
        LEFT[size] = size; RIGHT[size + 1] = size + 1;
        REGION[size] = -1;
        return {X, Y, UP, LO, LEFT, RIGHT, REGION};
    }

    function buildEdges(n, holeIndices, numHoles, RANK, UP, LO, EVENT) {
        for (let h = 0, first = 0; h <= numHoles; h++) {
            const end = h < numHoles ? holeIndices[h] : n; // the contour is vertices first..end-1
            if (!Number.isInteger(end) || end > n || end < first + 3) return false;
            let p = end - 1, rank = RANK[first], prevEnds = RANK[p] < rank ? 1 : 0;
            for (let e = first; e < end; e++) {
                const f = e + 1 < end ? e + 1 : first;
                const next = RANK[f], mask = (next - rank) >> 31;
                const swap = (e ^ f) & mask;
                UP[e] = e ^ swap; LO[e] = f ^ swap;
                EVENT[rank] = (p << 2) | prevEnds | (mask & 2);
                p = e; prevEnds = mask + 1; rank = next;
            }
            first = end;
        }
        return true;
    }

    function fixedWorkspace() {
        const STRIDE = 4 * SIZE + 4;
        const {X, Y, UP, LO, LEFT, RIGHT, REGION} = edgeStorage(SIZE);
        const ORDER = new Int32Array(SIZE); // vertices in sweep order
        const RANK = new Int32Array(SIZE); // inverse of ORDER
        const EVENTS = new Int32Array(SIZE);
        const heights = new Float32Array(EVENTS.buffer);
        const views = [];
        const rLo = new Int32Array(SIZE + 2);
        const rHi = new Int32Array(SIZE + 2);
        const rLast = new Int32Array(SIZE + 2);
        const chains = new Uint8Array(STRIDE * (SIZE / 2));

        let numRegions = 0;
        let links = null;
        let out;
        let filled = 0; // entries of `out` written so far

        function side(e, v) {
            const a = UP[e], b = LO[e];
            return (X[b] - X[a]) * (Y[v] - Y[a]) - (Y[b] - Y[a]) * (X[v] - X[a]);
        }

        function locate(v, leftFence) {
            let l = leftFence, e = RIGHT[l], s = side(e, v);
            while (s < 0) { l = e; e = RIGHT[e]; s = side(e, v); }
            return s > 0 ? l : -1;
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
            if (links) links.cutRow(right ? hi : lo - 1, e, d, filled, incoming);
            chains[e] = v;
            rLast[r] = e;
            if (right) rHi[r] = e + 1; else rLo[r] = e;
        }

        function open(v) {
            const r = numRegions++, start = r * STRIDE + SIZE;
            chains[start] = v;
            rLo[r] = rLast[r] = start; rHi[r] = start + 1;
            return r;
        }

        function split(a, v) {
            const hi = rHi[a], last = rLast[a], moved = hi - last;
            const b = numRegions++, base = b * STRIDE;
            const start = base + SIZE;
            for (let i = 0; i < moved; i++) chains[start + 1 + i] = chains[last + i];
            rLo[b] = start + 1; rHi[b] = start + 1 + moved;
            if (links) links.sides.copyWithin(start + 1, last, hi - 1);
            const diagonal = links ? links.split() : -1;
            push(b, false, v, diagonal);
            rHi[a] = last + 1;
            push(a, true, v, diagonal);
            return b;
        }

        function merge(a, b, v) {
            push(a, true, v);
            push(b, false, v);
            const from = rLo[b] + 1, moved = rHi[b] - from;
            const hi = rHi[a];
            for (let i = 0; i < moved; i++) chains[hi + i] = chains[from + i];
            if (links) links.sides.copyWithin(hi - 1, from - 1, rHi[b] - 1);
            rHi[a] = hi + moved; rLast[a] = hi - 1;
        }

        function orderSmall(data, dim, n) {
            const ox = (data[0] | 0) - 2048, oy = data[1] | 0;
            let needsPrefix = 0;
            for (let v = 0, j = 0; v < n; v++, j += dim) {
                const x = data[j], y = data[j + 1];
                X[v] = x; Y[v] = y;
                const dx = x - ox, dy = y - oy;
                needsPrefix |= +(x !== (dx & 4095) + ox) | +(y !== ((dy << 19) >> 19) + oy);
                EVENTS[v] = (dy << 19) | (dx << 7) | v;
            }
            if (needsPrefix) {
                for (let v = 0; v < n; v++) {
                    if (!Number.isFinite(X[v]) || !Number.isFinite(Y[v])) return null;
                    heights[v] = (Y[v] - Y[0]) + 0; // normalize signed zero
                    const bits = EVENTS[v];
                    EVENTS[v] = ((bits ^ ((bits >> 31) & 0x7fffffff)) & ~127) | v;
                }
            }
            const keys = views[n] ??= EVENTS.subarray(0, n);
            keys.sort();

            let previous = -2147483648, tied = false;
            for (let i = 0; i < n; i++) {
                const key = keys[i], v = key & 127;
                if ((key >> 7) === previous) tied = true;
                ORDER[i] = v; RANK[v] = i;
                previous = key >> 7;
            }
            if (!needsPrefix || !tied) return tied;
            refineOrder(ORDER, X, Y, n);
            return rankOrder(ORDER, n, ORDER, RANK, X, Y, false);
        }

        function fixed(data, holeIndices, dim, nonzero, adjacency = null) {
            links = adjacency;
            const n = data.length / dim, numHoles = holeIndices ? holeIndices.length : 0;
            if (!(n >= 3 && n <= SIZE) || n !== (n | 0)) return null;

            const shared = orderSmall(data, dim, n);
            if (shared === null) return null;
            if (shared) return general(data, holeIndices, dim, nonzero, adjacency, ORDER);

            if (!buildEdges(n, holeIndices, numHoles, RANK, UP, LO, EVENTS)) return null;
            const left = SIZE, right = SIZE + 1;
            LEFT[right] = left; RIGHT[left] = right;

            if (links) links.begin(n, chains.length);
            numRegions = 0;
            out = outputBuffer(n + 2 * numHoles - 2);
            filled = 0;

            for (let k = 0; k < n; k++) {
                const event = EVENTS[k], v = ORDER[k], p = event >>> 2, kind = event & 3;
                if (kind === 0) {
                    const l = locate(v, left);
                    if (l < 0) return null;
                    const e = RIGHT[l], q = LO[v];
                    const turn = (X[p] - X[v]) * (Y[q] - Y[v]) - (Y[p] - Y[v]) * (X[q] - X[v]);
                    if (!turn) return null;
                    const el = turn < 0 ? p : v, er = turn < 0 ? v : p;
                    const inside = REGION[l] >= 0;
                    if (nonzero && inside && (UP[l] === l) === (UP[el] === el)) return null;
                    LEFT[el] = l; RIGHT[el] = er;
                    LEFT[er] = el; RIGHT[er] = e;
                    RIGHT[l] = el; LEFT[e] = er;
                    const b = inside ? split(REGION[l], v) : open(v);
                    const start = inside ? er : el, end = inside ? e : er;
                    REGION[start] = b; REGION[end] = ~b;
                    if (inside) REGION[el] = ~REGION[l];
                } else if (kind === 3) {
                    const pLeft = RIGHT[p] === v;
                    if (!pLeft && RIGHT[v] !== p) return null;
                    const el = pLeft ? p : v, er = pLeft ? v : p, l = LEFT[el], r = RIGHT[er], c = UP[p], d = UP[v];
                    const along = (X[v] - X[c]) * (Y[v] - Y[d]) - (Y[v] - Y[c]) * (X[v] - X[d]);
                    if (!(side(l, v) < 0 && side(r, v) > 0 && along)) return null;
                    const a = REGION[el];
                    if (a >= 0) {
                        push(a, true, v);
                        if (rHi[a] - rLo[a] !== 2) return null;
                    } else {
                        merge(~a, REGION[er], v);
                        REGION[r] = a;
                    }
                    RIGHT[l] = r; LEFT[r] = l;
                } else {
                    const up = kind === 1 ? p : v, down = kind === 1 ? v : p, l = LEFT[up], r = RIGHT[up], region = REGION[up];
                    LEFT[down] = l; RIGHT[down] = r; REGION[down] = region;
                    RIGHT[l] = down; LEFT[r] = down;
                    push(region ^ (region >> 31), region < 0, v);
                    if (!(side(l, v) < 0 && side(r, v) > 0)) return null;
                }
            }
            if (RIGHT[left] !== right) return null; // edges left active
            if (filled !== out.length) out.length = filled;
            return out;
        }

        return {fixed, fixedOrder: ORDER};
    }

    let size = SIZE;
    let {X, Y, UP, LO, LEFT, RIGHT, REGION, ORDER, RANK, EVENT, firstNode, lastNode, pivot, vertex, prevNode, nextNode, KEY, COUNT} = scratch(size);
    let nodes = 0;
    let numRegions = 0;
    let links = null;
    let refine = false;
    let hints = new Int32Array(64);
    let places = 1, hintMin = 0, hintScale = 0; // strip of x is floor((x - hintMin) * hintScale)
    let out;
    let filled = 0; // entries of `out` written so far

    function scratch(size) {
        return {
            ...edgeStorage(size), ORDER: new Int32Array(size), RANK: new Int32Array(size), EVENT: new Int32Array(size),
            firstNode: new Uint32Array(size), lastNode: new Uint32Array(size), pivot: new Uint32Array(size),
            vertex: new Int32Array(3 * size), prevNode: new Uint32Array(3 * size), nextNode: new Uint32Array(3 * size),
            KEY: new Uint32Array(size), COUNT: new Int32Array(Math.max(size, 4 * 256))
        };
    }

    function side(e, v) {
        const a = UP[e], b = LO[e];
        return (X[b] - X[a]) * (Y[v] - Y[a]) - (Y[b] - Y[a]) * (X[v] - X[a]);
    }

    const place = v => Math.min(places - 1, (X[v] - hintMin) * hintScale | 0);

    function locate(v, leftFence) {
        let e = hints[place(v)];
        while (RIGHT[e] < 0) e = LEFT[e];
        let s = side(e, v);
        if (s < 0) {
            do { e = RIGHT[e]; s = side(e, v); } while (s < 0);
        } else while (e !== leftFence) {
            const prev = side(LEFT[e], v);
            if (prev < 0) break;
            e = LEFT[e]; s = prev;
        }
        return e !== leftFence && s > 0 ? e : -1;
    }

    function newRegion(v) {
        const r = numRegions++, k = nodes++;
        firstNode[r] = lastNode[r] = pivot[r] = k;
        KEY[r] = 0;
        vertex[k] = v;
        return r;
    }

    function push(r, right, v, incoming) {
        const d = right ? 1 : -1, vx = X[v], vy = Y[v];
        const lo = firstNode[r], hi = lastNode[r];
        const far = right ? lo : hi, inward = right ? prevNode : nextNode;
        const o = out, prev = KEY[r];
        let e = right ? hi : lo, end = filled;
        while (e !== far) {
            const next = inward[e], b = vertex[e], a = vertex[next];
            const t = d * ((X[b] - X[a]) * (vy - Y[b]) - (Y[b] - Y[a]) * (vx - X[b]));
            if (!(t > 0)) break;
            let mid = b;
            if (prev && o[prev - d] === a && o[prev + d] === b) {
                const p = o[prev];
                const ax = X[a] - vx, ay = Y[a] - vy, bx = X[b] - vx, by = Y[b] - vy;
                const dx = X[p] - vx, dy = Y[p] - vy;
                const u = d * (ax * dy - ay * dx), w = d * (dx * by - dy * bx);
                const inside = (ax * ax + ay * ay) * w + (bx * bx + by * by) * u > (dx * dx + dy * dy) * t;
                const mask = -(+(u > 0) & +(w > 0) & +inside);
                o[prev - d] = (v & mask) | (a & ~mask);
                mid = (p & mask) | (b & ~mask);
            }
            o[end++] = right ? a : v;
            o[end++] = mid;
            o[end++] = right ? v : a;
            if (links) incoming = links.cut(right ? next : e, right, end - 3, incoming);
            e = next;
        }
        if (refine && end !== filled) KEY[r] = end - 2;
        filled = end;
        const k = nodes++;
        vertex[k] = v;
        pivot[r] = k;
        inward[k] = e;
        (right ? nextNode : prevNode)[e] = k;
        (right ? lastNode : firstNode)[r] = k;
        if (links) links.sides[right ? e : k] = incoming ?? -1;
    }

    function split(a, vLeft, vRight) {
        const last = pivot[a], hi = lastNode[a];
        const b = newRegion(vertex[last]), first = firstNode[b];
        if (last !== hi) {
            const next = nextNode[last];
            nextNode[first] = next; prevNode[next] = first; lastNode[b] = hi;
            if (links) links.sides[first] = links.sides[last];
        }
        lastNode[a] = last;
        const diagonal = links ? links.split() : -1;
        push(b, false, vRight, diagonal);
        push(a, true, vLeft, diagonal);
        return b;
    }

    function close(a, v) {
        push(a, true, v);
        return nextNode[firstNode[a]] === lastNode[a];
    }

    function merge(a, b, va, vb) {
        push(a, true, va);
        push(b, false, vb);
        const last = lastNode[a], first = firstNode[b], next = nextNode[first];
        nextNode[last] = next; prevNode[next] = last;
        if (links) links.sides[last] = links.sides[first];
        lastNode[a] = lastNode[b];
    }

    function sort(n, minX, minY, maxX, maxY, whole) {
        const width = maxX - minX + 1, cells = width * (maxY - minY + 1);
        const exact = whole && cells <= 2 ** 32;
        const limit = exact ? cells - 1 : 0, mask = exact ? 255 : -1;
        COUNT.fill(0, 0, exact ? 4 * 256 : n);
        if (exact) {
            for (let i = 0; i < n; i++) {
                const key = (Y[i] - minY) * width + (X[i] - minX);
                KEY[i] = key;
                COUNT[key & 255]++;
                if (limit >>> 8) COUNT[256 + ((key >>> 8) & 255)]++;
                if (limit >>> 16) COUNT[512 + ((key >>> 16) & 255)]++;
                if (limit >>> 24) COUNT[768 + (key >>> 24)]++;
            }
        } else {
            const scale = (n - 1) / (maxY - minY);
            for (let i = 0; i < n; i++) {
                const row = (Y[i] - minY) * scale | 0;
                KEY[i] = row;
                COUNT[row]++;
            }
        }
        let idx = EVENT, dest = ORDER;
        for (let at = 0, base = 0; ; at += 8, base += 256) {
            const end = base + (exact ? Math.min(256, 1 + (limit >>> at)) : n);
            for (let i = base, sum = 0; i < end; i++) { const c = COUNT[i]; COUNT[i] = sum; sum += c; }
            for (let i = 0; i < n; i++) {
                const v = at ? idx[i] : i;
                dest[COUNT[base + ((KEY[v] >>> at) & mask)]++] = v;
            }
            if (!exact) break;
            if ((limit >>> at) < 256) return rankOrder(dest, n, ORDER, RANK, X, Y, true);
            const tmp = idx; idx = dest; dest = tmp;
        }
        refineOrder(ORDER, X, Y, n);
        rankOrder(ORDER, n, ORDER, RANK, X, Y, true);
    }

    function refineOrder(ORDER, X, Y, n) {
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

    function rankOrder(order, n, dest, rank, x, y, mark) {
        let nextX = NaN, nextY = NaN;
        for (let k = n - 1; k >= 0; k--) {
            const v = order[k], vx = x[v], vy = y[v];
            const same = vx === nextX && vy === nextY;
            rank[v] = k;
            if (same && !mark) return true;
            dest[k] = same ? v | 0x80000000 : v;
            nextX = vx; nextY = vy;
        }
        return false;
    }

    function endsHere(e, from, to, leftFence) {
        if (e >= leftFence) return false;
        const k = RANK[LO[e]];
        return k >= from && k < to;
    }

    function begin(l, e, p, v, nonzero, rep) {
        const q = LO[v], turn = (X[p] - X[v]) * (Y[q] - Y[v]) - (Y[p] - Y[v]) * (X[q] - X[v]);
        if (!turn) return false;
        const el = turn < 0 ? p : v, er = turn < 0 ? v : p;
        const inside = REGION[l] >= 0;
        if (nonzero && inside && sameDirection(l, el)) return false;
        LEFT[el] = l; RIGHT[el] = er;
        LEFT[er] = el; RIGHT[er] = e;
        RIGHT[l] = el; LEFT[e] = er;
        hints[place(v)] = el;
        const b = inside ? split(REGION[l], v, v) : newRegion(rep);
        const start = inside ? er : el, end = inside ? e : er;
        REGION[start] = b; REGION[end] = ~b;
        if (inside) REGION[el] = ~REGION[l];
        return true;
    }

    const sameDirection = (a, b) => (UP[a] === a) === (UP[b] === b);

    function point(from, to, leftFence, nonzero) {
        const v0 = ORDER[from] & 0x7fffffff;
        if (to === from + 2) {
            const end = (EVENT[from] & 3) === 3 ? from : from + 1;
            const start = end === from ? from + 1 : from;
            if ((EVENT[end] & 3) === 3 && (EVENT[start] & 3) === 0) {
                const v = ORDER[end] & 0x7fffffff, p = EVENT[end] >>> 2;
                const a = RIGHT[p] === v ? p : v, b = p ^ v ^ a;
                if (REGION[a] >= 0 && RIGHT[a] === b) {
                    const l = LEFT[a], r = RIGHT[b];
                    const w = ORDER[start] & 0x7fffffff, q = EVENT[start] >>> 2;
                    if (REGION[l] >= 0 || !(side(l, v) < 0 && side(r, v) > 0 && side(a, UP[b]) < 0)) return false;
                    if (!close(REGION[a], links ? v0 : v)) return false;
                    RIGHT[a] = RIGHT[b] = -1;
                    LEFT[a] = LEFT[b] = l;
                    return begin(l, r, q, w, nonzero, links ? v0 : w);
                }
            }
        }
        const starts = COUNT; // reuse a sort buffer
        let m = 0, t = 0, first = -1, last = -1;
        for (let k = from; k < to; k++) {
            const v = ORDER[k] & 0x7fffffff;
            for (let i = 0; i < 2; i++) {
                const e = i ? v : EVENT[k] >>> 2, other = UP[e] === v ? LO[e] : UP[e];
                if (RANK[other] >= from && RANK[other] < to) return false;
                if (LO[e] === v) { m++; first = e; continue; }
                let j = t++;
                while (j > 0) {
                    const turn = side(starts[j - 1], LO[e]);
                    if (turn < 0) break;
                    if (!(turn > 0)) return false;
                    starts[j] = starts[j - 1];
                    j--;
                }
                starts[j] = e;
            }
        }
        let l, r;
        if (m) {
            while (endsHere(LEFT[first], from, to, leftFence)) first = LEFT[first];
            l = LEFT[first];
            r = first;
            for (let i = 0; i < m; i++) {
                if (!endsHere(r, from, to, leftFence) || (REGION[r] ^ REGION[LEFT[r]]) >= 0) return false;
                if (i && !(side(last, UP[r]) < 0)) return false;
                if (i && REGION[r] < 0 && !close(REGION[last], links ? v0 : LO[last])) return false;
                last = r; r = RIGHT[r];
                RIGHT[last] = -1; LEFT[last] = l;
            }
            if (endsHere(r, from, to, leftFence) || !(side(l, v0) < 0 && side(r, v0) > 0)) return false;
        } else {
            r = locate(v0, leftFence);
            if (r < 0) return false;
            l = LEFT[r];
        }
        if (!t && REGION[l] >= 0) {
            merge(REGION[l], ~REGION[r], links ? v0 : LO[first], links ? v0 : LO[last]);
            REGION[r] = ~REGION[l];
        } else if (t && !m && REGION[l] >= 0) {
            REGION[r] = ~split(REGION[l], links ? v0 : UP[starts[0]], links ? v0 : UP[starts[t - 1]]);
        } else if (t && m) {
            if (REGION[l] >= 0) push(REGION[l], true, links ? v0 : UP[starts[0]]);
            if (REGION[r] < 0) push(~REGION[r], false, links ? v0 : UP[starts[t - 1]]);
        }
        let before = l;
        for (let j = 0; j < t; j++) {
            const s = starts[j];
            if (REGION[before] < 0) REGION[s] = j + 1 < t ? newRegion(links ? v0 : UP[s]) : ~REGION[r];
            else {
                if (nonzero && j + 1 < t && sameDirection(before, s)) return false;
                REGION[s] = ~REGION[before];
            }
            LEFT[s] = before; RIGHT[before] = s;
            before = s;
        }
        RIGHT[before] = r;
        LEFT[r] = before;
        hints[place(v0)] = before;
        return true;
    }

    function generalOrder(data, dim, n, order = null) {
        if (n > size) {
            size = Math.max(2 * size, n);
            ({X, Y, UP, LO, LEFT, RIGHT, REGION, ORDER, RANK, EVENT, firstNode, lastNode, pivot, vertex, prevNode, nextNode, KEY, COUNT} = scratch(size));
        }

        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        let whole = true;
        for (let v = 0, j = 0; v < n; v++, j += dim) {
            const x = data[j], y = data[j + 1];
            if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
            X[v] = x; Y[v] = y;
            minX = Math.min(minX, x); maxX = Math.max(maxX, x);
            minY = Math.min(minY, y); maxY = Math.max(maxY, y);
            whole &&= Number.isInteger(x) && Number.isInteger(y);
        }
        if (order) rankOrder(order, n, ORDER, RANK, X, Y, true);
        else sort(n, minX, minY, maxX, maxY, whole);
        places = Math.max(1, Math.sqrt(n) / 2 | 0);
        if (places > hints.length) hints = new Int32Array(2 * places);
        for (let i = 0; i < places; i++) hints[i] = size;
        hintMin = minX; hintScale = places / (maxX - minX + 1);
        return ORDER;
    }

    function general(data, holeIndices, dim, nonzero, adjacency = null, order = null) {
        links = adjacency;
        refine = !order && !adjacency;
        const n = data.length / dim, numHoles = holeIndices ? holeIndices.length : 0;
        if (!(n >= 3 && n <= 0x40000000) || n !== (n | 0)) return null; // EVENT reserves two bits for the incident edges
        if (!generalOrder(data, dim, n, order)) return null;
        if (!numHoles && X[0] === X[n - 1] && Y[0] === Y[n - 1]) return null;

        if (!buildEdges(n, holeIndices, numHoles, RANK, UP, LO, EVENT)) return null;
        const left = size, right = size + 1;
        LEFT[right] = left; RIGHT[left] = right;
        if (links) links.begin(n, 3 * n);
        numRegions = 0;
        nodes = 0;
        out = outputBuffer(n + 2 * numHoles - 2);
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
                const e = locate(v, left);
                if (e < 0 || !begin(LEFT[e], e, p, v, nonzero, v)) return null;
            } else if ((event & 3) === 3) {
                const pLeft = RIGHT[p] === v;
                if (!pLeft && RIGHT[v] !== p) return null;
                const el = pLeft ? p : v, er = pLeft ? v : p, l = LEFT[el], r = RIGHT[er], c = UP[p], d = UP[v];
                const along = (X[v] - X[c]) * (Y[v] - Y[d]) - (Y[v] - Y[c]) * (X[v] - X[d]);
                if (!(side(l, v) < 0 && side(r, v) > 0 && along)) return null;
                const a = REGION[el];
                if (a >= 0) {
                    if (!close(a, v)) return null;
                } else {
                    merge(~a, REGION[er], v, v);
                    REGION[r] = a;
                }
                RIGHT[l] = r; LEFT[r] = l;
                RIGHT[el] = RIGHT[er] = -1;
                LEFT[el] = LEFT[er] = l; // forward both to their left neighbour
                hints[place(v)] = l;
            } else {
                const up = v ^ ((v ^ p) & -prevEnds), down = v ^ p ^ up;
                const l = LEFT[up], r = RIGHT[up], region = REGION[up];
                LEFT[down] = l; RIGHT[down] = r; REGION[down] = region;
                RIGHT[l] = down; LEFT[r] = down;
                RIGHT[up] = -1; LEFT[up] = down;
                hints[place(v)] = down;
                push(region ^ (region >> 31), region < 0, v);
                if (!(side(l, v) < 0 && side(r, v) > 0)) return null;
            }
        }
        if (RIGHT[left] !== right) return null; // edges left active
        if (filled !== out.length) out.length = filled;
        return out;
    }

    return {planar, planarOrder, outputBuffer};
})();

// Exact event ordering for ambiguous crossings
function queue(before) {
    const items = [];
    function push(value) {
        let i = items.length;
        while (i > 0) {
            const parent = (i - 1) >> 1;
            if (!before(value, items[parent])) break;
            items[i] = items[parent];
            i = parent;
        }
        items[i] = value;
    }
    function pop() {
        const last = items.pop();
        if (!items.length) return;
        let i = 0;
        while (2 * i + 1 < items.length) {
            let j = 2 * i + 1;
            if (j + 1 < items.length && before(items[j + 1], items[j])) j++;
            if (!before(items[j], last)) break;
            items[i] = items[j];
            i = j;
        }
        items[i] = last;
    }
    return { items, push, pop };
}

const cross = ([x, y, w], [u, v, z]) => [y * z - w * v, w * u - x * z, x * v - y * u];
const side = ([a, b, c], [x, y, w]) => a * x + b * y + c * w;
const sign = (x) => x < 0n ? -1 : x > 0n ? 1 : 0;
const compare = ([x, y, w], [u, v, z]) => sign(y * z - v * w || x * z - u * w);

function rounded(a, b, scale, other = false) {
    if (!a) return 0;
    if (a < 0n) return -rounded(-a, b, scale, other);
    let e = a.toString(2).length - b.toString(2).length;
    if (e >= 0 ? a < (b << BigInt(e)) : (a << BigInt(-e)) < b) e--;
    const shift = Math.max(e - 52, -1074 - scale);
    if (shift < 0) a <<= BigInt(-shift);
    else b <<= BigInt(shift);
    let q = a / b;
    const twice = 2n * (a % b);
    const up = twice > b || (twice === b && (q & 1n) !== 0n);
    if (twice && up !== other) q++;
    return Number(q) * 2 ** (shift + scale);
}

function precise(x, y, n, order,
    top, bottom, prev, active,
    leaving, triangles, added,
    update
) {
    const bits = new DataView(new ArrayBuffer(8));
    let least = Infinity;
    for (let i = 0; i < n; i++) {
        least = Math.min(least, Math.abs(x[i]) || Infinity, Math.abs(y[i]) || Infinity);
    }
    bits.setFloat64(0, least);
    let scale = Math.max(1, (bits.getUint32(0) >>> 20) & 2047) - 1075;
    function integer(value) {
        if (!value) return 0n;
        bits.setFloat64(0, value);
        const high = bits.getUint32(0), exp = (high >>> 20) & 2047;
        const mantissa = ((high & 0xfffff) + (exp ? 0x100000 : 0)) * 2 ** 32 + bits.getUint32(4);
        return BigInt(value < 0 ? -mantissa : mantissa) << BigInt(Math.max(exp, 1) - 1075 - scale);
    }
    const points = new Array(n), lines = [];
    const row = new Set();
    const point = (i) => points[i] ??= [integer(x[i]), integer(y[i]), 1n];
    const line = (e) => lines[e] ??= cross(point(top[e]), point(bottom[e]));
    function direction(a, b) {
        const u = line(a), v = line(b);
        return sign(u[0] * v[1] - u[1] * v[0]);
    }
    function turn(a, b, c) {
        if (a < n && b < n && c < n) {
            if (a === c || b === c) return 0;
            const l = (x[b] - x[a]) * (y[c] - y[a]), r = (y[b] - y[a]) * (x[c] - x[a]);
            const det = l - r;
            if (Math.abs(det) > 1e-14 * (Math.abs(l) + Math.abs(r)) && Math.abs(det) >= 2 ** -1022) return Math.sign(det);
        }
        return sign(side(cross(point(a), point(b)), point(c)));
    }

    const { items: heap, push, pop } = queue((a, b) => compare(a, b) < 0);
    let length = 0;
    function schedule(i, rep) {
        if (i < 0 || i + 1 >= length) return;
        const a = active[i], b = active[i + 1];
        const u = bottom[a], v = bottom[b];
        const first = y[u] < y[v] || (y[u] === y[v] && x[u] < x[v]);
        if (first ? turn(top[b], v, u) >= 0 : turn(top[a], u, v) <= 0) return;
        const q = cross(line(a), line(b));
        if (q[2] <= 0n || compare(q, point(rep)) <= 0 ||
            compare(q, point(u)) >= 0 || compare(q, point(v)) >= 0) return;
        push(q);
    }

    let cursor = 0;
    while (cursor < order.length || heap.length) {
        const item = heap[0];
        const topY = item ? (item.height ??= rounded(item[1], item[2], scale)) : Infinity;
        const cmp = cursor === order.length ? 1 : y[order[cursor]] < topY ? -1 :
            y[order[cursor]] > topY ? 1 : compare(point(order[cursor]), item);
        let k = 0, rep = order[cursor];
        if (cmp <= 0) {
            while (cursor < order.length && x[order[cursor]] === x[rep] && y[order[cursor]] === y[rep]) {
                const v = order[cursor++];
                if (top[prev[v]] === v) leaving[k++] = prev[v];
                if (top[v] === v) leaving[k++] = v;
            }
        } else {
            const u = rounded(item[0], item[2], scale), v = topY;
            if (!added.length || added[added.length - 1] !== v) {
                row.clear();
                for (let j = cursor; j < order.length && y[order[j]] === v; j++) row.add(x[order[j]]);
                for (let j = cursor - 1; j >= 0 && y[order[j]] === v; j--) row.add(x[order[j]]);
            }
            if (row.has(u)) return false;
            row.add(u);
            rep = points.length;
            points.push(item);
            added.push(u, v);
        }
        if (cmp >= 0) do {pop();} while (heap.length && !compare(item, heap[0]));
        let lo = 0, hi = length;
        while (lo < hi) {
            const mid = (lo + hi) >> 1, e = active[mid];
            if (cmp > 0 ? side(line(e), item) < 0n : turn(top[e], bottom[e], rep) < 0) lo = mid + 1;
            else hi = mid;
        }
        while (hi < length) {
            const e = active[hi], v = bottom[e];
            if (cmp > 0 ? side(line(e), item) : turn(top[e], v, rep)) break;
            if (cmp > 0 || x[v] !== x[rep] || y[v] !== y[rep]) leaving[k++] = e;
            hi++;
        }
        if (cmp > 0 && hi - lo < 2) return false;
        if (k === 2) {
            const a = leaving[0], b = leaving[1];
            const swap = cmp > 0 || (top[a] === rep && top[b] === rep ?
                turn(rep, bottom[a], bottom[b]) > 0 : direction(a, b) > 0);
            if (swap) {leaving[0] = b;leaving[1] = a;}
        } else if (k > 2) {
            leaving.length = k;
            leaving.sort(direction);
        }
        if (!update(rep, lo, hi, k, turn)) return false;
        length += k - (hi - lo);
        schedule(lo - 1, rep);
        if (k) schedule(lo + k - 1, rep);
    }

    if (length) return false;
    const grid = scale, stored = [];
    for (const value of added) least = Math.min(least, Math.abs(value));
    bits.setFloat64(0, least);
    scale = Math.max(-1074, ((bits.getUint32(0) >>> 20) & 2047) - 1076);
    function output(i) {
        const j = 2 * (i - n);
        return stored[i] ??= [integer(i < n ? x[i] : added[j]), integer(i < n ? y[i] : added[j + 1]), 1n];
    }
    function inverted() {
        for (let i = 0; i < triangles.length; i += 3) {
            const a = triangles[i], b = triangles[i + 1], c = triangles[i + 2];
            if (a < n && b < n && c < n) continue;
            if (side(cross(output(a), output(b)), output(c)) <= 0n) return i;
        }
        return -1;
    }
    const first = inverted();
    if (first < 0) return true;
    for (let i = first; i < first + 3; i++) {
        const v = triangles[i];
        if (v < n) continue;
        const [a, b, w] = points[v], old = stored[v], j = 2 * (v - n);
        const u = rounded(a, w, grid, true), t = rounded(b, w, grid, true);
        for (let mask = 1; mask <= 3; mask++) {
            const px = mask & 1 ? u : added[j], py = mask & 2 ? t : added[j + 1];
            if (order.some(i => x[i] === px && y[i] === py) ||
                added.some((x, i) => !(i & 1) && x === px && added[i + 1] === py)) continue;
            stored[v] = [integer(px), integer(py), 1n];
            if (inverted() < 0) {
                added[j] = px;
                added[j + 1] = py;
                return true;
            }
        }
        stored[v] = old;
    }
    return false;
}

// When two edges become neighbors, the sweep checks for a crossing.
// The next event is the earliest queued crossing or input vertex.
// Edges meeting at one point share a vertex. A change in fill across
// an edge makes it part of the boundary
//
// An intersection can round slightly off its line. Each edge piece keeps
// the original endpoints for later orientation tests
const {crossing} = (() => {
    let retry = false;
    let X, Y, SPLIT;
    let PREV = new Int32Array(0), LO, TOP, ORDER, POS;
    let act, WIND, windOf, regionOf;
    const regLeft = [], regRight = [], regLast = [];
    const cv = [], cp = [], cn = [];
    let splits = 0; // serial number shared by all edge splits in this sweep
    let na = 0; // number of active edges
    let staleFrom = Infinity; // first slot whose cached POS may be stale
    let numRegions = 0;
    let numNodes = 0; // chain nodes allocated
    let nonzero = false; // fill rule of the current call
    let out = []; // triangles of the current call
    let filled = 0; // entries of `out` written so far
    const leaving = []; // edges leaving the current event, left to right

    const {items: heap, push, pop} = queue((a, b) => above(a.x, a.y, b.x, b.y));

    function grow(old) {
        const more = new Float64Array(2 * old.length);
        more.set(old);
        return more;
    }

    const above = (ax, ay, bx, by) => ay < by || (ay === by && ax < bx);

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

    function endOfRun(i, x, y) {
        while (i < na && side(act[i], x, y) === 0) i++;
        return i;
    }

    function openRegion(v) {
        const r = numRegions++, k = numNodes++;
        cv[k] = v;
        regLeft[r] = regRight[r] = regLast[r] = k;
        return r;
    }

    function bends(a, b, c) {
        const dx = X[b] - X[a], dy = Y[b] - Y[a];
        const turn = dx * (Y[c] - Y[b]) - dy * (X[c] - X[b]);
        if (turn === 0 && Math.abs(X[a] - X[c]) + Math.abs(Y[a] - Y[c]) < Number.EPSILON * (Math.abs(dx) + Math.abs(dy))) {
            return dx * (Y[c] - Y[a]) - dy * (X[c] - X[a]);
        }
        return turn;
    }

    function extend(r, right, v, turn) {
        const inward = right ? cp : cn, ends = right ? regRight : regLeft;
        const far = right ? regLeft[r] : regRight[r];
        let e = ends[r];
        while (e !== far) {
            const next = inward[e];
            const a = right ? cv[next] : v, c = right ? v : cv[next];
            const orientation = turn ? turn(a, cv[e], c) : bends(a, cv[e], c);
            if (!(orientation > 0)) break;
            out[filled++] = a;
            out[filled++] = cv[e];
            out[filled++] = c;
            e = next;
        }
        const k = e === ends[r] ? numNodes++ : ends[r];
        cv[k] = v;
        inward[k] = e;
        (right ? cn : cp)[e] = k;
        ends[r] = regLast[r] = k;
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
        if (!Number.isFinite(s)) retry = true;
        else if (s >= 0) noteCrossing(e, f, a, b, eFirst, s, px, py, leaving);
    }

    function noteCrossing(e, f, a, b, eFirst, s, px, py, leaving) {
        const first = eFirst ? a : b;
        if (s === 0) {
            if (leaving && X[TOP[e]] === X[TOP[f]] && Y[TOP[e]] === Y[TOP[f]] && leavesLeft(e, f)) return;
            return push({x: X[first], y: Y[first], a: e, b: f, stamp: splits});
        }
        if (leaving) return;
        const u = TOP[e], ax = X[u], ay = Y[u];
        const start = side(f, ax, ay), t = start / (start - side(f, X[a], Y[a]));
        const x = ax + t * (X[a] - ax), y = ay + t * (Y[a] - ay);
        if (above(px, py, x, y) && above(x, y, X[first], Y[first])) push({x, y, a: e, b: f, stamp: splits});
        else retry = true;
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

    function moveEdges(to, from) {
        if (from === na) return;
        act.copyWithin(to, from, na);
        staleFrom = Math.min(staleFrom, to);
    }

    const inside = (wind) => nonzero ? wind !== 0 : (wind & 1) !== 0;

    function splitRegion(a, v, turn) {
        const h = regLast[a], b = openRegion(cv[h]);
        if (h !== regRight[a]) {
            const next = cn[h], first = regLeft[b];
            cn[first] = next; cp[next] = first;
            regRight[b] = regRight[a];
            regRight[a] = h;
        }
        extend(a, true, v, turn);
        extend(b, false, v, turn);
        return b;
    }

    function extremum(v, starts) {
        const p = PREV[v], x = X[v], y = Y[v];
        const lo = starts ? findPos(x, y) : Math.min(POS[p], POS[v]);
        if (starts) {
            const left = lo ? act[lo - 1] : -1, wind = lo ? windOf[left] : 0;
            const turn = side(v, X[p], Y[p]);
            if (!turn || !Number.isFinite(turn) || (lo < na && side(act[lo], x, y) === 0)) return false;
            const a = turn < 0 ? v : p, b = a === v ? p : v;
            const middle = wind + WIND[a];
            if (nonzero && wind && middle) {
                moveEdges(lo + 2, lo);
                na += 2;
                act[lo] = a; act[lo + 1] = b;
                POS[a] = lo; POS[b] = lo + 1;
                windOf[a] = middle; windOf[b] = wind;
                regionOf[a] = regionOf[b] = regionOf[left];
            } else {
                leaving[0] = a; leaving[1] = b;
                if (!replaceRange(v, lo, lo, 2)) retry = true;
            }
        } else {
            if (lo + 1 >= na) return false;
            const a = act[lo], b = act[lo + 1];
            if (!((a === p && b === v) || (a === v && b === p))) return false;
            if (!replaceRange(v, lo, lo + 2, 0)) retry = true;
        }
        checkCrossing(lo - 1, x, y, false);
        if (starts) checkCrossing(lo + 1, x, y, false);
        return true;
    }

    function handlePoint(px, py, rep, start, end, lo, hi) {
        let k = 0;
        if (start === end && hi - lo === 2) {
            const a = act[lo], b = act[lo + 1], swap = +leavesLeft(b, a);
            SPLIT[a] = SPLIT[b] = ++splits;
            leaving[swap] = a; leaving[1 - swap] = b;
            k = 2;
        } else {
            for (let i = start; i < end; i++) {
                const v = ORDER[i];
                for (let j = 0; j < 2; j++) {
                    const e = j ? v : PREV[v];
                    if (TOP[e] === v) leaving[k++] = e;
                    else if (POS[e] < lo || POS[e] >= hi || act[POS[e]] !== e) return false;
                }
            }
            for (let j = lo; j < hi; j++) {
                const e = act[j], w = LO[e];
                if (X[w] === px && Y[w] === py) continue; // ends here
                const a = TOP[e], dx = X[w] - X[a], dy = Y[w] - Y[a];
                const bound = 16 * Number.EPSILON * ((Math.abs(px) + Math.abs(X[a])) * Math.abs(dy) +
                    (Math.abs(py) + Math.abs(Y[a])) * Math.abs(dx));
                if (!(Math.abs(side(e, px, py)) <= bound)) return false;
                SPLIT[e] = ++splits;
                leaving[k++] = e;
            }
            for (let i = 1; i < k; i++) {
                const e = leaving[i];
                let j = i - 1;
                while (j >= 0 && leavesLeft(e, leaving[j])) { leaving[j + 1] = leaving[j]; j--; }
                leaving[j + 1] = e;
            }
        }
        if (!replaceRange(rep, lo, hi, k)) return false;

        checkCrossing(lo - 1, px, py, false);
        for (let i = lo; i < lo + k - 1; i++) checkCrossing(i, px, py, true);
        if (k > 0) checkCrossing(lo + k - 1, px, py, false);
        return true;
    }

    function replaceRange(rep, lo, hi, k, turn) {
        const m = hi - lo;
        const windLeft = lo > 0 ? windOf[act[lo - 1]] : 0, windRight = hi > 0 ? windOf[act[hi - 1]] : 0;
        const left = lo ? regionOf[act[lo - 1]] : -1;
        let right = left, arrived = false;
        if (left < 0 || left !== regionOf[act[hi - 1]]) for (let i = lo; i < hi; i++) {
            const next = regionOf[act[i]];
            if (next === right) continue;
            if (right >= 0) {
                extend(right, true, rep, turn);
                if (arrived && cn[regLeft[right]] !== regRight[right]) return false;
            }
            right = next;
            arrived = true;
        }
        if (arrived && right >= 0) extend(right, false, rep, turn);

        let wind = windLeft, empty = -1;
        for (let i = 0; i < k; i++) {
            const e = leaving[i];
            wind += WIND[e];
            windOf[e] = wind;
            if (!inside(wind)) empty = i;
        }
        if (wind !== windRight) return false;
        const oldRight = right;
        if (left >= 0 && arrived !== (empty >= 0)) {
            if (!arrived) right = splitRegion(left, rep, turn);
            else {
                const a = regRight[left], b = cn[regLeft[right]];
                cn[a] = b; cp[b] = a;
                regRight[left] = regRight[right]; regLast[left] = a;
                right = left;
            }
        }
        if (k !== m) moveEdges(lo + k, hi);
        na += k - m;
        let region = left;
        for (let i = 0; i < k; i++) {
            const e = leaving[i];
            if (i > empty) region = right;
            else if (!inside(windOf[e])) region = -1;
            else if (region < 0) region = openRegion(rep);
            act[lo + i] = e;
            POS[e] = lo + i;
            regionOf[e] = region;
        }
        if (oldRight !== right) {
            for (let i = lo + k; i < na && regionOf[act[i]] === oldRight; i++) regionOf[act[i]] = right;
        }
        return true;
    }

    function crossing(data, holeIndices, dim = 2, rule = 'nonzero', order = null) {
        const n = data.length / dim | 0;
        retry = false;
        nonzero = rule === 'nonzero';
        if (n < 3 || n * dim !== data.length) return null;
        if (n > PREV.length) {
            const size = Math.max(n, 2 * PREV.length), ints = () => new Int32Array(size);
            PREV = ints(); LO = ints(); TOP = ints(); ORDER = ints(); POS = ints();
            act = ints(); windOf = ints(); regionOf = ints();
            WIND = new Int8Array(size); SPLIT = new Float64Array(size);
            X = new Float64Array(size); Y = new Float64Array(size);
        }

        const numHoles = holeIndices ? holeIndices.length : 0;
        if (!Number.isInteger(numHoles) || numHoles < 0) return null;
        PREV.fill(-1, 0, n);
        for (let h = 0, from = 0; h <= numHoles; h++) {
            const to = h < numHoles ? holeIndices[h] : n;
            if (!Number.isInteger(to) || to < from || to > n) return null;
            let last = from;
            for (let i = from, j = from * dim; i < to; i++, j += dim) {
                const x = data[j], y = data[j + 1];
                if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
                X[i] = x; Y[i] = y;
                if (x === X[last] && y === Y[last]) continue;
                PREV[i] = last;
                last = i;
            }
            if (last !== from && X[from] === X[last] && Y[from] === Y[last]) {
                const closing = last;
                last = PREV[last];
                PREV[closing] = -1;
            }
            if (PREV[last] === from) PREV[last] = -1;
            else if (last !== from) PREV[from] = last;
            from = to;
        }

        if (!order || order.length < n) return null;
        POS.fill(0, 0, n);
        SPLIT.fill(0, 0, n);
        let m = 0;
        splits = 0;
        for (let k = 0; k < n; k++) {
            const v = order[k] & 0x7fffffff, p = PREV[v];
            if (p < 0) continue;
            ORDER[m++] = v;
            const down = POS[p], swap = (p ^ v) & -down;
            POS[v] = 1;
            TOP[p] = v ^ swap; LO[p] = p ^ swap;
            WIND[p] = 2 * down - 1;
        }

        staleFrom = Infinity;
        na = 0; numRegions = 0; numNodes = 0;
        out = outputBuffer(m + 2 * numHoles);
        filled = 0;
        const added = [];
        heap.length = 0;

        let k = 0, lastX = NaN, lastY = NaN;
        while (!retry && (k < m || heap.length > 0)) {
            const next = heap.length ? heap[0] : null, v = ORDER[k];
            const queued = next && (k >= m || above(next.x, next.y, X[v], Y[v]));
            const px = queued ? next.x : X[v], py = queued ? next.y : Y[v];
            simple: if (!next || above(px, py, next.x, next.y)) {
                if (k + 1 < m && X[ORDER[k + 1]] === px && Y[ORDER[k + 1]] === py) break simple;
                const p = PREV[v], starts = TOP[p] === v;
                if (starts === (TOP[v] === v)) {
                    if (!extremum(v, starts)) break simple;
                } else {
                    const up = starts ? v : p, down = starts ? p : v, at = POS[up];
                    if (at >= na || act[at] !== up) break simple;
                    const left = at ? regionOf[act[at - 1]] : -1, right = regionOf[up];
                    windOf[down] = windOf[up]; regionOf[down] = right;
                    act[at] = down; POS[down] = at;
                    if (left !== right) extend(left >= 0 ? left : right, left >= 0, v);
                    checkCrossing(at - 1, px, py, false);
                    checkCrossing(at, px, py, false);
                }
                lastX = px; lastY = py;
                k++;
                continue;
            }

            if (staleFrom < na) {
                for (let i = staleFrom; i < na; i++) POS[act[i]] = i;
                staleFrom = Infinity;
                continue;
            }

            const start = k;
            while (k < m && X[ORDER[k]] === px && Y[ORDER[k]] === py) k++;
            let lo = na, hi = -1;
            if (k > start) {
                const e = TOP[PREV[v]] === v ? v : PREV[v], i = POS[e];
                if (TOP[e] !== v && i < na && act[i] === e) {
                    lo = i; hi = i + 1;
                    while (lo > 0 && side(act[lo - 1], px, py) === 0) lo--;
                } else lo = hi = findPos(px, py);
                hi = endOfRun(hi, px, py);
            }
            while (heap.length > 0 && heap[0].x === px && heap[0].y === py) {
                const {a: e, b: f, stamp} = heap[0], i = POS[e];
                pop();
                if (SPLIT[e] > stamp || SPLIT[f] > stamp || i + 1 >= na || act[i] !== e || act[i + 1] !== f) continue;
                if (hi < 0 && ((i > 0 && !clearSide(act[i - 1], px, py, -1)) ||
                    (i + 2 < na && !clearSide(act[i + 2], px, py, 1)))) {
                    const first = findPos(px, py), end = endOfRun(first, px, py);
                    if (first < end) { lo = first; hi = end; }
                }
                lo = Math.min(lo, i); hi = Math.max(hi, i + 2);
                if (leavesLeft(f, e) || leavesLeft(e, f)) {
                    while (lo > 0 && concurrent(e, f, act[lo - 1])) lo--;
                    while (hi < na && concurrent(e, f, act[hi])) hi++;
                }
            }
            if (hi < 0) continue;
            if (hi > lo) {
                while (lo > 0 && sameLine(act[lo - 1], act[lo])) lo--;
                while (hi < na && sameLine(act[hi - 1], act[hi])) hi++;
            }

            let rep;
            if (k === start) {
                if (px === lastX && py === lastY) { retry = true; break; }
                if (added.length > n * (n - 1)) return null;
                rep = n + added.length / 2;
                if (rep === X.length) { X = grow(X); Y = grow(Y); }
                X[rep] = px; Y[rep] = py;
                added.push(px, py);
            } else rep = v;
            lastX = px; lastY = py;
            if (!handlePoint(px, py, rep, start, k, lo, hi)) { retry = true; break; }
        }
        if (retry) {
            na = numNodes = numRegions = filled = 0;
            added.length = out.length = 0;
            if (!precise(X, Y, n, ORDER.subarray(0, m), TOP, LO, PREV, act, leaving, out, added, replaceRange)) return null;
        }
        if (na !== 0) return null;
        if (out.length !== filled) out.length = filled;

        if (added.length === 0) return {triangles: out, vertices: data};

        const vertices = new Float64Array(data.length + added.length / 2 * dim);
        vertices.set(data);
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
    cutRow(start, end, step, filled, incoming = -1) {
        const right = step > 0;
        let edge = filled - 3 * (start - end) * step;
        for (let i = start; i !== end; i -= step) {
            incoming = this.cut(right ? i - 2 : i + 1, right, edge, incoming);
            edge += 3;
        }
        this.sides[right ? end - 1 : end] = incoming;
    },
    split() {
        pending[splits] = -1;
        return -(splits++ + 2);
    },
    cut(slot, right, edge, incoming = -1) {
        attach(this.sides[slot], right ? edge : edge + 1);
        attach(incoming, right ? edge + 1 : edge);
        return edge + 2;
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
    const t = planar(data, holeIndices, dim, rule === 'nonzero', adjacency);
    if (t && legalize(t, data, dim, grid, false)) return {triangles: t, vertices: data};

    const order = planarOrder(n);
    const result = crossing(data, holeIndices, dim, rule, order);
    if (!result) return null;
    const {triangles, vertices} = result;
    if (!triangles.length) return result;
    return rebuild(triangles, vertices.length / dim) && legalize(triangles, vertices, dim, smallGrid(vertices, dim), true) ? result : null;
}

export default cdt;
