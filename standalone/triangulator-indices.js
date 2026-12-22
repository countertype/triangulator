// triangulator 0.0.10 · Index-only triangulation
// https://github.com/countertype/triangulator
// Generated from js/src by js/scripts/build-single.mjs
// MIT license (see LICENSE). Copyright (c) 2026 Countertype LLC
//
//     import triangulateIndices from './triangulator-indices.js';
//     const indices = triangulateIndices([0, 0, 4, 0, 4, 4, 0, 4]);

// A single contour can admit a fan, or two fans separated by a diagonal.
// With strict turns of one sign, one run of rising edges establishes
// convexity. A fan from an inward corner must span less than one turn
const CACHE_LIMIT = 128;
const SHORT_LIMIT = 16;
const patterns = [];

function fan(data, dim, ccw = false) {
    const end = data.length, n = end / dim;

    if (n === 3) {
        const x = data[0], y = data[1];
        const t = (data[dim] - x) * (data[2 * dim + 1] - y) - (data[dim + 1] - y) * (data[2 * dim] - x);
        if (!t || !Number.isFinite(t)) return null;
        return ccw && t < 0 ? [0, 2, 1] : [0, 1, 2];
    }
    if (n === 4) {
        const x0 = data[0], y0 = data[1], x1 = data[dim], y1 = data[dim + 1];
        const x2 = data[2 * dim], y2 = data[2 * dim + 1], x3 = data[3 * dim], y3 = data[3 * dim + 1];
        const t0 = (x0 - x3) * (y1 - y0) - (y0 - y3) * (x1 - x0), t1 = (x1 - x0) * (y2 - y1) - (y1 - y0) * (x2 - x1);
        const t2 = (x2 - x1) * (y3 - y2) - (y2 - y1) * (x3 - x2), t3 = (x3 - x2) * (y0 - y3) - (y3 - y2) * (x0 - x3);
        const lefts = (t0 > 0 ? 1 : 0) + (t1 > 0 ? 1 : 0) + (t2 > 0 ? 1 : 0) + (t3 > 0 ? 1 : 0);
        const rights = (t0 < 0 ? 1 : 0) + (t1 < 0 ? 1 : 0) + (t2 < 0 ? 1 : 0) + (t3 < 0 ? 1 : 0);
        if (lefts + rights !== 4 || lefts === 2) return null;
        if (ccw && !(Number.isFinite(t0) && Number.isFinite(t1) && Number.isFinite(t2) && Number.isFinite(t3))) return null;
        let v;
        if (lefts === 4 || rights === 4) {
            const a = x2 - x0, b = y2 - y0, c = x3 - x1, d = y3 - y1;
            v = a * a + b * b <= c * c + d * d ? 0 : 1;
        } else {
            const positive = lefts === 1;
            v = (t0 > 0) === positive ? 0 : (t1 > 0) === positive ? 1 : (t2 > 0) === positive ? 2 : 3;
        }
        const step = ccw && rights > lefts ? 3 : 1;
        const next = (v + step) & 3, opposite = v ^ 2;
        return [v, next, opposite, v, opposite, next ^ 2];
    }

    if (!Number.isInteger(n) || n < 5) return null;

    const long = n > SHORT_LIMIT;
    let left = 0, right = 0, lastLeft = 0, lastRight = 0;

    let ax = data[end - 2 * dim], ay = data[end - 2 * dim + 1], bx = data[end - dim], by = data[end - dim + 1];
    let area = 0, bits = 0, bit = 1, rising = +(by > ay), peaks = 0;
    for (let j = 0; j < end; j += dim) {
        const cx = data[j], cy = data[j + 1];
        const turn = (bx - ax) * (cy - by) - (by - ay) * (cx - bx);
        if (!turn || !Number.isFinite(turn)) return null;
        const up = +(cy > by);
        peaks += rising & (up ^ 1);
        rising = up;
        if (long) {
            if (turn > 0) { left++; lastLeft = j; } else { right++; lastRight = j; }
            if (left > 1 && right > 1) return null;
        } else {
            bits |= -(turn < 0) & bit;
            bit <<= 1;
        }
        area += bx * cy - cx * by;
        ax = bx; ay = by; bx = cx; by = cy;
    }
    if (!area || !Number.isFinite(area)) return null;

    if (long) {
        const against = area > 0 ? right : left;
        if (!against) return peaks === 1 ? convexPattern(n, ccw && area < 0) : null;
        if (against > 1) return null;
        const j = area > 0 ? lastRight : lastLeft;
        return arc(data, dim, n, area, !ccw || area > 0, j ? j / dim - 1 : n - 1);
    }

    const all = (1 << n) - 1;
    bits = (bits >>> 1) | ((bits & 1) << (n - 1));
    const reflex = area > 0 ? bits : bits ^ all;

    if (!reflex) return peaks === 1 ? convexPattern(n, ccw && area < 0) : null;

    const second = reflex & (reflex - 1);
    if (!second) return arc(data, dim, n, area, !ccw || area > 0, 31 - Math.clz32(reflex));
    if (n < 7) return null;

    const third = second & (second - 1);
    const fourth = third & (third - 1);
    if (fourth & (fourth - 1)) return null;

    const span = n >> 1, count = fourth ? 2 : n & 1 ? n : span, sign = Math.sign(area);
    for (let i = 0; i < count; i++) {
        const j = i + span < n ? i + span : i + span - n;
        const a = fourth ? 31 - Math.clz32(i ? second ^ third : reflex ^ second) : Math.min(i, j);
        const b = fourth ? 31 - Math.clz32(i ? fourth : third ^ fourth) : Math.max(i, j);
        const inner = reflex & ((1 << b) - (2 << a));
        const outer = reflex & ~((2 << b) - (1 << a));
        if ((inner & (inner - 1)) | (outer & (outer - 1))) continue;
        if (!separates(data, dim, a, b, sign)) continue;
        const indices = new Array(3 * (n - 2));
        if (arc(data, dim, n, sign, sign > 0, a, b, inner, reflex, indices, 0) &&
            arc(data, dim, n, sign, sign > 0, b, a, outer, reflex, indices, 3 * (b - a - 1))) return indices;
    }
    return null;
}

function arc(data, dim, n, sign, forward, a, b = -1, inner = 0, reflex = 0, indices = new Array(3 * (n - 2)), k = 0) {
    const single = b < 0;
    const endpoint = single || (reflex & (1 << a)) || !(reflex & (1 << b)) ? a : b;
    const v = inner ? 31 - Math.clz32(inner) : endpoint;
    const x = data[v * dim], y = data[v * dim + 1];
    let i = v === b ? a : v + 1 === n ? 0 : v + 1;
    const fx = data[i * dim] - x, fy = data[i * dim + 1] - y;
    let px = fx, py = fy, prevSq = fx * fx + fy * fy, pastHalf = 0;
    for (;;) {
        const j = i === b ? a : i + 1 === n ? 0 : i + 1;
        if (j === v) return indices;
        const qx = data[j * dim] - x, qy = data[j * dim + 1] - y;
        const sq = qx * qx + qy * qy;
        const round = (fx * qy - fy * qx) * sign;
        if (!((px * qy - py * qx) * sign > (single ? 0 : (prevSq + sq) / 128)) || (pastHalf & +(round >= 0))) return null;
        pastHalf |= +(round <= 0);
        indices[k++] = v;
        indices[k++] = forward ? i : j;
        indices[k++] = forward ? j : i;
        px = qx; py = qy; prevSq = sq; i = j;
    }
}

function separates(data, dim, a, b, sign) {
    const x = data[a * dim], y = data[a * dim + 1];
    const dx = (data[b * dim] - x) * sign, dy = (data[b * dim + 1] - y) * sign;
    for (let i = 0; i < data.length; i += dim) {
        if (i === a * dim || i === b * dim) continue;
        const u = (data[i] - x) * dy, v = (data[i + 1] - y) * dx;
        if (!(a * dim < i && i < b * dim ? u > v : u < v)) return false;
    }
    return true;
}

function convexPattern(n, reverse) {
    const triangles = [];
    if (!reverse) {
        if (n === 5) return [0, 1, 2, 2, 3, 4, 0, 2, 4];
        if (n === 6) return [0, 1, 2, 2, 3, 4, 4, 5, 0, 0, 2, 4];
        if (n === 7) return [0, 1, 2, 2, 3, 4, 4, 5, 6, 0, 2, 4, 4, 6, 0];
        if (n === 8) return [0, 1, 2, 2, 3, 4, 4, 5, 6, 6, 7, 0, 0, 2, 4, 4, 6, 0];
    }
    const key = reverse ? n + CACHE_LIMIT : n;
    if (n <= CACHE_LIMIT && patterns[key]) return patterns[key].slice();

    for (let step = 1; 2 * step < n; step *= 2) {
        for (let a = 0; a + step < n; a += 2 * step) {
            const c = a + 2 * step < n ? a + 2 * step : 0;
            if (reverse) triangles.push(a, c, a + step);
            else triangles.push(a, a + step, c);
        }
    }
    if (n <= CACHE_LIMIT) patterns[key] = triangles.slice();
    return triangles;
}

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

    function planar(data, holes, dim, nonzero) {
        return (data.length <= SIZE * dim ? fixed : general)(data, holes, dim, nonzero);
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

        function push(r, right, v) {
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
            push(b, false, v);
            rHi[a] = last + 1;
            push(a, true, v);
            return b;
        }

        function merge(a, b, v) {
            push(a, true, v);
            push(b, false, v);
            const from = rLo[b] + 1, moved = rHi[b] - from;
            const hi = rHi[a];
            for (let i = 0; i < moved; i++) chains[hi + i] = chains[from + i];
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

        function fixed(data, holeIndices, dim, nonzero) {
            const n = data.length / dim, numHoles = holeIndices ? holeIndices.length : 0;
            if (!(n >= 3 && n <= SIZE) || n !== (n | 0)) return null;

            const shared = orderSmall(data, dim, n);
            if (shared === null) return null;
            if (shared) return general(data, holeIndices, dim, nonzero, ORDER);

            if (!buildEdges(n, holeIndices, numHoles, RANK, UP, LO, EVENTS)) return null;
            const left = SIZE, right = SIZE + 1;
            LEFT[right] = left; RIGHT[left] = right;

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

    function push(r, right, v) {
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
    }

    function split(a, vLeft, vRight) {
        const last = pivot[a], hi = lastNode[a];
        const b = newRegion(vertex[last]), first = firstNode[b];
        if (last !== hi) {
            const next = nextNode[last];
            nextNode[first] = next; prevNode[next] = first; lastNode[b] = hi;
        }
        lastNode[a] = last;
        push(b, false, vRight);
        push(a, true, vLeft);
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
                    if (!close(REGION[a], v)) return false;
                    RIGHT[a] = RIGHT[b] = -1;
                    LEFT[a] = LEFT[b] = l;
                    return begin(l, r, q, w, nonzero, w);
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
                if (i && REGION[r] < 0 && !close(REGION[last], LO[last])) return false;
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
            merge(REGION[l], ~REGION[r], LO[first], LO[last]);
            REGION[r] = ~REGION[l];
        } else if (t && !m && REGION[l] >= 0) {
            REGION[r] = ~split(REGION[l], UP[starts[0]], UP[starts[t - 1]]);
        } else if (t && m) {
            if (REGION[l] >= 0) push(REGION[l], true, UP[starts[0]]);
            if (REGION[r] < 0) push(~REGION[r], false, UP[starts[t - 1]]);
        }
        let before = l;
        for (let j = 0; j < t; j++) {
            const s = starts[j];
            if (REGION[before] < 0) REGION[s] = j + 1 < t ? newRegion(UP[s]) : ~REGION[r];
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

    function general(data, holeIndices, dim, nonzero, order = null) {
        refine = !order;
        const n = data.length / dim, numHoles = holeIndices ? holeIndices.length : 0;
        if (!(n >= 3 && n <= 0x40000000) || n !== (n | 0)) return null; // EVENT reserves two bits for the incident edges
        if (!generalOrder(data, dim, n, order)) return null;
        if (!numHoles && X[0] === X[n - 1] && Y[0] === Y[n - 1]) return null;

        if (!buildEdges(n, holeIndices, numHoles, RANK, UP, LO, EVENT)) return null;
        const left = size, right = size + 1;
        LEFT[right] = left; RIGHT[left] = right;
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

/**
 * Triangulate a simple outline and its holes using only input vertices.
 * Contours close automatically. Either winding is accepted.
 *
 * @param {ArrayLike<number>} data Flat coordinates with finite x and y first
 * @param {ArrayLike<number> | null} [holeIndices] First vertex of each hole
 * @param {number} [dim=2] Coordinates per vertex
 * @returns {number[] | null} Counterclockwise triples, or null if the planar sweep declines
 */
export function triangulateIndices(data, holeIndices, dim = 2) {
    if (dim !== 2 && (!Number.isInteger(dim) || dim < 2)) return null;
    const n = data.length / dim;
    if (!Number.isInteger(n) || n < 3 || n > 0x40000000) return null;
    if (!holeIndices || holeIndices.length === 0) {
        const triangles = fan(data, dim, true);
        if (triangles) return triangles;
    } else if (!Number.isInteger(holeIndices.length) || holeIndices.length < 0) return null;
    // Every boundary toggles the fill, regardless of contour direction.
    return planar(data, holeIndices, dim, false);
}

export default triangulateIndices;
