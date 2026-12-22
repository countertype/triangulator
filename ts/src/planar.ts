import type {Adjacency, NumericArray} from './types.js';
// In (y,x) order a vertex starts two edges, ends two or replaces one.
// Active edges form a doubly linked list between vertical fences. Every
// filled gap owns a chain of unfinished corners, cut from either end.
//
// Accept only if each vertex lies strictly between its outer neighbors,
// incident edges do not overlap and filled gaps alternate with empty ones.
// For nonzero fill the two boundaries must cancel. Otherwise crossing
// reuses the sorted order and handles intersections or interior edges.
// Equal coordinates form one event in point(). See docs/README.md for details.
//
// The active list can take quadratic time to walk. Scratch is shared
// between calls, so let each call finish before starting another.

// Each caller owns its output. Only the zero-filled template is shared.
const zeros: number[] = [];
export function outputBuffer(count: number) {
    const n = 3 * count;
    while (zeros.length < n) zeros.push(0);
    return zeros.slice(0, n);
}

// The fixed arrays stay in their own scope when general storage grows.
export const SIZE = 128;
const {fixed, fixedOrder, orderSmall} = fixedWorkspace();

export default function planar(data: NumericArray, holes: NumericArray | null | undefined, dim: number, nonzero: boolean, adjacency: Adjacency | null = null) {
    return (data.length <= SIZE * dim ? fixed : general)(data, holes, dim, nonzero, adjacency);
}

// Even when a shared point needs the general loop, the original order
// remains available for the crossing sweep
export const planarOrder = (n: number) => n <= SIZE ? fixedOrder : ORDER;

// Each contour edge has the ID of its first input vertex. Two extra
// edges stand at the sides of the sweep. Set up their four endpoints once.
// A left boundary stores its region r, its matching right boundary ~r.
// Each region consumes two starting edges, so the sign bit is free.
// Removed edges have RIGHT = -1 and forward stale search hints via LEFT.
function edgeStorage(size: number) {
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

// Each event records the preceding contour edge and two end flags.
// ORDER already carries the current vertex in both workspaces.
function buildEdges(n: number, holeIndices: NumericArray | null | undefined, numHoles: number,
    RANK: Int32Array, UP: Int32Array, LO: Int32Array, EVENT: Int32Array) {
    for (let h = 0, first = 0; h <= numHoles; h++) {
        const end = h < numHoles ? holeIndices![h] : n; // the contour is vertices first..end-1
        if (!Number.isInteger(end) || end > n || end < first + 3) return false;
        let p = end - 1, rank = RANK[first], prevEnds = RANK[p] < rank ? 1 : 0;
        for (let e = first; e < end; e++) {
            const f = e + 1 < end ? e + 1 : first;
            const next = RANK[f], mask = (next - rank) >> 31;
            // Exchange endpoints only when the next vertex precedes e.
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
    // A start can add at most three chain entries across both children (two
    // endpoints and a duplicated pivot). A merge keeps one copy of its point.
    // Over n vertices this bounds live entries by 3n. The left end can move
    // left at most n times. A fixed row per region therefore needs 4n + slack
    const STRIDE = 4 * SIZE + 4;
    const {X, Y, UP, LO, LEFT, RIGHT, REGION} = edgeStorage(SIZE);
    const ORDER = new Int32Array(SIZE); // vertices in sweep order
    const RANK = new Int32Array(SIZE); // inverse of ORDER
    const EVENTS = new Int32Array(SIZE);
    // Sorting and event dispatch never overlap. Borrow the event words for keys
    const heights = new Float32Array(EVENTS.buffer);
    const views: Int32Array[] = [];
    // Per region. The chain is chains[rLo..rHi), left to right, inside its fixed row. rLast is
    // the index of the most recently added vertex, which a split connects to
    const rLo = new Int32Array(SIZE + 2);
    const rHi = new Int32Array(SIZE + 2);
    const rLast = new Int32Array(SIZE + 2);
    const chains = new Uint8Array(STRIDE * (SIZE / 2));

    let numRegions = 0;
    let links: Adjacency | null = null;
    let out: number[];
    let filled = 0; // entries of `out` written so far

    /** Which side of edge e vertex v is on: < 0 if e passes left of v, > 0 if right, 0 if through it */
    function side(e: number, v: number) {
        const a = UP[e], b = LO[e];
        return (X[b] - X[a]) * (Y[v] - Y[a]) - (Y[b] - Y[a]) * (X[v] - X[a]);
    }

    /** Scan from the left fence. A vertex on an active edge requires the full sweep */
    function locate(v: number, leftFence: number) {
        let l = leftFence, e = RIGHT[l], s = side(e, v);
        while (s < 0) { l = e; e = RIGHT[e]; s = side(e, v); }
        return s > 0 ? l : -1;
    }

    /**
     * Append or prepend v. Walk inward over the corners it cuts off, writing v
     * only once at its final position. Keep collinear vertices on the chain so a
     * later triangle cannot span a vertex used by its neighbor
     */
    function push(r: number, right: boolean, v: number, incoming?: number) {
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

    // Opening an empty gap needs only a new row. Keep the chain
    // transfer in split separate from this common case.
    function open(v: number) {
        const r = numRegions++, start = r * STRIDE + SIZE;
        chains[start] = v;
        rLo[r] = rLast[r] = start; rHi[r] = start + 1;
        return r;
    }

    // Both rows need the pivot before either push can replace it
    function split(a: number, v: number) {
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

    // The two rows meet at v. Keep one copy when joining them
    function merge(a: number, b: number, v: number) {
        push(a, true, v);
        push(b, false, v);
        const from = rLo[b] + 1, moved = rHi[b] - from;
        const hi = rHi[a];
        for (let i = 0; i < moved; i++) chains[hi + i] = chains[from + i];
        if (links) links.sides.copyWithin(hi - 1, from - 1, rHi[b] - 1);
        rHi[a] = hi + moved; rLast[a] = hi - 1;
    }

    // A 32-bit key can hold a signed 13-bit y offset, an unsigned 12-bit
    // x offset and the 7-bit vertex index. Check the decoded coordinates
    // against the input so even a tiny fractional part forces the fallback
    function orderSmall(data: NumericArray, dim: number, n: number) {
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
            // A relative height retains more useful bits for translated rings.
            // Subtracting the same origin preserves order, including rounded ties
            for (let v = 0; v < n; v++) {
                if (!Number.isFinite(X[v]) || !Number.isFinite(Y[v])) return null;
                heights[v] = (Y[v] - Y[0]) + 0; // normalize signed zero
                const bits = EVENTS[v];
                EVENTS[v] = ((bits ^ ((bits >> 31) & 0x7fffffff)) & ~127) | v;
            }
        }
        const keys = views[n] ??= EVENTS.subarray(0, n);
        keys.sort();

        // Equal integer keys are duplicate vertices. Equal height prefixes
        // may only be close, so refine those ties at full precision.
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

    function fixed(data: NumericArray, holeIndices: NumericArray | null | undefined, dim: number, nonzero: boolean, adjacency: Adjacency | null = null): number[] | null {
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
            // The two end bits give 0 for a start, 3 for an end and 1 or 2
            // for a regular vertex, identifying the edge that continues
            const event = EVENTS[k], v = ORDER[k], p = event >>> 2, kind = event & 3;
            if (kind === 0) {
                // Start vertex, between active edges l and e. The turn at v decides which of its edges is the
                // left one (el). A zero turn means the two edges overlap
                const l = locate(v, left);
                if (l < 0) return null;
                const e = RIGHT[l], q = LO[v];
                const turn = (X[p] - X[v]) * (Y[q] - Y[v]) - (Y[p] - Y[v]) * (X[q] - X[v]);
                if (!turn) return null;
                const el = turn < 0 ? p : v, er = turn < 0 ? v : p;
                const inside = REGION[l] >= 0;
                // A split must cancel the entering boundary's winding.
                if (nonzero && inside && (UP[l] === l) === (UP[el] === el)) return null;
                LEFT[el] = l; RIGHT[el] = er;
                LEFT[er] = el; RIGHT[er] = e;
                RIGHT[l] = el; LEFT[e] = er;
                const b = inside ? split(REGION[l], v) : open(v);
                const start = inside ? er : el, end = inside ? e : er;
                REGION[start] = b; REGION[end] = ~b;
                if (inside) REGION[el] = ~REGION[l];
            } else if (kind === 3) {
                // End vertex. Its two edges must be adjacent in the active list (el left of er) and must not
                // be collinear; v must lie strictly between their outer neighbours l and r
                const pLeft = RIGHT[p] === v;
                if (!pLeft && RIGHT[v] !== p) return null;
                const el = pLeft ? p : v, er = pLeft ? v : p, l = LEFT[el], r = RIGHT[er], c = UP[p], d = UP[v];
                const along = (X[v] - X[c]) * (Y[v] - Y[d]) - (Y[v] - Y[c]) * (X[v] - X[d]);
                if (!(side(l, v) < 0 && side(r, v) > 0 && along)) return null;
                const a = REGION[el];
                if (a >= 0) {
                    // el is a left boundary: the region between el and er closes
                    push(a, true, v);
                    if (rHi[a] - rLo[a] !== 2) return null;
                } else {
                    // the interval between them is outside: the regions on either side merge
                    merge(~a, REGION[er], v);
                    REGION[r] = a;
                }
                RIGHT[l] = r; LEFT[r] = l;
            } else {
                // Regular vertex: `down` replaces `up` in the active list and inherits its region. v must lie
                // strictly between its neighbours l and r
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

    return {fixed, fixedOrder: ORDER, orderSmall};
}

// General events can involve multiple contours and chains of arbitrary length
let size = SIZE;
let {X, Y, UP, LO, LEFT, RIGHT, REGION, ORDER, RANK, EVENT, firstNode, lastNode, pivot, vertex, prevNode, nextNode, KEY, COUNT} = scratch(size);
let nodes = 0;
let numRegions = 0;
let links: Adjacency | null = null;
let refine = false;
// Search hints for `locate`: the bounding box is divided into `places` vertical strips, and hints[i] is
// an edge that was active the last time an event fell in strip i
let hints = new Int32Array(64);
let places = 1, hintMin = 0, hintScale = 0; // strip of x is floor((x - hintMin) * hintScale)
let out: number[];
let filled = 0; // entries of `out` written so far

// A split uses two endpoints and a duplicate pivot. At a shared point
// with k input vertices the other gaps add at most k - 1 nodes.
function scratch(size: number) {
    return {
        ...edgeStorage(size), ORDER: new Int32Array(size), RANK: new Int32Array(size), EVENT: new Int32Array(size),
        firstNode: new Uint32Array(size), lastNode: new Uint32Array(size), pivot: new Uint32Array(size),
        vertex: new Int32Array(3 * size), prevNode: new Uint32Array(3 * size), nextNode: new Uint32Array(3 * size),
        KEY: new Uint32Array(size), COUNT: new Int32Array(Math.max(size, 4 * 256))
    };
}

/** Which side of edge e vertex v is on: < 0 if e passes left of v, > 0 if right, 0 if through it */
function side(e: number, v: number) {
    const a = UP[e], b = LO[e];
    return (X[b] - X[a]) * (Y[v] - Y[a]) - (Y[b] - Y[a]) * (X[v] - X[a]);
}

/** Index of the hint strip that vertex v falls in */
const place = (v: number) => Math.min(places - 1, (X[v] - hintMin) * hintScale | 0);

/**
 * Find the adjacent active edges that vertex v lies strictly between. Return the right edge, or -1 if v lies on an edge.
 *
 * The search starts from the hint for v's strip. If that edge is no longer active, its forwarding
 * pointers (LEFT) are followed to one that is. From there the list is walked left or right, depending on
 * which side of v the edge is on. The result does not depend on where the walk starts, so a stale hint
 * costs time and nothing else
 */
function locate(v: number, leftFence: number) {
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

function newRegion(v: number) {
    const r = numRegions++, k = nodes++;
    firstNode[r] = lastNode[r] = pivot[r] = k;
    // Each region can open only at a starting edge. After sorting, KEY
    // has room for one pending triangle per region. Zero means none
    KEY[r] = 0;
    vertex[k] = v;
    return r;
}

/**
 * Append or prepend v. Walk inward over the corners it cuts off, writing v
 * only once at its final position. Keep collinear vertices on the chain so a
 * later triangle cannot span a vertex used by its neighbor
 */
function push(r: number, right: boolean, v: number, incoming?: number) {
    const d = right ? 1 : -1, vx = X[v], vy = Y[v];
    const lo = firstNode[r], hi = lastNode[r];
    const far = right ? lo : hi, inward = right ? prevNode : nextNode;
    const o = out, prev = KEY[r];
    let e = right ? hi : lo, end = filled;
    // Stop at the opposite end. Links outside the chain may be stale
    while (e !== far) {
        const next = inward[e], b = vertex[e], a = vertex[next];
        const t = d * ((X[b] - X[a]) * (vy - Y[b]) - (Y[b] - Y[a]) * (vx - X[b]));
        if (!(t > 0)) break;
        // A different region may have emitted triangles in the meantime.
        // Check that our saved triangle still borders this chain segment
        let mid = b;
        if (prev && o[prev - d] === a && o[prev + d] === b) {
            const p = o[prev];
            const ax = X[a] - vx, ay = Y[a] - vy, bx = X[b] - vx, by = Y[b] - vy;
            const dx = X[p] - vx, dy = Y[p] - vy;
            const u = d * (ax * dy - ay * dx), w = d * (dx * by - dy * bx);
            // Keep a-b on a tie or if either replacement would fold over.
            // A single mask selects both output indices for the same diagonal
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
    // Only the last cut can leave a new diagonal on the chain.
    // CDT records its own adjacency and legalizes after the sweep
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

// Only the pivot belongs to both chains. The right chain takes the
// entire suffix, including any CDT edge records, without moving it
function split(a: number, vLeft: number, vRight: number) {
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

/** Close region a at vertex v. Returns false if v does not consume the whole chain */
function close(a: number, v: number) {
    push(a, true, v);
    return nextNode[firstNode[a]] === lastNode[a];
}

// Both pushes end at the same point. Keep the left copy as the pivot
// and give it the edge that followed the right copy
function merge(a: number, b: number, va: number, vb: number) {
    push(a, true, va);
    push(b, false, vb);
    const last = lastNode[a], first = firstNode[b], next = nextNode[first];
    nextNode[last] = next; prevNode[next] = last;
    if (links) links.sides[last] = links.sides[first];
    lastNode[a] = lastNode[b];
}

// A grid of at most 2^32 cells gives each point an exact row-major key.
// Count each byte of a 32-bit key in its own 256-entry histogram.
// Otherwise distribute by height once, then resolve ties at full precision.
function sort(n: number, minX: number, minY: number, maxX: number, maxY: number, whole: boolean) {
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
    // The first pass reads vertices in input order. Later bytes alternate
    // between ORDER and EVENT, which is unused until buildEdges.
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

// Stable insertion costs little on nearly ordered rows. Bound the work
// even when all points land in the same bin.
function refineOrder(ORDER: Int32Array, X: Float64Array, Y: Float64Array, n: number) {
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

// Walk backwards so we read each coordinate once, even when order and
// dest alias. The fixed loop hands off to general on the first duplicate.
// The general loop marks every duplicate with the high bit.
function rankOrder(order: Int32Array, n: number, dest: Int32Array, rank: Int32Array,
    x: Float64Array, y: Float64Array, mark: boolean) {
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

/** An active edge ends at this shared point if its lower endpoint belongs to the run */
function endsHere(e: number, from: number, to: number, leftFence: number) {
    if (e >= leftFence) return false;
    const k = RANK[LO[e]];
    return k >= from && k < to;
}

// The outgoing pair opens one region, or splits an existing one.
// At a shared corner CDT must use the same representative on both sides.
function begin(l: number, e: number, p: number, v: number, nonzero: boolean, rep: number) {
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

/** Edge e follows its contour in sweep order exactly when its upper endpoint is vertex e */
const sameDirection = (a: number, b: number) => (UP[a] === a) === (UP[b] === b);

/**
 * Handle all vertices at one position in sweep order. The incoming edges
 * must be contiguous and ordered between the two outside neighbors. The
 * outgoing edges must leave in distinct directions.
 *
 * Close the regions between incoming edges and open the filled gaps between
 * outgoing edges. With no arrivals a filled region splits. With no departures
 * the two outside regions merge. Otherwise their chains continue independently.
 */
function point(from: number, to: number, leftFence: number, nonzero: boolean) {
    const v0 = ORDER[from] & 0x7fffffff;
    // Two contours can touch where one region closes and another opens.
    // The two incident pairs are already known, so replace them in place.
    // A gap closing inside a filled interval still needs the general merge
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
    // Classify the edges at the point. A zero-length edge is declined
    for (let k = from; k < to; k++) {
        const v = ORDER[k] & 0x7fffffff;
        for (let i = 0; i < 2; i++) {
            const e = i ? v : EVENT[k] >>> 2, other = UP[e] === v ? LO[e] : UP[e];
            if (RANK[other] >= from && RANK[other] < to) return false;
            if (LO[e] === v) { m++; first = e; continue; }
            // Insert each departure in angular order. Equal rays overlap.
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
    // Consume arrivals in active-list order. Each pair bounding an
    // interior filled gap closes one chain. A failed check discards this sweep.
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
    // Update the two exterior chains before attaching any new boundary.
    // For CDT all cuts at the same point use the same vertex index.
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
        // A right boundary ends the preceding region. A left boundary
        // opens a chain unless it continues the one at the far right.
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

function generalOrder(data: NumericArray, dim: number, n: number, order: Int32Array | null = null) {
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
    // Hint strips are only worthwhile when the active list can be long
    places = Math.max(1, Math.sqrt(n) / 2 | 0);
    if (places > hints.length) hints = new Int32Array(2 * places);
    for (let i = 0; i < places; i++) hints[i] = size;
    hintMin = minX; hintScale = places / (maxX - minX + 1);
    return ORDER;
}

/**
 * @param data flat vertex coordinates
 * @param holeIndices vertex index at which each contour after the first starts
 * @param dim number of coordinates per vertex
 * @param nonzero use the nonzero fill rule (otherwise even-odd)
 * @param adjacency Optional CDT edge records
 * @param order Stable vertex order from the fixed sweep
 * @returns triangle vertex indices, or null if the input crosses or overlaps itself,
 *     has fewer than 3 vertices in a contour, or has a coordinate that is not a finite number
 */
export function general(data: NumericArray, holeIndices: NumericArray | null | undefined, dim: number, nonzero: boolean, adjacency: Adjacency | null = null, order: Int32Array | null = null): number[] | null {
    links = adjacency;
    // Preserve the small sweep's diagonals on a handoff. CDT legalizes separately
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
    // n + 2 * holes - 2 triangles if no vertex is shared; `out` grows by itself if there are more
    out = outputBuffer(n + 2 * numHoles - 2);
    filled = 0;

    for (let k = 0; k < n;) {
        if (ORDER[k] < 0) {
            // a run of vertices at one point is handled as a single event
            let end = k + 1;
            while (ORDER[end] < 0) end++;
            end++;
            if (!point(k, end, left, nonzero)) return null;
            k = end;
            continue;
        }
        // Edge p arrives at v and edge v leaves it, in contour order
        const v = ORDER[k], event = EVENT[k++], p = event >>> 2, prevEnds = event & 1;
        if ((event & 3) === 0) {
            // Start vertex, between active edges l and e. The turn at v decides which of its edges is the
            // left one (el). A zero turn means the two edges overlap
            const e = locate(v, left);
            if (e < 0 || !begin(LEFT[e], e, p, v, nonzero, v)) return null;
        } else if ((event & 3) === 3) {
            // End vertex. Its two edges must be adjacent in the active list (el left of er) and must not
            // be collinear; v must lie strictly between their outer neighbours l and r
            const pLeft = RIGHT[p] === v;
            if (!pLeft && RIGHT[v] !== p) return null;
            const el = pLeft ? p : v, er = pLeft ? v : p, l = LEFT[el], r = RIGHT[er], c = UP[p], d = UP[v];
            const along = (X[v] - X[c]) * (Y[v] - Y[d]) - (Y[v] - Y[c]) * (X[v] - X[d]);
            if (!(side(l, v) < 0 && side(r, v) > 0 && along)) return null;
            const a = REGION[el];
            if (a >= 0) {
                // el is a left boundary: the region between el and er closes
                if (!close(a, v)) return null;
            } else {
                // the interval between them is outside: the regions on either side merge
                merge(~a, REGION[er], v, v);
                REGION[r] = a;
            }
            RIGHT[l] = r; LEFT[r] = l;
            RIGHT[el] = RIGHT[er] = -1;
            LEFT[el] = LEFT[er] = l; // forward both to their left neighbour
            hints[place(v)] = l;
        } else {
            // Regular vertex: `down` replaces `up` in the active list and inherits its region. v must lie
            // strictly between its neighbours l and r
            // Select the incoming edge with the low event bit. XOR recovers its partner.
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

// A direct crossing call needs only the permutation, without a planar sweep.
export function prepareOrder(data: NumericArray, dim: number, n: number) {
    if (n > SIZE) return generalOrder(data, dim, n);
    return orderSmall(data, dim, n) === null ? null : fixedOrder;
}
