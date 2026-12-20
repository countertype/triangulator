// Sweep-line triangulation of a polygon with holes, of at most SIZE vertices in total, whose rings do not
// cross or overlap. Rings may share vertices: a hole touching the outer ring at a corner, a ring that
// returns to a point it has already visited. Returns null for any other input, so that crossing.js can
// take it
//
// This is planar.js with fixed-size storage. The algorithm, its invariants and the simplicity check are
// documented there and apply here unchanged. The differences are:
//
//   - all arrays are allocated once, for SIZE vertices;
//   - vertices are ordered by insertion sort while they are loaded;
//   - a start vertex is located by scanning the active edges from the left sentinel;
//   - chain storage is a fixed arena. If it runs out, the call returns null with `why.room` set, and
//     planar.js can still take the polygon
//
// Not re-entrant

/** Maximum number of vertices */
export const SIZE = 128;

/** Why the last call returned null: `room` is true if chain storage ran out (the input may be fine) */
export const why = {room: false};

// Size of the chain arena. A region's chain is relocated when it outgrows its slot, so usage is not
// bounded by SIZE; this is far more than any tile polygon needs
const CHAINS = 1 << 15;
// Vertices 0..n-1 are the input; n..n+3 are the endpoints of the two sentinel edges
const X = new Float64Array(SIZE + 4);
const Y = new Float64Array(SIZE + 4);
const ORDER = new Int32Array(SIZE); // vertices in sweep order
const SAME = new Uint8Array(SIZE); // SAME[k] = 1 if ORDER[k + 1] has the same coordinates as ORDER[k]
const RANK = new Int32Array(SIZE); // inverse of ORDER
const PREV = new Int32Array(SIZE); // previous vertex in the same ring
// Per edge. Edge i joins vertex i and the next vertex of its ring; edges n and n + 1 are the sentinels
const UP = new Int32Array(SIZE + 2); // first endpoint in sweep order
const LO = new Int32Array(SIZE + 2); // second endpoint
const LEFT = new Int32Array(SIZE + 2); // neighbours in the active edge list (valid while active)
const RIGHT = new Int32Array(SIZE + 2);
const REGION = new Int32Array(SIZE + 2); // region the edge bounds
const RSIDE = new Uint8Array(SIZE + 2); // 1 if the edge is the right boundary of REGION, 0 if the left
const WIND = new Int32Array(SIZE + 2); // winding number of the interval to the right of the edge
const MARK = new Int32Array(SIZE + 2); // id of the shared point that last touched the edge, see `point`
// Per region. The chain is chains[rLo..rHi), left to right, inside the slot chains[rBase..rEnd). rLast is
// the index of the most recently added vertex, which a split connects to
const rLo = new Int32Array(SIZE + 2);
const rHi = new Int32Array(SIZE + 2);
const rLast = new Int32Array(SIZE + 2);
const rBase = new Int32Array(SIZE + 2);
const rEnd = new Int32Array(SIZE + 2);
// The arena, with slack past CHAINS so that a request made after it is exhausted still lands in bounds
const chains = new Int32Array(CHAINS + 4 * SIZE + 64);
let top = 0; // arena entries handed out
let numRegions = 0;
// The result is a slice of this array of zeros, taken at its expected length: much cheaper in V8 than
// growing an array by pushing. 2 * SIZE triangles covers SIZE vertices with the most holes possible
/** @type {number[]} */
const template = [];
for (let i = 0; i < 6 * SIZE; i++) template.push(0);
/** @type {number[]} */
let out = template; // triangles of the current call
let filled = 0; // entries of `out` written so far
// Second return values, to avoid allocating a pair
let foundLeft = 0, foundRight = 0; // from `locate`
let cutLo = 0, cutHi = 0; // from `cut`
// Scratch for `point`: the edges that end and that start at a shared point
/** @type {number[]} */
const ends = [];
/** @type {number[]} */
const starts = [];

/** Which side of edge e vertex v is on: < 0 if e passes left of v, > 0 if right, 0 if through it */
function side(e, v) {
    const a = UP[e], b = LO[e];
    return (X[b] - X[a]) * (Y[v] - Y[a]) - (Y[b] - Y[a]) * (X[v] - X[a]);
}

/**
 * Find the adjacent active edges that vertex v lies strictly between, scanning from the left sentinel.
 * Sets foundLeft and foundRight. Returns false if v lies on an edge
 */
function locate(v, leftFence) {
    let l = leftFence, e = RIGHT[leftFence], s = side(e, v);
    while (s < 0) { l = e; e = RIGHT[e]; s = side(e, v); }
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

/**
 * Take `count` entries from the arena and return their start. When the arena is exhausted, sets
 * `why.room` and returns the slack area past its end: the caller's writes stay in bounds, and the sweep
 * gives up at the next event
 */
function room(count) {
    if (top + count > CHAINS) { why.room = true; return CHAINS; }
    const base = top;
    top += count;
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

/** The endpoint of edge e that is at (x, y) */
function vertexAt(e, x, y) {
    const v = LO[e];
    return X[v] === x && Y[v] === y ? v : UP[e];
}

/**
 * Handle a shared point: the vertices ORDER[from..to) all have the same coordinates. See `point` in
 * planar.js for the full description; this is the same routine without the bookkeeping for search hints.
 * Returns false if the configuration is not one this sweep accepts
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
    // collect it left to right. l and r are the active edges just outside the run; the point must lie
    // strictly between them, and each ending edge must arrive strictly left of the next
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
        // clear the marks, so that a later shared point cannot mistake these edges for its own
        for (let i = 0; i < m; i++) MARK[ends[i]] = 0;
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
        WIND[s] = wind; LEFT[s] = before;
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
    return true;
}

/**
 * @param {ArrayLike<number>} data flat vertex coordinates, 3 to SIZE vertices
 * @param {ArrayLike<number> | null | undefined} holeIndices vertex index at which each ring after the first starts
 * @param {number} dim number of coordinates per vertex
 * @param {boolean} nonzero use the nonzero fill rule (otherwise even-odd)
 * @returns {number[] | null} triangle vertex indices, or null if declined (see `why`)
 */
export default function planarBounded(data, holeIndices, dim, nonzero) {
    const n = data.length / dim, numHoles = holeIndices ? holeIndices.length : 0;
    why.room = false;

    // Load the coordinates and their bounding box, and insertion-sort the vertices into (y, x) order as
    // they arrive. Equal points end up adjacent; `shared` records that there are any
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, shared = false;
    for (let v = 0, j = 0; v < n; v++, j += dim) {
        const x = data[j], y = data[j + 1];
        if (typeof x !== 'number' || typeof y !== 'number' || !(x - x === 0) || !(y - y === 0)) return null;
        X[v] = x; Y[v] = y;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        let i = v - 1;
        while (i >= 0) {
            const u = ORDER[i], uy = Y[u];
            if (uy < y) break;
            if (uy === y) {
                const ux = X[u];
                if (ux < x) break;
                if (ux === x) { shared = true; break; }
            }
            ORDER[i + 1] = u;
            i--;
        }
        ORDER[i + 1] = v;
    }
    for (let k = 0; k < n; k++) RANK[ORDER[k]] = k;
    // SAME is only filled, and only read, when there is a shared point
    if (shared) {
        for (let k = 0; k < n; k++) {
            const v = ORDER[k];
            SAME[k] = k + 1 < n && X[ORDER[k + 1]] === X[v] && Y[ORDER[k + 1]] === Y[v] ? 1 : 0;
        }
    }

    // Build the edges ring by ring, oriented by sweep order. A ring of fewer than 3 vertices is declined
    for (let h = 0, first = 0; h <= numHoles; h++) {
        const end = h < numHoles ? holeIndices[h] : n; // the ring is vertices first..end-1
        if (!(end <= n && end >= first + 3)) return null;
        for (let e = first; e < end; e++) {
            const f = e + 1 < end ? e + 1 : first;
            if (RANK[f] < RANK[e]) { UP[e] = f; LO[e] = e; } else { UP[e] = e; LO[e] = f; }
            PREV[f] = e;
            MARK[e] = 0;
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
    RSIDE[left] = 1; RSIDE[right] = 0; WIND[left] = WIND[right] = 0; MARK[left] = MARK[right] = 0;

    numRegions = 0;
    top = 0;
    out = template.slice(0, 3 * (n + 2 * numHoles - 2)); // triangle count when no vertex is shared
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
        // Edge p arrives at v and edge v leaves it, in ring order
        const v = ORDER[k++], p = PREV[v], prevEnds = LO[p] === v, nextEnds = LO[v] === v;
        if (prevEnds !== nextEnds) {
            // Regular vertex: `down` replaces `up` in the active list and inherits its region. v must lie
            // strictly between its neighbours l and r
            const up = prevEnds ? p : v, down = prevEnds ? v : p, l = LEFT[up], r = RIGHT[up], region = REGION[up], rside = RSIDE[up];
            LEFT[down] = l; RIGHT[down] = r; REGION[down] = region; RSIDE[down] = rside; WIND[down] = WIND[up];
            RIGHT[l] = down; LEFT[r] = down;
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
            LEFT[el] = l; RIGHT[el] = er; WIND[el] = between;
            LEFT[er] = el; RIGHT[er] = e; WIND[er] = wind;
            RIGHT[l] = el; LEFT[e] = er;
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
        }
        if (why.room) return null;
    }
    if (RIGHT[left] !== right || why.room) return null; // edges left active, or out of chain storage
    if (filled !== out.length) out.length = filled;
    return out;
}
