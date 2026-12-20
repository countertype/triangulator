// Sweep-line triangulation of a polygon with holes, of any size, whose rings do not cross or overlap.
// Rings may share vertices: a hole touching the outer ring at a corner, a ring that returns to a point it
// has already visited. Returns null for any other input, so that crossing.js can take it. No vertex is
// ever added, so the result indexes the input
//
// ALGORITHM
//
// Vertices are processed in (y, x) order. The active edge list holds the edges that cross the sweep line,
// left to right, as a doubly linked list (LEFT, RIGHT). Two sentinel edges, one on each side of the
// bounding box, are always active, so every vertex has a neighbour on both sides
//
// Intervals between consecutive active edges alternate between outside and inside. Each inside interval
// is a region. A region carries a chain: the vertices on its boundary above the sweep line that are not
// yet triangulated, left to right. The chain is kept reflex as seen from below, so whenever a new vertex
// makes a convex corner at an end of the chain, that corner is cut off as a triangle (`cut`)
//
// Each vertex is one event, classified by its two edges:
//
//   regular  one ends, one begins     the new edge replaces the old; the vertex joins one chain
//   start    both begin               a region opens (vertex is outside) or splits (vertex is inside)
//   end      both finish              a region closes, or its two neighbours merge
//
// Several vertices at the same coordinates are one event, handled by `point`
//
// SIMPLICITY CHECK
//
// The sweep is only valid if no two edges cross or overlap, and it verifies that as it goes. Two edges
// that cross are adjacent in the active list just before the crossing, and stay adjacent until one of
// them ends; the vertex where that one ends is then on the wrong side of the other. So it is enough to
// require, at every event, that the vertex lies strictly between the active edges on either side of it,
// and that edges meeting at a vertex are not collinear. Any violation returns null
//
// FILL RULE
//
// The alternation above is the even-odd rule. For the nonzero rule each active edge also carries the
// winding number of the interval to its right (WIND). Wherever edges start, the new intervals must be
// inside by winding exactly when they are inside by parity; if not, the two rules differ for this input
// and it is declined
//
// COST
//
// Sorting is O(n) for integer coordinates (radix sort) and O(n log n) otherwise. Each event is O(1)
// except locating a start vertex, which walks the active list from a nearby edge (`locate`): a couple of
// steps on map data, O(active edges) in the worst case
//
// Not re-entrant: all working memory is at module level and reused between calls

let size = 0; // vertex capacity of the arrays below
// Vertices 0..n-1 are the input; n..n+3 are the endpoints of the two sentinel edges
let X = new Float64Array(0);
let Y = new Float64Array(0);
let ORDER = new Int32Array(0); // vertices in sweep order
let SAME = new Uint8Array(0); // SAME[k] = 1 if ORDER[k + 1] has the same coordinates as ORDER[k]
let RANK = new Int32Array(0); // inverse of ORDER
let PREV = new Int32Array(0); // previous vertex in the same ring
// Per edge. Edge i joins vertex i and the next vertex of its ring; edges n and n + 1 are the sentinels
let UP = new Int32Array(0); // first endpoint in sweep order
let LO = new Int32Array(0); // second endpoint
// Neighbours in the active edge list. Once an edge is no longer active, LEFT is reused as a forwarding
// pointer for `locate`: the edge that replaced it, or its left neighbour when it was removed
let LEFT = new Int32Array(0);
let RIGHT = new Int32Array(0);
let REGION = new Int32Array(0); // region the edge bounds
let RSIDE = new Uint8Array(0); // 1 if the edge is the right boundary of REGION, 0 if the left
let WIND = new Int32Array(0); // winding number of the interval to the right of the edge
let MARK = new Int32Array(0); // id of the shared point that last touched the edge, see `point`
let ACTIVE = new Uint8Array(0); // 1 while the edge is in the active list
// Per region. The chain is chains[rLo..rHi), left to right, inside the slot chains[rBase..rEnd). rLast is
// the index of the most recently added vertex, which a split connects to
let rLo = new Int32Array(0);
let rHi = new Int32Array(0);
let rLast = new Int32Array(0);
let rBase = new Int32Array(0);
let rEnd = new Int32Array(0);
// Radix sort buffers: keys and vertex indices, and a second pair to sort into
let KEY = new Uint32Array(0);
let KEY2 = new Uint32Array(0);
let IDX = new Int32Array(0);
let IDX2 = new Int32Array(0);
const COUNT = new Int32Array(256); // digit histogram
// Arena for all chains. Slots are handed out front to back and never reclaimed within a call
let chains = new Int32Array(4096);
let top = 0; // arena entries handed out
let numRegions = 0;
// Search hints for `locate`: the bounding box is divided into `places` vertical strips, and hints[i] is
// an edge that was active the last time an event fell in strip i
let hints = new Int32Array(64);
let places = 1, hintMin = 0, hintScale = 0; // strip of x is floor((x - hintMin) * hintScale)
// The result is a slice of this array of zeros, taken at its expected length: much cheaper in V8 than
// growing an array by pushing
/** @type {number[]} */
const zeros = [];
/** @type {number[]} */
let out = zeros; // triangles of the current call
let filled = 0; // entries of `out` written so far
// Second return values, to avoid allocating a pair
let foundLeft = 0, foundRight = 0; // from `locate`
let cutLo = 0, cutHi = 0; // from `cut`
// Scratch for `point`: the edges that end and that start at a shared point
/** @type {number[]} */
const ends = [];
/** @type {number[]} */
const starts = [];

/** Reallocate the per-vertex, per-edge and per-region arrays for at least n vertices. Contents are not kept */
function grow(n) {
    size = Math.max(2 * size, n + 16);
    X = new Float64Array(size + 4); Y = new Float64Array(size + 4);
    ORDER = new Int32Array(size); SAME = new Uint8Array(size); RANK = new Int32Array(size); PREV = new Int32Array(size);
    UP = new Int32Array(size + 2); LO = new Int32Array(size + 2); LEFT = new Int32Array(size + 2); RIGHT = new Int32Array(size + 2);
    REGION = new Int32Array(size + 2); RSIDE = new Uint8Array(size + 2); WIND = new Int32Array(size + 2); MARK = new Int32Array(size + 2);
    ACTIVE = new Uint8Array(size + 2);
    rLo = new Int32Array(size + 2); rHi = new Int32Array(size + 2); rLast = new Int32Array(size + 2); rBase = new Int32Array(size + 2); rEnd = new Int32Array(size + 2);
    KEY = new Uint32Array(size); KEY2 = new Uint32Array(size); IDX = new Int32Array(size); IDX2 = new Int32Array(size);
}

/** Which side of edge e vertex v is on: < 0 if e passes left of v, > 0 if right, 0 if through it */
function side(e, v) {
    const a = UP[e], b = LO[e];
    return (X[b] - X[a]) * (Y[v] - Y[a]) - (Y[b] - Y[a]) * (X[v] - X[a]);
}

/** Index of the hint strip that vertex v falls in */
function place(v) {
    const p = ((X[v] - hintMin) * hintScale) | 0;
    return p < places ? p : places - 1;
}

/**
 * Find the adjacent active edges that vertex v lies strictly between. Sets foundLeft and foundRight.
 * Returns false if v lies on an edge
 *
 * The search starts from the hint for v's strip. If that edge is no longer active, its forwarding
 * pointers (LEFT) are followed to one that is. From there the list is walked left or right, depending on
 * which side of v the edge is on. The result does not depend on where the walk starts, so a stale hint
 * costs time and nothing else
 */
function locate(v, leftFence) {
    let e = hints[place(v)];
    while (ACTIVE[e] === 0) e = LEFT[e];
    let s = side(e, v), l = e;
    if (s < 0) {
        // e is left of v: walk right to the first edge that is not
        while (s < 0) { l = e; e = RIGHT[e]; s = side(e, v); }
    } else {
        // e is right of v, or through it: walk left to the first edge that is left of v
        for (;;) {
            if (e === leftFence) return false; // only with coordinates too large for the sentinel offset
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

/**
 * Vertex v was just placed at one end of the chain chains[lo..hi): the right end if `right`, else the
 * left. Cut off the corners next to it while they are convex as seen from below, emitting a triangle for
 * each (none for a degenerate one, t = 0). Sets cutLo and cutHi to the chain's new bounds
 *
 * One loop serves both ends, walking in direction d, so that which end it is costs no branch
 */
function cut(lo, hi, right, v) {
    const d = right ? 1 : -1, vx = X[v], vy = Y[v];
    let e = right ? hi - 1 : lo, count = hi - lo; // e is the index of v in the chain
    while (count >= 3) {
        const b = chains[e - d], a = chains[e - 2 * d];
        const t = d * ((X[b] - X[a]) * (vy - Y[b]) - (Y[b] - Y[a]) * (vx - X[b]));
        if (!(t >= 0)) break;
        if (t > 0) {
            if (right) { out[filled] = a; out[filled + 2] = v; } else { out[filled] = v; out[filled + 2] = a; }
            out[filled + 1] = b;
            filled += 3;
        }
        // drop b: v moves into its slot
        e -= d;
        count--;
        chains[e] = v;
    }
    if (right) { cutLo = lo; cutHi = e + 1; } else { cutLo = e; cutHi = hi; }
}

/** Take `count` entries from the arena, growing it if needed, and return their start */
function room(count) {
    const base = top;
    top += count;
    if (top > chains.length) {
        const more = new Int32Array(Math.max(2 * chains.length, top + 1024));
        more.set(chains);
        chains = more;
    }
    return base;
}

/**
 * Move region r's chain to a new slot with room for `left` and `right` more entries at its ends, plus as
 * much again as its length, so that repeated growth is amortised
 */
function growRegion(r, left, right) {
    const lo = rLo[r], len = rHi[r] - lo, before = len + left + 8, after = len + right + 8;
    const base = room(before + len + after);
    chains.copyWithin(base + before, lo, lo + len);
    rLast[r] += base + before - lo;
    rLo[r] = base + before; rHi[r] = base + before + len;
    rBase[r] = base; rEnd[r] = base + before + len + after;
}

/** Create a region whose chain is the single vertex v, in the middle of a slot of 16 */
function newRegion(v) {
    const base = room(16), r = numRegions++;
    chains[base + 8] = v;
    rLo[r] = rLast[r] = base + 8; rHi[r] = base + 9;
    rBase[r] = base; rEnd[r] = base + 16;
    return r;
}

/** Add vertex v at the right or left end of region r's chain and triangulate what it makes convex */
function push(r, right, v) {
    if (right) {
        if (rHi[r] === rEnd[r]) growRegion(r, 1, 1);
        const hi = rHi[r];
        chains[hi] = v;
        cut(rLo[r], hi + 1, true, v);
        rHi[r] = cutHi; rLast[r] = cutHi - 1;
    } else {
        if (rLo[r] === rBase[r]) growRegion(r, 1, 1);
        const lo = rLo[r] - 1;
        chains[lo] = v;
        cut(lo, rHi[r], false, v);
        rLo[r] = rLast[r] = cutLo;
    }
}

/** Open a region at vertex v, bounded by edges el (left) and er (right) */
function open(el, er, v) {
    const r = newRegion(v);
    REGION[el] = r; RSIDE[el] = 0;
    REGION[er] = r; RSIDE[er] = 1;
}

/**
 * Split region a at a point inside it where edges start. The diagonal goes to a's most recent vertex,
 * which the point can see. Region a keeps its chain up to that vertex and gains vLeft; a new region, on
 * the right, gets vRight followed by a copy of the chain from that vertex on. vLeft and vRight are
 * vertices at the splitting point (the same vertex unless the point is shared). Returns the new region
 */
function split(a, vLeft, vRight) {
    if (rHi[a] === rEnd[a]) growRegion(a, 0, 1);
    const lo = rLo[a], hi = rHi[a], last = rLast[a], moved = hi - last;
    // slot for the new chain: 8 spare on the left, vRight, the copy, 8 spare on the right
    const base = room(moved + 17), start = base + 8, b = numRegions++;
    chains[start] = vRight;
    chains.copyWithin(start + 1, last, hi);
    cut(start, start + 1 + moved, false, vRight);
    rLo[b] = rLast[b] = cutLo; rHi[b] = cutHi; rBase[b] = base; rEnd[b] = base + moved + 17;
    chains[last + 1] = vLeft;
    cut(lo, last + 2, true, vLeft);
    rHi[a] = cutHi; rLast[a] = cutHi - 1;
    return b;
}

/** Close region a at vertex v. Returns false if v does not consume the whole chain */
function close(a, v) {
    push(a, true, v);
    return rHi[a] - rLo[a] === 2;
}

/**
 * Merge region b into region a, its left neighbour, at a point where a ends in vertex va and b begins
 * with vb (the same vertex unless the point is shared). Both receive their vertex; then b's chain, minus
 * its first entry, is appended to a's
 */
function merge(a, b, va, vb) {
    push(a, true, va);
    push(b, false, vb);
    const from = rLo[b] + 1, moved = rHi[b] - from;
    if (rHi[a] + moved > rEnd[a]) growRegion(a, 0, moved);
    const hi = rHi[a];
    chains.copyWithin(hi, from, from + moved);
    rHi[a] = hi + moved; rLast[a] = hi - 1;
}

/**
 * Sort the n vertices into (y, x) order. Fills ORDER, RANK and SAME. Equal points end up adjacent
 *
 *   n <= 48                insertion sort
 *   integer coordinates    LSD radix sort on a 32-bit key, when one fits
 *   otherwise              comparison sort
 */
function sort(n, minX, minY, maxX, maxY, whole) {
    // Bits needed for x and for the whole key, counting coordinates from the corner of the bounding box.
    // 33 and 99 mean "does not fit"
    const wide = maxX - minX, high = maxY - minY;
    const shift = wide < 4294967296 ? 32 - Math.clz32(wide) : 33, bits = high < 4294967296 ? shift + 32 - Math.clz32(high) : 99;
    if (n <= 48) {
        for (let v = 0; v < n; v++) {
            const x = X[v], y = Y[v];
            let i = v - 1;
            while (i >= 0) {
                const u = ORDER[i], uy = Y[u];
                if (uy < y || (uy === y && X[u] <= x)) break;
                ORDER[i + 1] = u;
                i--;
            }
            ORDER[i + 1] = v;
        }
    } else if (whole && bits <= 32) {
        // key = (y - minY) << shift | (x - minX). One pass per byte of the key that is in use, so a
        // polygon with a small bounding box takes fewer passes
        const above = 2 ** shift;
        for (let v = 0; v < n; v++) { KEY[v] = (Y[v] - minY) * above + (X[v] - minX); IDX[v] = v; }
        let keys = KEY, idx = IDX, keys2 = KEY2, idx2 = IDX2;
        for (let at = 0; at < bits; at += 8) {
            COUNT.fill(0);
            for (let i = 0; i < n; i++) COUNT[(keys[i] >>> at) & 255]++;
            for (let i = 0, sum = 0; i < 256; i++) { const c = COUNT[i]; COUNT[i] = sum; sum += c; }
            for (let i = 0; i < n; i++) {
                const key = keys[i], to = COUNT[(key >>> at) & 255]++;
                keys2[to] = key; idx2[to] = idx[i];
            }
            const k = keys; keys = keys2; keys2 = k;
            const j = idx; idx = idx2; idx2 = j;
        }
        for (let k = 0; k < n; k++) ORDER[k] = idx[k];
    } else {
        for (let v = 0; v < n; v++) ORDER[v] = v;
        ORDER.subarray(0, n).sort((a, b) => Y[a] - Y[b] || X[a] - X[b] || a - b);
    }
    for (let k = 0; k < n; k++) {
        const v = ORDER[k];
        RANK[v] = k;
        SAME[k] = k + 1 < n && X[ORDER[k + 1]] === X[v] && Y[ORDER[k + 1]] === Y[v] ? 1 : 0;
    }
}

/** The endpoint of edge e that is at (x, y) */
function vertexAt(e, x, y) {
    const v = LO[e];
    return X[v] === x && Y[v] === y ? v : UP[e];
}

/**
 * Handle a shared point: the vertices ORDER[from..to) all have the same coordinates. With k vertices
 * there are 2k edge ends at the point; m of them belong to edges that end here and t = 2k - m to edges
 * that start here
 *
 * Accepted only if the m ending edges are contiguous in the active list, arrive in strictly increasing
 * direction, and have the point strictly between their outer neighbours l and r; and if no two starting
 * edges leave in the same direction. Then:
 *
 *   - every region between two ending edges closes;
 *   - the regions just left and just right of the ending edges continue below the point, bounded by the
 *     first and last starting edge, or merge if nothing starts;
 *   - if nothing ends and the point is inside a region, that region is split;
 *   - a region opens in every inside interval between two starting edges
 *
 * A single vertex is the case k = 1; the main loop handles that inline for speed.
 * Returns false if the configuration is not accepted
 */
function point(from, to, leftFence, nonzero) {
    const stamp = from + 1, v0 = ORDER[from], x = X[v0], y = Y[v0];
    ends.length = 0;
    starts.length = 0;
    // Classify the edges at the point and mark them. A zero-length edge is declined
    for (let k = from; k < to; k++) {
        const v = ORDER[k];
        for (let i = 0; i < 2; i++) {
            const e = i ? v : PREV[v], other = UP[e] === v ? LO[e] : UP[e];
            if (X[other] === x && Y[other] === y) return false;
            MARK[e] = stamp;
            if (LO[e] === v) ends.push(e); else starts.push(e);
        }
    }
    // The ending edges must form one contiguous run in the active list. Walk to its left end, then
    // collect it left to right. l and r are the active edges just outside the run
    let l, r;
    const m = ends.length, t = starts.length;
    if (m > 0) {
        let first = ends[0];
        while (MARK[LEFT[first]] === stamp) first = LEFT[first];
        l = LEFT[first];
        ends.length = 0;
        let e = first;
        while (MARK[e] === stamp) { ends.push(e); e = RIGHT[e]; }
        r = e;
        if (ends.length !== m || !(side(l, v0) < 0 && side(r, v0) > 0)) return false;
        for (let i = 0; i + 1 < m; i++) if (!(side(ends[i], UP[ends[i + 1]]) < 0)) return false;
        // deactivate them, leaving l as the forwarding pointer for `locate`
        for (let i = 0; i < m; i++) { ACTIVE[ends[i]] = 0; LEFT[ends[i]] = l; }
    } else {
        // no edge ends here: locate the point as for an ordinary start vertex
        if (!locate(v0, leftFence)) return false;
        l = foundLeft; r = foundRight;
    }
    // Sort the starting edges left to right by direction (insertion sort; there are few). Two that leave
    // in the same direction overlap, which is declined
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
    // Intervals alternate between inside and outside from l to r, before and after the point.
    // `insideLeft` is the state of the interval just right of l
    const insideLeft = RSIDE[l] === 0;
    if (m > 0) {
        for (let i = 0; i < m; i++) if ((RSIDE[ends[i]] === 1) !== (insideLeft !== ((i & 1) === 1))) return false;
        // every region between two ending edges closes here
        for (let i = 0; i + 1 < m; i++) if (RSIDE[ends[i]] === 0 && !close(REGION[ends[i]], LO[ends[i]])) return false;
        // The regions left of the run (a) and right of it (b), if any, continue below the point with a
        // starting edge as their new boundary. If no edge starts, they merge
        const a = REGION[ends[0]], b = REGION[ends[m - 1]], insideRight = RSIDE[ends[m - 1]] === 0;
        if (t === 0) {
            if (insideLeft) {
                merge(a, b, LO[ends[0]], LO[ends[m - 1]]);
                REGION[r] = a;
            }
        } else {
            if (insideLeft) {
                push(a, true, vertexAt(starts[0], x, y));
                REGION[starts[0]] = a; RSIDE[starts[0]] = 1;
            }
            if (insideRight) {
                push(b, false, vertexAt(starts[t - 1], x, y));
                REGION[starts[t - 1]] = b; RSIDE[starts[t - 1]] = 0;
            }
        }
    } else if (insideLeft) {
        // Edges start inside a region and none end: the region splits. Its left part is bounded by the
        // first starting edge, the new right part by the last
        const a = REGION[l], b = split(a, vertexAt(starts[0], x, y), vertexAt(starts[t - 1], x, y));
        REGION[starts[0]] = a; RSIDE[starts[0]] = 1;
        REGION[starts[t - 1]] = b; RSIDE[starts[t - 1]] = 0;
        REGION[r] = b;
    }
    // Link the starting edges into the active list between l and r, assign winding numbers, and open a
    // region in every interval between two of them that is inside
    let wind = WIND[l], before = l;
    for (let j = 0; j < t; j++) {
        const s = starts[j];
        wind += UP[s] === s ? 1 : -1;
        WIND[s] = wind; LEFT[s] = before; ACTIVE[s] = 1;
        RIGHT[before] = s;
        before = s;
        if (j + 1 < t) {
            const inside = insideLeft !== ((j & 1) === 0);
            if (nonzero && (wind !== 0) !== inside) return false;
            if (inside) open(s, starts[j + 1], vertexAt(s, x, y));
        }
    }
    RIGHT[before] = r;
    LEFT[r] = before;
    hints[place(v0)] = before;
    return true;
}

/**
 * @param {ArrayLike<number>} data flat vertex coordinates
 * @param {ArrayLike<number> | null | undefined} holeIndices vertex index at which each ring after the first starts
 * @param {number} dim number of coordinates per vertex
 * @param {boolean} nonzero use the nonzero fill rule (otherwise even-odd)
 * @returns {number[] | null} triangle vertex indices, or null if the input crosses or overlaps itself,
 *     has fewer than 3 vertices in a ring, or has a coordinate that is not a finite number
 */
export default function planar(data, holeIndices, dim, nonzero) {
    const n = data.length / dim, numHoles = holeIndices ? holeIndices.length : 0;
    if (!(n >= 3) || n !== (n | 0)) return null;
    if (n > size) grow(n);

    // Load the coordinates and their bounding box, and note whether all of them are integers
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, whole = true;
    for (let v = 0, j = 0; v < n; v++, j += dim) {
        const x = data[j], y = data[j + 1];
        if (typeof x !== 'number' || typeof y !== 'number' || !(x - x === 0) || !(y - y === 0)) return null;
        X[v] = x; Y[v] = y;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        if (x !== Math.floor(x) || y !== Math.floor(y)) whole = false;
    }
    sort(n, minX, minY, maxX, maxY, whole);

    // Build the edges ring by ring, oriented by sweep order. A ring of fewer than 3 vertices is declined
    for (let h = 0, first = 0; h <= numHoles; h++) {
        const end = h < numHoles ? holeIndices[h] : n; // the ring is vertices first..end-1
        if (!(end <= n && end >= first + 3)) return null;
        for (let e = first; e < end; e++) {
            const f = e + 1 < end ? e + 1 : first;
            if (RANK[f] < RANK[e]) { UP[e] = f; LO[e] = e; } else { UP[e] = e; LO[e] = f; }
            PREV[f] = e;
            ACTIVE[e] = 0; MARK[e] = 0;
        }
        first = end;
    }
    // Sentinels: a vertical edge one unit outside the bounding box on each side, always active, so that
    // every vertex has a neighbour on both sides. The left one is flagged as a right boundary, which
    // makes the interval after it outside
    const left = n, right = n + 1;
    X[n] = X[n + 1] = minX - 1; X[n + 2] = X[n + 3] = maxX + 1;
    Y[n] = Y[n + 2] = minY - 1; Y[n + 1] = Y[n + 3] = maxY + 1;
    UP[left] = n; LO[left] = n + 1; UP[right] = n + 2; LO[right] = n + 3;
    LEFT[left] = LEFT[right] = left; RIGHT[left] = RIGHT[right] = right;
    RSIDE[left] = 1; RSIDE[right] = 0; WIND[left] = WIND[right] = 0; MARK[left] = MARK[right] = 0; ACTIVE[left] = ACTIVE[right] = 1;
    // Hint strips: sqrt(n) / 2 of them, roughly the number of edges active at a time. Measured on map
    // tiles, that leaves about two steps per search; with many more strips most hints are stale
    places = Math.max(1, Math.sqrt(n) / 2 | 0);
    if (places > hints.length) hints = new Int32Array(2 * places);
    for (let i = 0; i < places; i++) hints[i] = left;
    hintMin = minX; hintScale = places / (maxX - minX + 1);

    numRegions = 0;
    top = 0;
    // n + 2 * holes - 2 triangles if no vertex is shared; `out` grows by itself if there are more
    const most = 3 * (n + 2 * numHoles);
    while (zeros.length < most) zeros.push(0);
    out = zeros.slice(0, most);
    filled = 0;

    for (let k = 0; k < n;) {
        if (SAME[k] === 1) {
            // a run of vertices at one point is handled as a single event
            let end = k + 1;
            while (SAME[end] === 1) end++;
            end++;
            if (!point(k, end, left, nonzero)) return null;
            k = end;
            continue;
        }
        // Edge p arrives at v and edge v leaves it, in ring order
        const v = ORDER[k++], p = PREV[v], prevEnds = LO[p] === v, nextEnds = LO[v] === v;
        if (prevEnds !== nextEnds) {
            // Regular vertex: `down` replaces `up` in the active list and inherits its region. v must lie
            // strictly between its neighbours l and r
            const up = prevEnds ? p : v, down = prevEnds ? v : p, l = LEFT[up], r = RIGHT[up], region = REGION[up], rside = RSIDE[up];
            LEFT[down] = l; RIGHT[down] = r; REGION[down] = region; RSIDE[down] = rside; WIND[down] = WIND[up]; ACTIVE[down] = 1;
            RIGHT[l] = down; LEFT[r] = down;
            ACTIVE[up] = 0; LEFT[up] = down; // forward `up` to its replacement
            hints[place(v)] = down;
            push(region, rside === 1, v);
            if (!(side(l, v) < 0 && side(r, v) > 0)) return null;
        } else if (!prevEnds) {
            // Start vertex, between active edges l and e. The turn at v decides which of its edges is the
            // left one (el). A zero turn means the two edges overlap
            if (!locate(v, left)) return null;
            const l = foundLeft, e = foundRight, q = LO[v];
            const turn = (X[p] - X[v]) * (Y[q] - Y[v]) - (Y[p] - Y[v]) * (X[q] - X[v]);
            if (!(turn !== 0)) return null;
            const el = turn < 0 ? p : v, er = turn < 0 ? v : p;
            const inside = RSIDE[l] === 0, wind = WIND[l], between = wind + (UP[el] === el ? 1 : -1);
            // Under the nonzero rule, the interval between el and er must be outside if v is inside a
            // region, and inside if it is not. Otherwise parity and winding disagree: declined
            if (nonzero && (between !== 0) === inside) return null;
            LEFT[el] = l; RIGHT[el] = er; WIND[el] = between; ACTIVE[el] = 1;
            LEFT[er] = el; RIGHT[er] = e; WIND[er] = wind; ACTIVE[er] = 1;
            RIGHT[l] = el; LEFT[e] = er;
            hints[place(v)] = el;
            if (!inside) open(el, er, v);
            else {
                // v splits region a; e, its former right boundary, now bounds the new region b
                const a = REGION[l], b = split(a, v, v);
                REGION[el] = a; RSIDE[el] = 1;
                REGION[er] = b; RSIDE[er] = 0;
                REGION[e] = b;
            }
        } else {
            // End vertex. Its two edges must be adjacent in the active list (el left of er) and must not
            // be collinear; v must lie strictly between their outer neighbours l and r
            const pLeft = RIGHT[p] === v;
            if (!pLeft && RIGHT[v] !== p) return null;
            const el = pLeft ? p : v, er = pLeft ? v : p, l = LEFT[el], r = RIGHT[er], c = UP[p], d = UP[v];
            const along = (X[v] - X[c]) * (Y[v] - Y[d]) - (Y[v] - Y[c]) * (X[v] - X[d]);
            if (!(side(l, v) < 0 && side(r, v) > 0 && along !== 0)) return null;
            const a = REGION[el];
            if (RSIDE[el] === 0) {
                // el is a left boundary: the region between el and er closes
                if (!close(a, v)) return null;
            } else {
                // the interval between them is outside: the regions on either side merge
                merge(a, REGION[er], v, v);
                REGION[r] = a;
            }
            RIGHT[l] = r; LEFT[r] = l;
            ACTIVE[el] = ACTIVE[er] = 0;
            LEFT[el] = LEFT[er] = l; // forward both to their left neighbour
            hints[place(v)] = l;
        }
    }
    if (RIGHT[left] !== right) return null; // edges left active
    out.length = filled;
    return out;
}
