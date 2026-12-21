import type {Adjacency, NumericArray} from './types.js';
// Sweep-line triangulation of a polygon with holes, of any size, whose contours do not cross or overlap.
// Contours may share vertices: a hole touching the outer contour at a corner, a contour that returns to a point it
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
// yet triangulated, left to right. The chain keeps straight and reflex corners as seen from below, so whenever a new vertex
// makes a convex corner at an end of the chain, that corner is cut off as a triangle (`push`)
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
// and that edges meeting at a vertex do not overlap. Any violation returns null
//
// FILL RULE
//
// While parity and nonzero agree, each outside interval has winding zero. A filled interval's
// winding is therefore just the direction of its left boundary (+1 or -1). When a new edge closes
// that interval, its direction must cancel the first. Otherwise the full sweep takes over
//
// COST
//
// This sweep uses radix sort for packed integer keys and comparison
// sort otherwise. Locating a start walks the active list, with hints on large inputs. Chain copies
// and active-list walks can take quadratic time in the worst case
//
// Not re-entrant: all working memory is at module level and reused between calls

let size = 128; // vertex capacity of the arrays below
// Vertices 0..n-1 are the input; size..size+3 are the endpoints of the two sentinel edges
let X = new Float64Array(size + 4);
let Y = new Float64Array(size + 4);
let ORDER = new Int32Array(size); // vertices in sweep order, sign bit set if the next vertex coincides
let RANK = new Int32Array(size); // inverse of ORDER
let EVENT = new Int32Array(size); // previous contour vertex and two flags for edges ending here
// Per edge. Edge i joins vertex i and the next vertex of its contour; edges size and size + 1 are the sentinels
let UP = new Int32Array(size + 2); // first endpoint in sweep order
let LO = new Int32Array(size + 2); // second endpoint
// Neighbours in the active edge list. Once an edge is no longer active, LEFT is reused as a forwarding
// pointer for `locate`: the edge that replaced it, or its left neighbour when it was removed
let LEFT = new Int32Array(size + 2);
let RIGHT = new Int32Array(size + 2);
let REGION = new Int32Array(size + 2); // region the edge bounds
let RSIDE = new Uint8Array(size + 2); // 1 if the edge is the right boundary of REGION, 0 if the left
let ACTIVE = new Uint8Array(size + 2); // 1 while the edge is in the active list
// Per region. The chain is chains[rLo..rHi), left to right, inside the slot chains[rBase..rEnd). rLast is
// the index of the most recently added vertex, which a split connects to
let rLo = new Int32Array(size + 2);
let rHi = new Int32Array(size + 2);
let rLast = new Int32Array(size + 2);
let rBase = new Int32Array(size + 2);
let rEnd = new Int32Array(size + 2);
// Radix sort buffers: keys and vertex indices, and a second pair to sort into
let KEY = new Uint32Array(size);
let KEY2 = new Uint32Array(size);
let IDX = new Int32Array(size);
let IDX2 = new Int32Array(size);
let chains = new Int32Array(4096);
const COUNT = new Int32Array(1024); // digit histogram
// Arena for all chains. Slots are handed out front to back and never reclaimed within a call
let top = 0; // arena entries handed out
let numRegions = 0;
let links: Adjacency | null = null;
// Search hints for `locate`: the bounding box is divided into `places` vertical strips, and hints[i] is
// an edge that was active the last time an event fell in strip i
let hints = new Int32Array(64);
let places = 1, hintMin = 0, hintScale = 0; // strip of x is floor((x - hintMin) * hintScale)
// The result is a slice of this array of zeros, taken at its expected length: much cheaper in V8 than
// growing an array by pushing
const zeros: number[] = [];
for (let i = 0; i < 6 * size; i++) zeros.push(0);
let out: number[] = zeros; // triangles of the current call
let filled = 0; // entries of `out` written so far
// Second return values, to avoid allocating a pair
let foundLeft = 0, foundRight = 0; // from `locate`

function growChains() {
    const more = new Int32Array(Math.max(2 * chains.length, top + 1024));
    more.set(chains);
    chains = more;
    if (links) links.grow(more.length);
}

/** Reallocate the per-vertex, per-edge and per-region arrays for at least n vertices. Contents are not kept */
function grow(n: number) {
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

// Unit vertical lines at the extremes give side() the correct sign without
// depending on padding the bounding box. Only the inner links change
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

/** Which side of edge e vertex v is on: < 0 if e passes left of v, > 0 if right, 0 if through it */
function side(e: number, v: number) {
    const a = UP[e], b = LO[e];
    return (X[b] - X[a]) * (Y[v] - Y[a]) - (Y[b] - Y[a]) * (X[v] - X[a]);
}

/** Index of the hint strip that vertex v falls in */
function place(v: number) {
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
function locate(v: number, leftFence: number) {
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

/** Take `count` entries from the arena, growing it if needed, and return their start */
function room(count: number) {
    const base = top;
    top += count;
    if (top > chains.length) growChains();
    return base;
}

/**
 * Move region r's chain to a new slot with room for `left` and `right` more entries at its ends, plus as
 * much again as its length, so that repeated growth is amortised
 */
function growRegion(r: number, left: number, right: number) {
    const lo = rLo[r], len = rHi[r] - lo, before = len + left + 8, after = len + right + 8;
    const base = room(before + len + after);
    chains.copyWithin(base + before, lo, lo + len);
    if (links) links.copy(lo, base + before, len - 1);
    rLast[r] += base + before - lo;
    rLo[r] = base + before; rHi[r] = base + before + len;
    rBase[r] = base; rEnd[r] = base + before + len + after;
}

/** Create a region with room on both sides of v */
function newRegion(v: number) {
    const r = numRegions++, base = room(16);
    const start = base + 8;
    chains[start] = v;
    rLo[r] = rLast[r] = start; rHi[r] = start + 1;
    rBase[r] = base; rEnd[r] = base + 16;
    return r;
}

/**
 * Append or prepend v. Walk inward over the corners it cuts off, writing v
 * only once at its final position. Keep collinear vertices on the chain so a
 * later triangle cannot span a vertex used by its neighbor
 */
function push(r: number, right: boolean, v: number, incoming?: number) {
    if (right ? rHi[r] === rEnd[r] : rLo[r] === rBase[r]) growRegion(r, 1, 1);
    const d = right ? 1 : -1, vx = X[v], vy = Y[v], lo = rLo[r], hi = rHi[r];
    const o = out;
    const prev = links ? -1 : filled - 2;
    let e = right ? hi : lo - 1, end = filled;
    for (let count = hi - lo; count >= 2; count--) {
        const b = chains[e - d], a = chains[e - 2 * d];

        const t = d * ((X[b] - X[a]) * (vy - Y[b]) - (Y[b] - Y[a]) * (vx - X[b]));
        if (!(t > 0)) break;
        // CDT defers flips until the chain no longer references these edges.
        // Otherwise test p-v if the preceding triangle shares a-b
        // The signed areas u and w must both be positive to keep the quad convex
        let mid = b;
        if (prev >= 0 && o[prev - d] === a && o[prev + d] === b) {
            const p = o[prev];
            const ax = X[a] - vx, ay = Y[a] - vy, bx = X[b] - vx, by = Y[b] - vy;
            const dx = X[p] - vx, dy = Y[p] - vy;
            const u = d * (ax * dy - ay * dx), w = d * (dx * by - dy * bx);
            // In-circle test translated to v. Keep the original diagonal on a tie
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

/** Open a region at vertex v, bounded by edges el (left) and er (right) */
function open(el: number, er: number, v: number) {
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
function split(a: number, vLeft: number, vRight: number) {
    const hi = rHi[a], last = rLast[a], moved = hi - last;
    const b = numRegions++, base = room(moved + 17);
    const start = base + 8;
    // The rows are disjoint and the suffix is usually only a few entries.
    // Copy before pushing either end, since a push can replace the pivot
    for (let i = 0; i < moved; i++) chains[start + 1 + i] = chains[last + i];
    rLo[b] = start + 1; rHi[b] = start + 1 + moved;
    rBase[b] = base; rEnd[b] = base + moved + 17;
    const diagonal = links ? links.split(last, start + 1, moved - 1) : -1;
    push(b, false, vRight, diagonal);
    rHi[a] = last + 1;
    push(a, true, vLeft, diagonal);
    return b;
}

/** Close region a at vertex v. Returns false if v does not consume the whole chain */
function close(a: number, v: number) {
    push(a, true, v);
    return rHi[a] - rLo[a] === 2;
}

/**
 * Merge region b into region a, its left neighbour, at a point where a ends in vertex va and b begins
 * with vb (the same vertex unless the point is shared). Both receive their vertex; then b's chain, minus
 * its first entry, is appended to a's
 */
function merge(a: number, b: number, va: number, vb: number) {
    push(a, true, va);
    push(b, false, vb);
    const from = rLo[b] + 1, moved = rHi[b] - from;
    if (rHi[a] + moved > rEnd[a]) growRegion(a, 0, moved);
    const hi = rHi[a];
    for (let i = 0; i < moved; i++) chains[hi + i] = chains[from + i];
    if (links) links.copy(from - 1, hi - 1, moved);
    rHi[a] = hi + moved; rLast[a] = hi - 1;
}

// Bin by height without rounding the coordinates used for comparison. With roughly
// two vertices per row, insertion sort usually has only a few neighbors to check
function sortRows(n: number, minY: number, maxY: number) {
    const rows = n >> 1, scale = (rows - 1) / (maxY - minY);
    // A zero or extreme height can collapse all rows into one. The move budget
    // below bounds insertion work even then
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

/**
 * Order larger inputs. Equal points end up adjacent
 *
 *   integer coordinates    LSD radix sort on a 32-bit key, when one fits
 *   otherwise              height bins followed by exact comparisons
 */
function sort(n: number, minX: number, minY: number, maxX: number, maxY: number, whole: boolean) {
    // Bits needed for x and for the whole key, counting coordinates from the corner of the bounding box.
    // 33 and 99 mean "does not fit"
    const wide = maxX - minX, high = maxY - minY;
    const shift = wide < 4294967296 ? 32 - Math.clz32(wide) : 33, bits = high < 4294967296 ? shift + 32 - Math.clz32(high) : 99;
    if (whole && bits <= 32) {
        // key = (y - minY) << shift | (x - minX). One pass per byte of the key that is in use, so a
        // polygon with a small bounding box takes fewer passes
        const above = 2 ** shift;
        // All byte histograms are independent of the order of the keys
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

/** An active edge ends at this shared point if its lower endpoint belongs to the run */
function endsHere(e: number, from: number, to: number, leftFence: number) {
    if (e >= leftFence) return false;
    const k = RANK[LO[e]];
    return k >= from && k < to;
}

/** Edge e follows its contour in sweep order exactly when its upper endpoint is vertex e */
function sameDirection(a: number, b: number) {
    return (UP[a] === a) === (UP[b] === b);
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
function point(from: number, to: number, leftFence: number, nonzero: boolean) {
    const v0 = ORDER[from] & 0x7fffffff;
    const ends = IDX, starts = IDX2; // reuse the sort buffers
    let m = 0, t = 0, first = -1;
    // Classify the edges at the point. A zero-length edge is declined
    for (let k = from; k < to; k++) {
        const v = ORDER[k] & 0x7fffffff;
        for (let i = 0; i < 2; i++) {
            const e = i ? v : EVENT[k] >>> 2, other = UP[e] === v ? LO[e] : UP[e];
            if (RANK[other] >= from && RANK[other] < to) return false;
            if (LO[e] === v) { m++; first = e; } else starts[t++] = e;
        }
    }
    // The ending edges must form one contiguous run in the active list. Walk to its left end, then
    // collect it left to right. l and r are the active edges just outside the run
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
    // CDT pairs both sides of a diagonal by index. Use one representative
    // for every chain that meets here, leaving the edge records intact
    const insideLeft = RSIDE[l] === 0;
    if (m > 0) {
        for (let i = 0; i < m; i++) if ((RSIDE[ends[i]] === 1) !== (insideLeft !== ((i & 1) === 1))) return false;
        // every region between two ending edges closes here
        for (let i = 0; i + 1 < m; i++) if (RSIDE[ends[i]] === 0 && !close(REGION[ends[i]], links ? v0 : LO[ends[i]])) return false;
        // The regions left of the run (a) and right of it (b), if any, continue below the point with a
        // starting edge as their new boundary. If no edge starts, they merge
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
        // Edges start inside a region and none end: the region splits. Its left part is bounded by the
        // first starting edge, the new right part by the last
        const a = REGION[l], b = split(a, links ? v0 : UP[starts[0]], links ? v0 : UP[starts[t - 1]]);
        REGION[starts[0]] = a; RSIDE[starts[0]] = 1;
        REGION[starts[t - 1]] = b; RSIDE[starts[t - 1]] = 0;
        REGION[r] = b;
    }
    // Only the gaps between successive starting edges are new. Each edge toggles parity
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

// Borrowed by the crossing sweep immediately after a decline
export const planarOrder = () => ORDER;

/**
 * @param data flat vertex coordinates
 * @param holeIndices vertex index at which each contour after the first starts
 * @param dim number of coordinates per vertex
 * @param nonzero use the nonzero fill rule (otherwise even-odd)
 * @returns triangle vertex indices, or null if the input crosses or overlaps itself,
 *     has fewer than 3 vertices in a contour, or has a coordinate that is not a finite number
 */
export default function planar(data: NumericArray, holeIndices: NumericArray | null | undefined, dim: number, nonzero: boolean, adjacency: Adjacency | null = null): number[] | null {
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
    // Build the edges contour by contour, oriented by sweep order. A contour of fewer than 3 vertices is declined
    for (let h = 0, first = 0; h <= numHoles; h++) {
        const end = h < numHoles ? holeIndices![h] : n; // the contour is vertices first..end-1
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
    // Hint strips are only worthwhile when the active list can be long
    places = Math.max(1, Math.sqrt(n) / 2 | 0);
    if (places > hints.length) hints = new Int32Array(2 * places);
    for (let i = 0; i < places; i++) hints[i] = left;
    hintMin = minX; hintScale = places / (maxX - minX + 1);

    if (links) links.begin(n, chains.length);
    numRegions = 0;
    top = 0;
    // n + 2 * holes - 2 triangles if no vertex is shared; `out` grows by itself if there are more
    const most = 3 * (n + 2 * numHoles - 2);
    while (zeros.length < most) zeros.push(0);
    out = zeros.slice(0, most);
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
            if (!locate(v, left)) return null;
            const l = foundLeft, e = foundRight, q = LO[v];
            const turn = (X[p] - X[v]) * (Y[q] - Y[v]) - (Y[p] - Y[v]) * (X[q] - X[v]);
            if (!turn) return null;
            const el = turn < 0 ? p : v, er = turn < 0 ? v : p;
            const inside = RSIDE[l] === 0;
            // A split must leave an outside gap between el and er
            if (nonzero && inside && sameDirection(l, el)) return null;
            LEFT[el] = l; RIGHT[el] = er;
            LEFT[er] = el; RIGHT[er] = e;
            RIGHT[l] = el; LEFT[e] = er;
            ACTIVE[el] = ACTIVE[er] = 1;
            hints[place(v)] = el;
            if (!inside) open(el, er, v);
            else {
                // v splits region a; e, its former right boundary, now bounds the new region b
                const a = REGION[l], b = split(a, v, v);
                REGION[el] = a; RSIDE[el] = 1;
                REGION[er] = b; RSIDE[er] = 0;
                REGION[e] = b;
            }
        } else if ((event & 3) === 3) {
            // End vertex. Its two edges must be adjacent in the active list (el left of er) and must not
            // be collinear; v must lie strictly between their outer neighbours l and r
            const pLeft = RIGHT[p] === v;
            if (!pLeft && RIGHT[v] !== p) return null;
            const el = pLeft ? p : v, er = pLeft ? v : p, l = LEFT[el], r = RIGHT[er], c = UP[p], d = UP[v];
            const along = (X[v] - X[c]) * (Y[v] - Y[d]) - (Y[v] - Y[c]) * (X[v] - X[d]);
            if (!(side(l, v) < 0 && side(r, v) > 0 && along)) return null;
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
        } else {
            // Regular vertex: `down` replaces `up` in the active list and inherits its region. v must lie
            // strictly between its neighbours l and r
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
