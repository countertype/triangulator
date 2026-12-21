import type {NumericArray, FillRule, Triangulation} from './types.js';
// Sweep-line triangulation of a polygon with holes whose contours may touch, overlap or cross, under the
// even-odd or the nonzero fill rule. This is the general method: the only one that adds vertices
//
// A crossing reuses an input vertex or adds a new one. The result is therefore a list of triangles
// plus the vertex array they index: the input's vertices followed by the added ones. Returns null for
// fewer than three vertices, a coordinate that is not a finite number, or (see `why.reason`) a state
// that rounding has made inconsistent
//
// ALGORITHM
//
// Events are processed in (y, x) order. An event is a point where something happens: one or more input
// vertices, or a crossing found earlier. The active edge list (`act`) holds the edges that cross the sweep
// line, left to right. Every event is handled by one rule (`handlePoint`): remove the active edges that
// arrive at the point, whether they end there or pass through, and insert the edges that leave it, sorted
// by direction. An edge that passes through is replaced by a new edge piece below the point.
// `handleVertex` is a faster path for the common event, a single vertex with only its own two edges
//
// Each interval between adjacent active edges has a winding number: the number of edges to its left that
// run downwards along their contour, minus those that run upwards. The fill rule turns that into inside or
// outside. A region is a maximal run of inside intervals; it carries a chain, the vertices on its
// boundary above the sweep line that are not yet triangulated. The chain keeps straight and reflex corners as seen from
// below: when a new vertex makes a convex corner at an end, the corner is cut off as a triangle
//
// Crossings are found the Bentley-Ottmann way: whenever two edges become adjacent in the active list,
// they are tested, and if they must cross below the sweep line the crossing point is queued as an event
//
// ROBUSTNESS
//
// Coordinates of crossings are rounded to doubles. To keep predicates consistent, an edge piece keeps
// the endpoints of the input edge it was cut from (TOP, LO), and every orientation test uses that
// original line, never the rounded piece. Edges that are concurrent or collinear at an event are gathered
// by testing the original lines too (`concurrent`, `sameLine`)
//
// Not re-entrant: all working memory is at module level and reused between calls

let cap = 0; // input vertex and edge capacity
let X: Float64Array;
let Y: Float64Array;
let VE0: Int32Array; // the two edges incident to each input vertex
let VE1: Int32Array;
let UP: Int32Array; // per edge: first endpoint in sweep order
let LO: Int32Array; // per edge: second endpoint
let TOP: Int32Array; // original upper vertex, used with LO for line tests
let SPLIT: Float64Array; // last split of each edge in this sweep
let ORDER: Int32Array; // input vertices in sweep order
let ORDER2: Int32Array; // sort buffer; afterwards the inverse of ORDER
let POS: Int32Array; // per edge: its index in `act` when it was last placed
let K0: Uint32Array; // radix sort keys, and a second buffer to sort into
let K1: Uint32Array;
const counts = new Int32Array(256); // radix sort digit histogram
let act: Int32Array; // active edge list, left to right
let WIND: Int8Array; // per edge: +1 if it runs downwards along its contour, -1 if upwards
let windOf: Int32Array; // per active edge: winding number of the interval to its right
let regionOf: Int32Array; // per active edge: region of that interval, or -1 if outside
// Per region: the chain nodes at its left and right end, and the node of the most recently added vertex,
// which a split connects to
let regLeft: Int32Array;
let regRight: Int32Array;
let regLast: Int32Array;
// Chains are doubly linked lists of nodes: vertex, previous node, next node (-1 at an end)
let cv: Int32Array;
let cp: Int32Array;
let cn: Int32Array;
let numVertices = 0; // input vertices followed by intersections in output order
let splits = 0; // serial number shared by all edge splits in this sweep
let na = 0; // number of active edges
let numRegions = 0;
let numNodes = 0; // chain nodes allocated
let nonzero = false; // fill rule of the current call
let out: number[] = []; // triangles of the current call
let filled = 0; // entries of `out` written so far
// `out` starts as a slice of this array of zeros at its expected length: much cheaper in V8 than growing
// an array by pushing
const zeros: number[] = [];
let added: number[] = []; // x, y of each vertex added at a crossing, in output order
// Scratch for `handlePoint`, describing the point being processed:
const leaving: number[] = []; // edges that leave it, left to right
const leavingWind: number[] = []; // winding number of the interval to the right of each
const here: number[] = []; // input vertices located at it

// Pending crossing events: a binary min-heap ordered by (y, x), stored as parallel arrays. Entry i
// says that active edges heapA[i] and heapB[i], adjacent when it was pushed, meet at (heapX[i], heapY[i]).
// Only the first heapSize entries are live. Keep the storage across pops and calls
let heapSize = 0;
const heapX: number[] = [];
const heapY: number[] = [];
const heapA: number[] = [];
const heapB: number[] = [];
const heapStamp: number[] = [];

/**
 * Diagnostics for the last call. `reason` says why it returned null. `leftover` counts chain corners
 * that had to be fanned out at a closing vertex because a rounded crossing left them unresolved, and
 * `widened` counts ending edges found outside the range located for their point; both are zero unless
 * rounding of crossing coordinates interfered
 */
export const why = {reason: '', leftover: 0, widened: 0};

// Input edges keep their slots. Only coordinates, regions and chains can grow during a sweep
function alloc(size: number) {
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

function growInts(old: Int32Array) {
    const more = new Int32Array(2 * old.length);
    more.set(old);
    return more;
}

function growPoints() {
    const x = new Float64Array(2 * X.length), y = new Float64Array(2 * Y.length);
    x.set(X); y.set(Y);
    X = x; Y = y;
}

/** True if (ax, ay) precedes (bx, by) in sweep order */
function above(ax: number, ay: number, bx: number, by: number) {
    return ay < by || (ay === by && ax < bx);
}

/**
 * Which side of edge e the point is on: < 0 if e passes left of it, > 0 if right, 0 if through it.
 * Evaluated on the line of the input edge that e is a piece of
 */
function side(e: number, px: number, py: number) {
    const a = TOP[e], b = LO[e];
    return (X[b] - X[a]) * (py - Y[a]) - (Y[b] - Y[a]) * (px - X[a]);
}

/**
 * True if the lines of edges e, f and g pass through one common point. Computed from the input lines
 * (a 3x3 determinant), not from a rounded crossing point, so that all edges meeting at one crossing are
 * handled in the same event
 */
function concurrent(e: number, f: number, g: number) {
    const e1 = TOP[e], e2 = LO[e], f1 = TOP[f], f2 = LO[f], g1 = TOP[g], g2 = LO[g];
    const a1 = Y[e2] - Y[e1], b1 = X[e1] - X[e2], c1 = a1 * X[e1] + b1 * Y[e1];
    const a2 = Y[f2] - Y[f1], b2 = X[f1] - X[f2], c2 = a2 * X[f1] + b2 * Y[f1];
    const a3 = Y[g2] - Y[g1], b3 = X[g1] - X[g2], c3 = a3 * X[g1] + b3 * Y[g1];
    return a1 * (b2 * c3 - b3 * c2) - b1 * (a2 * c3 - a3 * c2) + c1 * (a2 * b3 - a3 * b2) === 0;
}

/** True if edges e and f are collinear */
function sameLine(e: number, f: number) {
    const a = TOP[f], b = LO[f];
    return side(e, X[a], Y[a]) === 0 && side(e, X[b], Y[b]) === 0;
}

// Only trust the queued position if its outside neighbors clearly bracket the point
// Cancellation triggers a search. The incidence tests themselves still use exact zero
const SIDE_MARGIN = Math.sqrt(Number.EPSILON);
function clearSide(e: number, x: number, y: number, sign: number) {
    const a = TOP[e], b = LO[e];
    const u = (X[b] - X[a]) * (y - Y[a]), v = (Y[b] - Y[a]) * (x - X[a]);
    return sign * (u - v) > (Math.abs(u) + Math.abs(v)) * SIDE_MARGIN;
}

/** Binary search: index in `act` of the first active edge that is not left of the point */
function findPos(px: number, py: number) {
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

/** Allocate a chain node. Nodes are never freed within a call */
function node(v: number, prev: number, next: number) {
    if (numNodes === cv.length) {
        cv = growInts(cv); cp = growInts(cp); cn = growInts(cn);
    }
    const k = numNodes++;
    cv[k] = v; cp[k] = prev; cn[k] = next;
    return k;
}

/** Turn at b along the chain a, b, c: > 0 if the corner is convex as seen from below, 0 if straight */
function bends(a: number, b: number, c: number) {
    const dx = X[b] - X[a], dy = Y[b] - Y[a];
    const turn = dx * (Y[c] - Y[b]) - dy * (X[c] - X[b]);
    // Subtracting a distant b can erase the separation between a and c
    if (turn === 0 && Math.abs(X[a] - X[c]) + Math.abs(Y[a] - Y[c]) < Number.EPSILON * (Math.abs(dx) + Math.abs(dy))) {
        return dx * (Y[c] - Y[a]) - dy * (X[c] - X[a]);
    }
    return turn;
}

/** Emit triangle a, b, c in output indices */
function triangle(a: number, b: number, c: number) {
    out[filled] = a; out[filled + 1] = b; out[filled + 2] = c;
    filled += 3;
}

/**
 * Node k was just appended at the right end of a chain. Cut off the corners to its left while they are
 * strictly convex. Keep straight corners so later triangles share the same edge endpoints
 */
function cutLeftwards(k: number) {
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

/** Mirror image of cutLeftwards: node k was just prepended at the left end */
function cutRightwards(k: number) {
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

/** Add vertex v at the right end of region r's chain and triangulate what it makes convex */
function appendRight(r: number, v: number) {
    const k = node(v, regRight[r], -1);
    cn[regRight[r]] = k;
    regRight[r] = regLast[r] = k;
    cutLeftwards(k);
}

/** Add vertex v at the left end of region r's chain and triangulate what it makes convex */
function prependLeft(r: number, v: number) {
    const k = node(v, -1, regLeft[r]);
    cp[regLeft[r]] = k;
    regLeft[r] = regLast[r] = k;
    cutRightwards(k);
}

/** Queue an event at (x, y) for adjacent active edges a and b (heap insert, sift up) */
function pushCrossing(x: number, y: number, a: number, b: number) {
    let i = heapSize++;
    while (i > 0) {
        const parent = (i - 1) >> 1;
        if (!above(x, y, heapX[parent], heapY[parent])) break;
        heapX[i] = heapX[parent]; heapY[i] = heapY[parent]; heapA[i] = heapA[parent]; heapB[i] = heapB[parent]; heapStamp[i] = heapStamp[parent];
        i = parent;
    }
    heapX[i] = x; heapY[i] = y; heapA[i] = a; heapB[i] = b; heapStamp[i] = splits;
}

/** Remove the earliest queued event (heap extract-min, sift down). The caller reads it first */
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

/**
 * Test the adjacent active edges at act[i] and act[i + 1], with the sweep at (px, py), and queue an event
 * if they meet below it. They do exactly when the lower endpoint that comes first in sweep order is on
 * the wrong side of the other edge, or on it. `leaving` says both edges leave the current point, where
 * they cannot cross again
 *
 * This runs for every new adjacency and almost always finds nothing, so only the test is here; the rest
 * is in `noteCrossing`
 */
function checkCrossing(i: number, px: number, py: number, leaving: boolean) {
    if (i < 0 || i + 1 >= na) return;
    const e = act[i], f = act[i + 1];
    const a = LO[e], b = LO[f];
    const ax = X[a], ay = Y[a], bx = X[b], by = Y[b];
    if (ax === bx && ay === by) return;
    // kept short, as nearly every pair stops here: the rest is in its own function
    const eFirst = ay < by || (ay === by && ax < bx);
    const g = eFirst ? f : e, t = TOP[g], u = LO[g], tx = X[t], ty = Y[t];
    const s = eFirst ? (Y[u] - ty) * (ax - tx) - (X[u] - tx) * (ay - ty) : (X[u] - tx) * (by - ty) - (Y[u] - ty) * (bx - tx);
    if (s >= 0) noteCrossing(e, f, a, b, eFirst, s, px, py, leaving);
}

/**
 * Queue the event where edges e and f meet. s is the orientation value from `checkCrossing`: zero means
 * an endpoint lies on the other edge (a touch, queued at that endpoint); otherwise the intersection of
 * the two input lines is computed and clamped to the range it must lie in
 */
function noteCrossing(e: number, f: number, a: number, b: number, eFirst: boolean, s: number, px: number, py: number, leaving: boolean) {
    if (s === 0) {
        // Edges diverging from a common origin cannot meet a second time
        if (leaving && X[TOP[e]] === X[TOP[f]] && Y[TOP[e]] === Y[TOP[f]] && leavesLeft(e, f)) return;
        // the end is on the other edge: that edge has to be taken there too, when the end is reached
        if (eFirst) pushCrossing(X[a], Y[a], e, f); else pushCrossing(X[b], Y[b], e, f);
        return;
    }

    // where the lines of the two edges meet
    const a1 = TOP[e], a2 = LO[e], b1 = TOP[f], b2 = LO[f];
    const ax = X[a1], ay = Y[a1], bx = X[a2], by = Y[a2], cx = X[b1], cy = Y[b1], dx = X[b2], dy = Y[b2];
    const o3 = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx);
    const o4 = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx);
    const t = o3 / (o3 - o4);
    let x = ax + t * (bx - ax), y = ay + t * (by - ay);

    // rounding can put that outside of where it has to be: from the point to the first lower end;
    // and two edges that start at the same point have their one crossing there
    const first = eFirst ? a : b, c = UP[e], d = UP[f];
    if (!above(px, py, x, y) || (X[c] === X[d] && Y[c] === Y[d])) {
        if (leaving) return;
        x = px; y = py;
    } else if (above(X[first], Y[first], x, y)) { x = X[first]; y = Y[first]; }
    pushCrossing(x, y, e, f);
}

/** True if edge a leaves a common point strictly left of edge b, comparing the directions of their lines */
function leavesLeft(a: number, b: number) {
    const a1 = TOP[a], a2 = LO[a], b1 = TOP[b], b2 = LO[b];
    const dx = X[a2] - X[a1], dy = Y[a2] - Y[a1];
    const turn = dx * (Y[b2] - Y[b1]) - dy * (X[b2] - X[b1]);
    if (turn === 0 && X[a1] === X[b1] && Y[a1] === Y[b1]) {
        return dx * (Y[b2] - Y[a2]) < dy * (X[b2] - X[a2]);
    }
    return turn < 0;
}

/** Move act[from..end) so that it starts at index `to`, updating POS. Used to insert and remove edges */
function moveEdges(to: number, from: number, end: number) {
    const by = to - from;
    if (by < 0) for (let i = from; i < end; i++) { const e = act[i]; act[i + by] = e; POS[e] = i + by; }
    else for (let i = end - 1; i >= from; i--) { const e = act[i]; act[i + by] = e; POS[e] = i + by; }
}

/**
 * Sort ORDER[0..m) into (y, x) order by merge sort, with runs of 16 sorted by insertion first. Stable:
 * vertices at the same point keep their input order. For coordinates that are not small integers
 */
function sortOrder(m: number) {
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

/**
 * Sort ORDER[0..m) into (y, x) order for integer coordinates. The key of a vertex is its row-major index
 * in the bounding box (corner minX, minY; width w; `size` grid points, at most 2^32), sorted by insertion
 * for m <= 48 and otherwise by LSD radix sort, one pass per byte of the key that is in use. Stable
 */
function sortOrderInts(m: number, minX: number, minY: number, w: number, size: number) {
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

/**
 * Sort ORDER[0..m) into (y, x) order, choosing the method: insertion sort for m <= 48, `sortOrderInts`
 * for integer coordinates whose bounding box has at most 2^32 grid points, else `sortOrder`
 */
function sortVertices(m: number) {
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

/** Apply the fill rule: is an interval with this winding number inside? */
function inside(wind: number) {
    return nonzero ? wind !== 0 : (wind & 1) !== 0;
}

/**
 * Split region a at vertex v, which lies inside it. The diagonal goes to a's most recent vertex, which v
 * can see. Region a keeps the chain up to that vertex and gains v; the new region gets v followed by the
 * rest of the chain. Returns the new region, which is the right-hand part
 */
function splitRegion(a: number, v: number) {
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

/**
 * Merge region b into region a, its left neighbour. Precondition: the same vertex was just appended to
 * a's chain and prepended to b's. The chains are linked at that vertex, dropping b's copy
 */
function joinRegions(a: number, b: number) {
    const va = regRight[a], vb = regLeft[b], after = cn[vb];
    cn[va] = after; cp[after] = va;
    regRight[a] = regRight[b];
    regLast[a] = va;
}

/**
 * Fast path of `handlePoint` for the common event: a single input vertex v at (px, py) with no other
 * edge through the point. act[lo..hi) are the active edges that end at v (none, one or two)
 *
 *   regular  one edge ends, one begins    the new edge takes over the slot, winding number and region
 *   start    both begin                   a region opens, splits, or nothing changes (both sides alike)
 *   end      both finish                  a region closes, or its two neighbours merge
 *
 * Returns false, having changed nothing, if the event is not of this form; the caller then uses
 * `handlePoint`
 */
function handleVertex(px: number, py: number, v: number, lo: number, hi: number) {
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

/**
 * Region r closes at vertex v. In exact arithmetic appending v consumes the whole chain. A rounded
 * crossing point can leave a corner marginally reflex, which blocks the corners before it. Since v is
 * below everything that remains, the remainder is triangulated as a fan from v. Counted in `why.leftover`
 */
function fanLeftover(r: number, v: number) {
    for (let c = regLeft[r], last = regRight[r]; cn[c] !== last; c = cn[c]) {
        if (bends(cv[c], cv[cn[c]], v) !== 0) triangle(cv[c], cv[cn[c]], v);
        why.leftover++;
    }
}

/**
 * The general event handler. At (px, py) there are `count` input vertices, listed in `here`, and the
 * active edges act[lo..hi) arrive at the point, ending there or passing through. `rep` is the vertex
 * that represents the point in the output
 *
 * Steps: collect the edges that leave the point (edges starting at its vertices, plus a new piece for
 * each edge passing through) and sort them by direction; check that winding numbers are consistent
 * across the point; close the regions that end between arriving boundaries; continue, merge or split
 * the regions on either side; replace the arriving edges with the leaving ones; test the new
 * adjacencies for crossings
 *
 * Returns false, with `why.reason` set, if the state is inconsistent
 */
function handlePoint(px: number, py: number, rep: number, count: number, lo: number, hi: number) {
    // edges that leave the point: those of the vertices here that start at them...
    let k = 0;
    for (let i = 0; i < count; i++) {
        const v = here[i], e0 = VE0[v], e1 = VE1[v];
        for (let s = 0; s < 2; s++) {
            const e = s ? e1 : e0;
            if (UP[e] === v) leaving[k++] = e;
            else {
                // One that ends here is among the ones found coming down, unless rounding has put it
                // on the wrong side of a neighbor: then everything up to it counts as coming down here too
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
    // ...and the rest of the ones that go through it
    for (let j = lo; j < hi; j++) {
        const e = act[j], w = LO[e];
        if (X[w] === px && Y[w] === py) continue; // ends here
        // Advance the remaining piece in place. Its original line and lower endpoint stay fixed
        UP[e] = rep;
        SPLIT[e] = ++splits;
        leaving[k++] = e;
    }
    // in order of direction (insertion sort: there are few)
    for (let i = 1; i < k; i++) {
        const e = leaving[i];
        let j = i - 1;
        while (j >= 0 && leavesLeft(e, leaving[j])) { leaving[j + 1] = leaving[j]; j--; }
        leaving[j + 1] = e;
    }

    const m = hi - lo;
    if (m === 0 && k === 0) return true;

    // the gaps on either side of the edges coming down (the same one, if there are none)
    const windLeft = lo > 0 ? windOf[act[lo - 1]] : 0, windRight = hi > 0 ? windOf[act[hi - 1]] : 0;
    const inLeft = inside(windLeft), inRight = inside(windRight);

    // the winding numbers between the edges that leave have to end up at that of the gap on the right
    let wind = windLeft, boundariesLeaving = 0;
    for (let i = 0, was = inLeft; i < k; i++) {
        wind += WIND[leaving[i]];
        leavingWind[i] = wind;
        const now = inside(wind);
        if (now !== was) boundariesLeaving++;
        was = now;
    }
    if (wind !== windRight) { why.reason = 'winding numbers at a point do not add up'; return false; }

    // Regions between boundaries that come down close. `a` is the region that ends at the point on its
    // right, `b` the one that ends at it on its left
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
    let renamed = -1; // a region that the gaps further right have to go from
    if (boundaries > 0) {
        if (inRight) { b = regionOf[act[hi - 1]]; prependLeft(b, rep); }
        if (boundariesLeaving === 0 && a >= 0) {
            // no boundary leaves the point: the two become one
            joinRegions(a, b);
            renamed = b;
            b = a;
        }
    } else if (inLeft) {
        a = b = regionOf[act[lo - 1]];
        if (boundariesLeaving > 0) {
            // the point is inside a region, which the boundaries leaving it split in two
            renamed = a;
            b = splitRegion(a, rep);
        }
    }

    // the edges and the gaps to their right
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

    // new neighbors may cross further down
    checkCrossing(lo - 1, px, py, false);
    for (let i = lo; i < lo + k - 1; i++) checkCrossing(i, px, py, true);
    if (k > 0) checkCrossing(lo + k - 1, px, py, false);
    return true;
}

/**
 * @param data flat vertex coordinates, `dim` numbers per vertex (x and y first)
 * @param holeIndices vertex index at which each contour after the first starts
 * @param dim number of coordinates per vertex in `data`
 * @param rule fill rule (defaults to nonzero)
 * @param order sweep order from the planar attempt on this input
 * @returns `vertices` is `data` itself if no
 *     vertex was added, else a new Float64Array with the added vertices appended (extra coordinates 0);
 *     null on failure, with `why.reason` set
 */
export default function crossing<T extends NumericArray>(
    data: T,
    holeIndices?: NumericArray | null,
    dim = 2,
    rule: FillRule = 'nonzero',
    order: Int32Array | null = null
): Triangulation<T> | null {
    const n = data.length / dim | 0;
    why.reason = ''; why.leftover = why.widened = 0;
    nonzero = rule === 'nonzero';
    if (n < 3 || n * dim !== data.length) { why.reason = 'fewer than 3 vertices'; return null; }
    if (2 * n + 64 > cap) alloc(2 * n + 64);

    // contours, without points that repeat the one before; every vertex left gets its two edges
    const numHoles = holeIndices ? holeIndices.length : 0;
    let m = 0;
    splits = 0;
    for (let h = 0; h <= numHoles; h++) {
        const from = h === 0 ? 0 : holeIndices![h - 1], to = h === numHoles ? n : holeIndices![h];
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
            // drop a closing point: find the vertex before it
            let p = first;
            while (VE1[p] !== last) p = VE1[p];
            last = p;
            count--;
        }
        if (count < 3) continue; // no area
        VE1[last] = first;
        // edge i runs from vertex i to the next one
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
    // The planar order is stable and its high bit can mark a coincident successor
    // Dropping repeated points or short contours changes the permutation
    if (order && m === n && m <= order.length) {
        for (let i = 0; i < m; i++) ORDER[i] = order[i] & 0x7fffffff;
    } else sortVertices(m);

    // Which end of each edge is the upper one, from the places of the two in the order: picked with a mask
    // rather than a test, which the processor can't guess the outcome of. (The two are never at the same
    // point, so their places say which comes first.)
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
    // The result starts out at the size it has if nothing crosses (two triangles fewer than vertices for
    // one contour, two more for every further one), as a copy of a stretch of zeros: growing it as it fills
    // would copy it again and again. With crossings it grows past that
    const expected = 3 * (m + 2 * numHoles);
    while (zeros.length < expected) zeros.push(0);
    out = zeros.slice(0, expected);
    filled = 0;
    added = [];
    heapSize = 0;

    let k = 0, lastX = NaN, lastY = NaN, lastRep = -1;
    while (k < m || heapSize > 0) {
        // Most points by far are one vertex where an edge ends and the next one of its contour goes on, with
        // no crossing or touch noted there, and the edge where it was put: that is done right here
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
                    // both of its edges start, where the vertex is among the active edges and on none of
                    // them; or both end, next to each other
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

        // the next point: of a vertex or a crossing, whichever comes first
        let px = 0, py = 0;
        if (heapSize > 0 && (k >= m || above(heapX[0], heapY[0], X[ORDER[k]], Y[ORDER[k]]))) { px = heapX[0]; py = heapY[0]; } else { px = X[ORDER[k]]; py = Y[ORDER[k]]; }

        // everything at it: vertices, edges that pass through it, and pairs of edges that cross at it
        let count = 0;
        while (k < m && X[ORDER[k]] === px && Y[ORDER[k]] === py) here[count++] = ORDER[k++];
        // The edges at the point are found from one that ends at a vertex here, whose place among the active
        // ones is kept; with none, by where the point is among the edges
        let lo = -1, hi = 0, any = count > 0;
        if (any) {
            const v = here[0];
            let e = VE0[v];
            if (UP[e] === v) e = VE1[v];
            if (UP[e] !== v) {
                const hint = POS[e];
                if (hint < na && act[hint] === e) lo = hint;
            }
            // A single vertex with no crossing or touch noted at its point has only its own edges there:
            // an edge through it would have been a neighbor of one that ends at it, and noted when it became
            // one. Only where both edges start does the point have to be looked up among the others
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
            // Even a pair that is adjacent again can refer to pieces that have already ended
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
            // others through the point where the two meet (which two on one line don't say anything about)
            if (leavesLeft(e, f) || leavesLeft(f, e)) {
                while (lo > 0 && concurrent(e, f, act[lo - 1])) lo--;
                while (hi < na && concurrent(e, f, act[hi])) hi++;
            }
        }
        if (!any) continue;
        // an edge on the same line as a neighbor that is at the point is at it too, whatever rounding says
        if (hi > lo) {
            while (lo > 0 && sameLine(act[lo - 1], act[lo])) lo--;
            while (hi < na && sameLine(act[hi - 1], act[hi])) hi++;
        }

        let rep = count > 0 ? here[0] : px === lastX && py === lastY ? lastRep : -1;
        if (rep < 0) {
            // n edges cross in at most n (n - 1) / 2 places: more than that, and rounding has the sweep going in circles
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

    // the input's vertices, then the added ones (with zeros for any further coordinates)
    const vertices = new Float64Array(data.length + added.length / 2 * dim);
    for (let i = 0; i < data.length; i++) vertices[i] = data[i];
    for (let i = 0, j = data.length; i < added.length; i += 2, j += dim) { vertices[j] = added[i]; vertices[j + 1] = added[i + 1]; }
    return {triangles: out, vertices};
}
