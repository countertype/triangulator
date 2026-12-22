import type {NumericArray, FillRule, Triangulation} from './types.js';
import precise, {queue} from './precise.js';
import {prepareOrder, outputBuffer} from './planar.js';
// The full sweep merges two streams in (y,x) order, input vertices and
// intersections of adjacent edges. An event replaces a contiguous active
// range with departures sorted by angle. Each edge stores the winding and
// region of the gap on its right. Only changes in fill extend a chain.
//
// TOP and LO are immutable. Splitting an edge invalidates queued pairs
// through its generation stamp. See docs/README.md for the sweep invariants.
// Workspaces are reused across non-overlapping calls.

// The fast pass can abandon a rounded event and replay from the input
// permutation. Only the replay uses exact homogeneous points for cuts.
let retry = false;
// Contour edge i runs from vertex i to its successor. PREV points to the
// preceding edge. TOP and LO store the two endpoints in sweep order.
// Active edges own the winding and region of the gap to their right.
// Edge slots are bounded by the input. Regions and chain nodes grow
// with intersections, so keep them in reusable, dynamically sized arrays.
let X: Float64Array, Y: Float64Array, SPLIT: Float64Array;
let PREV = new Int32Array(0), LO: Int32Array, TOP: Int32Array, ORDER: Int32Array, POS: Int32Array;
let act: Int32Array, WIND: Int8Array, windOf: Int32Array, regionOf: Int32Array;
const regLeft: number[] = [], regRight: number[] = [], regLast: number[] = [];
const cv: number[] = [], cp: number[] = [], cn: number[] = [];
let splits = 0; // serial number shared by all edge splits in this sweep
let na = 0; // number of active edges
let staleFrom = Infinity; // first slot whose cached POS may be stale
let numRegions = 0;
let numNodes = 0; // chain nodes allocated
let nonzero = false; // fill rule of the current call
let out: number[] = []; // triangles of the current call
let filled = 0; // entries of `out` written so far
// Scratch for `handlePoint`, describing the point being processed:
const leaving: number[] = []; // edges leaving the current event, left to right
type Crossing = {x: number, y: number, a: number, b: number, stamp: number};
const {items: heap, push, pop} = queue<Crossing>((a, b) => above(a.x, a.y, b.x, b.y));

// Diagnostics count incomplete closes and inconsistent arrival ranges
// encountered in the fast pass, even when the exact replay succeeds.
export const why = {reason: '', leftover: 0, widened: 0};

function grow(old: Float64Array) {
    const more = new Float64Array(2 * old.length);
    more.set(old);
    return more;
}

/** True if (ax, ay) precedes (bx, by) in sweep order */
const above = (ax: number, ay: number, bx: number, by: number) => ay < by || (ay === by && ax < bx);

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

function endOfRun(i: number, x: number, y: number) {
    while (i < na && side(act[i], x, y) === 0) i++;
    return i;
}

function openRegion(v: number) {
    const r = numRegions++, k = numNodes++;
    cv[k] = v;
    regLeft[r] = regRight[r] = regLast[r] = k;
    return r;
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

// Cut inward from either end. Keep straight corners so neighbors share
// complete edges. When a cut consumes the old endpoint, reuse its slot.
function extend(r: number, right: boolean, v: number, turn?: typeof bends) {
    const inward = right ? cp : cn, ends = right ? regRight : regLeft;
    // Only links between the two endpoints belong to this chain.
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
    const eFirst = ay < by || (ay === by && ax < bx);
    const g = eFirst ? f : e, t = TOP[g], u = LO[g], tx = X[t], ty = Y[t];
    const s = eFirst ? (Y[u] - ty) * (ax - tx) - (X[u] - tx) * (ay - ty) : (X[u] - tx) * (by - ty) - (Y[u] - ty) * (bx - tx);
    if (!Number.isFinite(s)) retry = true;
    else if (s >= 0) noteCrossing(e, f, a, b, eFirst, s, px, py, leaving);
}

/**
 * Queue the event where edges e and f meet. s is the orientation value from `checkCrossing`: zero means
 * an endpoint lies on the other edge (a touch, queued at that endpoint); otherwise the intersection of
 * the two input lines is checked against the open interval of possible events
 */
function noteCrossing(e: number, f: number, a: number, b: number, eFirst: boolean, s: number, px: number, py: number, leaving: boolean) {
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

function leavesLeft(a: number, b: number) {
    const a1 = TOP[a], a2 = LO[a], b1 = TOP[b], b2 = LO[b];
    const dx = X[a2] - X[a1], dy = Y[a2] - Y[a1];
    const turn = dx * (Y[b2] - Y[b1]) - dy * (X[b2] - X[b1]);
    if (turn === 0 && X[a1] === X[b1] && Y[a1] === Y[b1]) {
        return dx * (Y[b2] - Y[a2]) < dy * (X[b2] - X[a2]);
    }
    return turn < 0;
}

// Shift the block in one operation. POS entries serve as checked hints
// until the next grouped event, when the shifted suffix is reindexed.
function moveEdges(to: number, from: number) {
    if (from === na) return;
    act.copyWithin(to, from, na);
    staleFrom = Math.min(staleFrom, to);
}

/** Apply the fill rule: is an interval with this winding number inside? */
const inside = (wind: number) => nonzero ? wind !== 0 : (wind & 1) !== 0;

/**
 * Split region a at vertex v, which lies inside it. The diagonal goes to a's most recent vertex, which v
 * can see. Region a keeps the chain up to that vertex and gains v; the new region gets v followed by the
 * rest of the chain. Returns the new region, which is the right-hand part
 */
function splitRegion(a: number, v: number, turn?: typeof bends) {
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

// An isolated pair can change winding without changing the fill. In
// that case both sides keep the same owner. Other pairs use the same
// region transitions as grouped events. Only decline before mutation.
function extremum(v: number, starts: boolean) {
    const p = PREV[v], x = X[v], y = Y[v];
    const lo = starts ? findPos(x, y) : Math.min(POS[p], POS[v]);
    if (starts) {
        const left = lo ? act[lo - 1] : -1, wind = lo ? windOf[left] : 0;
        // Strictly diverging rays cannot cross again. Collinear or
        // unresolved pairs need the grouped event and its contact tests.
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

// Collect departures from the input run and from active edges passing through.
function handlePoint(px: number, py: number, rep: number, start: number, end: number, lo: number, hi: number) {
    let k = 0;
    // A synthetic intersection of two edges has no input endpoints.
    // Both pieces retire together, before either new neighbor is queued.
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
                else if (POS[e] < lo || POS[e] >= hi || act[POS[e]] !== e) {
                    why.widened++;
                    return false;
                }
            }
        }
        // Through edges depart again with a new generation.
        for (let j = lo; j < hi; j++) {
            const e = act[j], w = LO[e];
            if (X[w] === px && Y[w] === py) continue; // ends here
            // Check candidates admitted beyond the defining pair, including
            // endpoint touches. A rounded concurrence can admit a distant line.
            const a = TOP[e], dx = X[w] - X[a], dy = Y[w] - Y[a];
            const bound = 16 * Number.EPSILON * ((Math.abs(px) + Math.abs(X[a])) * Math.abs(dy) +
                (Math.abs(py) + Math.abs(Y[a])) * Math.abs(dx));
            if (!(Math.abs(side(e, px, py)) <= bound)) return false;
            SPLIT[e] = ++splits;
            leaving[k++] = e;
        }
        // Most events have few departures, so sort them by direction in place.
        for (let i = 1; i < k; i++) {
            const e = leaving[i];
            let j = i - 1;
            while (j >= 0 && leavesLeft(e, leaving[j])) { leaving[j + 1] = leaving[j]; j--; }
            leaving[j + 1] = e;
        }
    }
    if (!replaceRange(rep, lo, hi, k)) return false;

    // Only the fast scheduler maintains the approximate crossing heap.
    checkCrossing(lo - 1, px, py, false);
    for (let i = lo; i < lo + k - 1; i++) checkCrossing(i, px, py, true);
    if (k > 0) checkCrossing(lo + k - 1, px, py, false);
    return true;
}

// Both schedulers supply an incoming range and angularly sorted departures.
function replaceRange(rep: number, lo: number, hi: number, k: number, turn?: typeof bends) {
    const m = hi - lo;
    // Exterior gaps keep their winding through the event.
    const windLeft = lo > 0 ? windOf[act[lo - 1]] : 0, windRight = hi > 0 ? windOf[act[hi - 1]] : 0;
    // A change of region marks a boundary. One region owns one
    // continuous run of filled gaps, so matching filled owners imply no boundary.
    const left = lo ? regionOf[act[lo - 1]] : -1;
    let right = left, arrived = false;
    if (left < 0 || left !== regionOf[act[hi - 1]]) for (let i = lo; i < hi; i++) {
        const next = regionOf[act[i]];
        if (next === right) continue;
        if (right >= 0) {
            extend(right, true, rep, turn);
            if (arrived && cn[regLeft[right]] !== regRight[right]) {
                why.leftover++;
                return false;
            }
        }
        right = next;
        arrived = true;
    }
    if (arrived && right >= 0) extend(right, false, rep, turn);

    // The final empty gap separates the right exterior from every
    // bounded run. If the left is filled and no gap is empty, it continues.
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
            // Both chains just received rep. Keep the left copy as the pivot.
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
        // Everything after the final empty gap belongs to the right exterior.
        if (i > empty) region = right;
        else if (!inside(windOf[e])) region = -1;
        else if (region < 0) region = openRegion(rep);
        act[lo + i] = e;
        POS[e] = lo + i;
        regionOf[e] = region;
    }
    if (oldRight !== right) {
        // The interior gaps in the same filled run change owner together.
        for (let i = lo + k; i < na && regionOf[act[i]] === oldRight; i++) regionOf[act[i]] = right;
    }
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
    retry = false;
    why.reason = ''; why.leftover = why.widened = 0;
    nonzero = rule === 'nonzero';
    if (n < 3 || n * dim !== data.length) { why.reason = 'fewer than 3 vertices'; return null; }
    if (n > PREV.length) {
        const size = Math.max(n, 2 * PREV.length), ints = () => new Int32Array(size);
        PREV = ints(); LO = ints(); TOP = ints(); ORDER = ints(); POS = ints();
        act = ints(); windOf = ints(); regionOf = ints();
        WIND = new Int8Array(size); SPLIT = new Float64Array(size);
        X = new Float64Array(size); Y = new Float64Array(size);
    }

    // PREV marks skipped vertices with -1. A ring's first vertex receives
    // a predecessor only after at least three distinct steps survive.
    const numHoles = holeIndices ? holeIndices.length : 0;
    if (!Number.isInteger(numHoles) || numHoles < 0) { why.reason = 'invalid contour count'; return null; }
    PREV.fill(-1, 0, n);
    for (let h = 0, from = 0; h <= numHoles; h++) {
        const to = h < numHoles ? holeIndices![h] : n;
        if (!Number.isInteger(to) || to < from || to > n) { why.reason = 'invalid contour offset'; return null; }
        let last = from;
        for (let i = from, j = from * dim; i < to; i++, j += dim) {
            const x = data[j], y = data[j + 1];
            if (!Number.isFinite(x) || !Number.isFinite(y)) { why.reason = 'coordinate that is not a finite number'; return null; }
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

    // Filtering preserves sweep order. Borrow POS as a visited flag.
    // Edge p runs down the sweep exactly when p was visited before v.
    if (!order || order.length < n) order = prepareOrder(data, dim, n);
    if (!order) return null;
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
    // Start near the planar bound and let intersections grow the array.
    out = outputBuffer(m + 2 * numHoles);
    filled = 0;
    const added: number[] = [];
    heap.length = 0;

    let k = 0, lastX = NaN, lastY = NaN;
    while (!retry && (k < m || heap.length > 0)) {
        // Handle isolated vertices directly. A tie or a stale position
        // falls through to the grouped lookup without consuming the vertex.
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

        // The shortcuts above verify edge IDs before committing. Repair
        // missed hints and retry this event before using POS for a queued pair.
        if (staleFrom < na) {
            for (let i = staleFrom; i < na; i++) POS[act[i]] = i;
            staleFrom = Infinity;
            continue;
        }

        // everything at it: vertices, edges that pass through it, and pairs of edges that cross at it
        const start = k;
        while (k < m && X[ORDER[k]] === px && Y[ORDER[k]] === py) k++;
        // hi < 0 means no input or live pair has established a range yet.
        // An input that only starts edges can have a valid empty range.
        let lo = na, hi = -1;
        if (k > start) {
            // Anchor at an ending edge when possible. Near a crossing the
            // rounded side tests alone can put the search in another gap.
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
            // Even a pair that is adjacent again can refer to pieces that have already ended
            if (SPLIT[e] > stamp || SPLIT[f] > stamp || i + 1 >= na || act[i] !== e || act[i + 1] !== f) continue;
            // Only the first live pair at a synthetic point needs a search,
            // and only if the neighbors fail to bracket the rounded point.
            if (hi < 0 && ((i > 0 && !clearSide(act[i - 1], px, py, -1)) ||
                (i + 2 < na && !clearSide(act[i + 2], px, py, 1)))) {
                const first = findPos(px, py), end = endOfRun(first, px, py);
                if (first < end) { lo = first; hi = end; }
            }
            lo = Math.min(lo, i); hi = Math.max(hi, i + 2);
            // others through the point where the two meet (which two on one line don't say anything about)
            if (leavesLeft(f, e) || leavesLeft(e, f)) {
                while (lo > 0 && concurrent(e, f, act[lo - 1])) lo--;
                while (hi < na && concurrent(e, f, act[hi])) hi++;
            }
        }
        if (hi < 0) continue;
        // an edge on the same line as a neighbor that is at the point is at it too, whatever rounding says
        if (hi > lo) {
            while (lo > 0 && sameLine(act[lo - 1], act[lo])) lo--;
            while (hi < na && sameLine(act[hi - 1], act[hi])) hi++;
        }

        let rep;
        if (k === start) {
            if (px === lastX && py === lastY) { retry = true; break; }
            // n edges cross in at most n (n - 1) / 2 places: more than that, and rounding has the sweep going in circles
            if (added.length > n * (n - 1)) { why.reason = 'more crossings than the edges can have'; return null; }
            rep = n + added.length / 2;
            if (rep === X.length) { X = grow(X); Y = grow(Y); }
            X[rep] = px; Y[rep] = py;
            added.push(px, py);
        } else rep = v;
        lastX = px; lastY = py;
        if (!handlePoint(px, py, rep, start, k, lo, hi)) { retry = true; break; }
    }
    if (retry) {
        // TOP, LO, PREV and ORDER are immutable after input preparation.
        na = numNodes = numRegions = filled = 0;
        added.length = out.length = 0;
        if (!precise(X, Y, n, ORDER.subarray(0, m), TOP, LO, PREV, act, leaving, out, added, replaceRange)) {
            why.reason = 'crossing mesh is not representable';
            return null;
        }
    }
    if (na !== 0) { why.reason = 'edges left at the end'; return null; }
    if (out.length !== filled) out.length = filled;

    if (added.length === 0) return {triangles: out, vertices: data};

    // the input's vertices, then the added ones (with zeros for any further coordinates)
    const vertices = new Float64Array(data.length + added.length / 2 * dim);
    vertices.set(data);
    for (let i = 0, j = data.length; i < added.length; i += 2, j += dim) { vertices[j] = added[i]; vertices[j + 1] = added[i + 1]; }
    return {triangles: out, vertices};
}
