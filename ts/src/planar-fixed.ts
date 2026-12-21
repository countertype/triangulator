import type {Adjacency, NumericArray} from './types.js';
// Sweep-line triangulation of a polygon with holes, of up to SIZE vertices, whose contours do not cross or overlap.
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
// Insertion sorting, scanning the active list and copying chains can each take
// quadratic time. The dispatcher bounds all three by limiting the input size
//
// Not re-entrant: all working memory is at module level and reused between calls

// Each chain entry stores a vertex index in one byte. SIZE must stay at or below 256
export const SIZE = 128;
// A start can add at most three chain entries across both children (two
// endpoints and a duplicated pivot). A merge keeps one copy of its point.
// Over n vertices this bounds live entries by 3n. The left end can move
// left at most n times. A fixed row per region therefore needs 4n + slack
const STRIDE = 4 * SIZE + 4;
// Vertices 0..n-1 are the input; SIZE..SIZE+3 are the endpoints of the two sentinel edges
const X = new Float64Array(SIZE + 4);
const Y = new Float64Array(SIZE + 4);
const SORTY = new Float64Array(SIZE); // Y[ORDER[i]] without a second dependent load
const ORDER = new Int32Array(SIZE); // vertices in sweep order
const SAME = new Uint8Array(SIZE); // SAME[k] = 1 if ORDER[k + 1] has the same coordinates as ORDER[k]
const RANK = new Int32Array(SIZE); // inverse of ORDER
// In sweep order: vertex in bits 0–7, predecessor in 8–15. Bits 16 and 17
// say whether the preceding and following edges respectively end here
const EVENTS = new Int32Array(SIZE);
// Per edge. Edge i joins vertex i and the next vertex of its contour; edges SIZE and SIZE + 1 are the sentinels
const UP = new Int32Array(SIZE + 2); // first endpoint in sweep order
const LO = new Int32Array(SIZE + 2); // second endpoint
const LEFT = new Int32Array(SIZE + 2);
const RIGHT = new Int32Array(SIZE + 2);
const REGION = new Int32Array(SIZE + 2); // region the edge bounds
const RSIDE = new Uint8Array(SIZE + 2); // 1 if the edge is the right boundary of REGION, 0 if the left
// Per region. The chain is chains[rLo..rHi), left to right, inside its fixed row. rLast is
// the index of the most recently added vertex, which a split connects to
const rLo = new Int32Array(SIZE + 2);
const rHi = new Int32Array(SIZE + 2);
const rLast = new Int32Array(SIZE + 2);
const chains = new Uint8Array(STRIDE * SIZE);

let numRegions = 0;
let links: Adjacency | null = null;
// The result is a slice of this array of zeros, taken at its expected length: much cheaper in V8 than
// growing an array by pushing
const zeros: number[] = [];
for (let i = 0; i < 6 * SIZE; i++) zeros.push(0);
let out: number[] = zeros; // triangles of the current call
let filled = 0; // entries of `out` written so far
// Second return values, to avoid allocating a pair
let foundLeft = 0, foundRight = 0; // from `locate`
// Scratch for `point`: the edges that end and that start at a shared point
const ends: number[] = [];
const starts: number[] = [];

// Unit vertical lines at the extremes give side() the correct sign without
// computing a bounding box on small inputs. Only the inner links change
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

/** Which side of edge e vertex v is on: < 0 if e passes left of v, > 0 if right, 0 if through it */
function side(e: number, v: number) {
    const a = UP[e], b = LO[e];
    return (X[b] - X[a]) * (Y[v] - Y[a]) - (Y[b] - Y[a]) * (X[v] - X[a]);
}

/** Scan from the left fence. A vertex on an active edge requires the full sweep */
function locate(v: number, leftFence: number) {
    let l = leftFence, e = RIGHT[l], s = side(e, v);
    while (s < 0) { l = e; e = RIGHT[e]; s = side(e, v); }
    if (!(s > 0)) return false;
    foundLeft = l; foundRight = e;
    return true;
}

/** Create a region with room on both sides of v */
function newRegion(v: number) {
    const r = numRegions++, base = r * STRIDE;
    const start = base + SIZE;
    chains[start] = v;
    rLo[r] = rLast[r] = start; rHi[r] = start + 1;
    return r;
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
    const b = numRegions++, base = b * STRIDE;
    const start = base + SIZE;
    // The rows are disjoint and the suffix is usually only a few entries.
    // Copy before pushing either end, since a push can replace the pivot
    for (let i = 0; i < moved; i++) chains[start + 1 + i] = chains[last + i];
    rLo[b] = start + 1; rHi[b] = start + 1 + moved;
    if (links) links.sides.copyWithin(start + 1, last, hi - 1);
    const diagonal = links ? links.split() : -1;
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
    const hi = rHi[a];
    for (let i = 0; i < moved; i++) chains[hi + i] = chains[from + i];
    if (links) links.sides.copyWithin(hi - 1, from - 1, rHi[b] - 1);
    rHi[a] = hi + moved; rLast[a] = hi - 1;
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
    const v0 = EVENTS[from] & 255;
    ends.length = 0;
    starts.length = 0;
    // Classify the edges at the point. A zero-length edge is declined
    for (let k = from; k < to; k++) {
        const event = EVENTS[k], v = event & 255;
        for (let i = 0; i < 2; i++) {
            const e = i ? v : (event >>> 8) & 255, other = UP[e] === v ? LO[e] : UP[e];
            if (RANK[other] >= from && RANK[other] < to) return false;
            if (LO[e] === v) ends.push(e); else starts.push(e);
        }
    }
    // The ending edges must form one contiguous run in the active list. Walk to its left end, then
    // collect it left to right. l and r are the active edges just outside the run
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
        LEFT[s] = before;
        RIGHT[before] = s;
        before = s;
        inside = !inside;
    }
    RIGHT[before] = r;
    LEFT[r] = before;
    return true;
}

// Borrowed by the crossing sweep immediately after a decline
export const fixedOrder = () => ORDER;

/**
 * @param data flat vertex coordinates
 * @param holeIndices vertex index at which each contour after the first starts
 * @param dim number of coordinates per vertex
 * @param nonzero use the nonzero fill rule (otherwise even-odd)
 * @returns triangle vertex indices, or null if the input crosses or overlaps itself,
 *     has fewer than 3 vertices in a contour, or has a coordinate that is not a finite number
 */
export default function planarFixed(data: NumericArray, holeIndices: NumericArray | null | undefined, dim: number, nonzero: boolean, adjacency: Adjacency | null = null): number[] | null {
    links = adjacency;
    const n = data.length / dim, numHoles = holeIndices ? holeIndices.length : 0;
    if (!(n >= 3 && n <= SIZE) || n !== (n | 0)) return null;

    // Small inputs can establish order and detect shared points during loading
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

    // Build the edges contour by contour, oriented by sweep order. A contour of fewer than 3 vertices is declined
    for (let h = 0, first = 0; h <= numHoles; h++) {
        const end = h < numHoles ? holeIndices![h] : n; // the contour is vertices first..end-1
        if (!(end <= n && end >= first + 3)) return null;
        let p = end - 1, rank = RANK[first], prevEnds = +(RANK[p] < rank);
        for (let e = first; e < end; e++) {
            const f = e + 1 < end ? e + 1 : first;
            const next = RANK[f], mask = (next - rank) >> 31;
            UP[e] = (f & mask) | (e & ~mask);
            LO[e] = (e & mask) | (f & ~mask);
            // mask is -1 when this edge ends at e, 0 when it ends at f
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
    // n + 2 * holes - 2 triangles if no vertex is shared; `out` grows by itself if there are more
    const most = 3 * (n + 2 * numHoles - 2);
    out = zeros.slice(0, most);
    filled = 0;

    for (let k = 0; k < n;) {
        if (shared && SAME[k] === 1) {
            // a run of vertices at one point is handled as a single event
            let end = k + 1;
            while (SAME[end] === 1) end++;
            end++;
            if (!point(k, end, left, nonzero)) return null;
            k = end;
            continue;
        }
        // The two end bits give 0 for a start, 3 for an end and 1 or 2
        // for a regular vertex, identifying the edge that continues
        const event = EVENTS[k++], v = event & 255, p = (event >>> 8) & 255;
        const kind = event >>> 16;
        if (kind === 0) {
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
            if (!inside) open(el, er, v);
            else {
                // v splits region a; e, its former right boundary, now bounds the new region b
                const a = REGION[l], b = split(a, v, v);
                REGION[el] = a; RSIDE[el] = 1;
                REGION[er] = b; RSIDE[er] = 0;
                REGION[e] = b;
            }
        } else if (kind === 3) {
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
        } else {
            // Regular vertex: `down` replaces `up` in the active list and inherits its region. v must lie
            // strictly between its neighbours l and r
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
