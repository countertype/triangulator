// Sweep-line triangulation of one simple ring of at most SIZE vertices. Returns null if the ring is not
// simple (edges touch or cross, or a point is repeated), so that a more general method can take it
//
// Method. Vertices are processed in (y, x) order. The active edge list holds the edges that cross the
// sweep line, left to right. Since the ring is simple, the interval between active edges 2i and 2i + 1
// is inside the polygon; each such interval is a region. A region carries a chain: the vertices on its
// boundary above the sweep line that are not yet triangulated, left to right. The chain is kept reflex
// as seen from below, so whenever a new vertex makes a convex corner at an end of the chain, that corner
// is cut off as a triangle. Each vertex is one of three events:
//
//   regular  one edge ends, the next continues    the vertex is added to one end of a chain
//   start    both edges begin                     a region opens (outside) or is split in two (inside)
//   end      both edges finish                    a region closes, or two regions merge
//
// Simplicity check. Two edges can only cross if they are adjacent in the active list beforehand, so every
// pair is tested once, when it becomes adjacent (`apart`). This is the Shamos-Hoey argument
//
// Storage is allocated once for SIZE vertices and reused, which is a large part of the speed at this
// size. Not re-entrant. O(n^2) worst case from the insertion sort and the linear active list; n <= SIZE

/** Maximum number of vertices */
export const SIZE = 128;

/** Why the last call returned null: `shared` is true if two vertices had the same coordinates */
export const why = {shared: false};

const X = new Float64Array(SIZE);
const Y = new Float64Array(SIZE);
const ORDER = new Int32Array(SIZE); // vertices in sweep order
const RANK = new Int32Array(SIZE); // inverse of ORDER
// Edge i joins vertex i and the next vertex of the ring. UP is its first endpoint in sweep order, LO the
// other
const UP = new Int32Array(SIZE);
const LO = new Int32Array(SIZE);
const act = new Int32Array(SIZE + 2); // active edge list, left to right
const POS = new Int32Array(SIZE); // index of each active edge in `act`
const regs = new Int32Array(SIZE + 2); // regs[i] is the region between act[2i] and act[2i + 1]
// Per region: the chain nodes at its left and right end, and the node of the most recently added vertex
// (the "helper" that a split connects to)
const regLeft = new Int32Array(SIZE + 2);
const regRight = new Int32Array(SIZE + 2);
const regLast = new Int32Array(SIZE + 2);
// Chains are doubly linked lists of nodes: vertex, previous node, next node (-1 at an end). Nodes are
// never freed within a call
const cv = new Int32Array(3 * SIZE + 8);
const cp = new Int32Array(3 * SIZE + 8);
const cn = new Int32Array(3 * SIZE + 8);
// The result is a slice of this array of zeros, taken at its final length: that is much cheaper in V8
// than growing an array by pushing
/** @type {number[]} */
const template = [];
for (let i = 0; i < 3 * SIZE; i++) template.push(0);
/** @type {number[]} */
let out = template; // triangles of the current call
let count = 0; // entries of `out` written so far
let numNodes = 0; // chain nodes allocated so far

/** Which side of edge e vertex v is on: < 0 if e passes left of v, > 0 if right, 0 if through it */
function side(e, v) {
    const a = UP[e], b = LO[e];
    return (X[b] - X[a]) * (Y[v] - Y[a]) - (Y[b] - Y[a]) * (X[v] - X[a]);
}

/**
 * True if adjacent active edges e (left) and f (right) do not touch or cross below the sweep line. It is
 * enough to test the lower endpoint that comes first against the other edge. If they share their lower
 * endpoint, they must not be collinear
 */
function apart(e, f) {
    const a = LO[e], b = LO[f];
    if (a === b) {
        const c = UP[e], d = UP[f];
        return (X[a] - X[c]) * (Y[a] - Y[d]) - (Y[a] - Y[c]) * (X[a] - X[d]) !== 0;
    }
    return Y[a] < Y[b] || (Y[a] === Y[b] && X[a] < X[b]) ? side(f, a) > 0 : side(e, b) < 0;
}

/** Allocate a chain node */
function node(v, prev, next) {
    const k = numNodes++;
    cv[k] = v; cp[k] = prev; cn[k] = next;
    return k;
}

/**
 * Node k was just appended at the right end of a chain. Cut off the corners to its left while they are
 * convex as seen from below, emitting a triangle for each (none for a degenerate one, t = 0)
 */
function cutLeftwards(k) {
    const v = cv[k], vx = X[v], vy = Y[v];
    for (;;) {
        const j = cp[k];
        if (j < 0) return;
        const i = cp[j];
        if (i < 0) return;
        const a = cv[i], b = cv[j];
        const t = (X[b] - X[a]) * (vy - Y[b]) - (Y[b] - Y[a]) * (vx - X[b]);
        if (!(t >= 0)) return;
        if (t > 0) { out[count] = a; out[count + 1] = b; out[count + 2] = v; count += 3; }
        cn[i] = k; cp[k] = i;
    }
}

/** Mirror image of cutLeftwards: node k was just prepended at the left end */
function cutRightwards(k) {
    const v = cv[k], vx = X[v], vy = Y[v];
    for (;;) {
        const j = cn[k];
        if (j < 0) return;
        const i = cn[j];
        if (i < 0) return;
        const b = cv[j], c = cv[i];
        const t = (X[b] - vx) * (Y[c] - Y[b]) - (Y[b] - vy) * (X[c] - X[b]);
        if (!(t >= 0)) return;
        if (t > 0) { out[count] = v; out[count + 1] = b; out[count + 2] = c; count += 3; }
        cn[k] = i; cp[i] = k;
    }
}

/** Add vertex v at the right end of region r's chain and triangulate what it makes convex */
function appendRight(r, v) {
    const k = node(v, regRight[r], -1);
    cn[regRight[r]] = k;
    regRight[r] = regLast[r] = k;
    cutLeftwards(k);
}

/** Add vertex v at the left end of region r's chain and triangulate what it makes convex */
function prependLeft(r, v) {
    const k = node(v, -1, regLeft[r]);
    cp[regLeft[r]] = k;
    regLeft[r] = regLast[r] = k;
    cutRightwards(k);
}

/**
 * @param {ArrayLike<number>} data flat vertex coordinates of one ring of 3 to SIZE vertices
 * @param {number} dim number of coordinates per vertex
 * @returns {number[] | null} triangle vertex indices, or null if the ring is not simple (see `why`)
 */
export default function ring(data, dim) {
    const n = data.length / dim;
    why.shared = false;

    // Load the coordinates and insertion-sort the vertices into (y, x) order as they arrive
    for (let v = 0, j = 0; v < n; v++, j += dim) {
        const x = data[j], y = data[j + 1];
        if (typeof x !== 'number' || typeof y !== 'number' || !(x - x === 0) || !(y - y === 0)) return null;
        X[v] = x; Y[v] = y;
        let i = v - 1;
        while (i >= 0) {
            const u = ORDER[i], uy = Y[u];
            if (uy < y) break;
            if (uy === y) {
                const ux = X[u];
                if (ux < x) break;
                if (ux === x) { why.shared = true; return null; }
            }
            ORDER[i + 1] = u;
            i--;
        }
        ORDER[i + 1] = v;
    }
    // Orient every edge by sweep order. Selected with a sign mask instead of a branch, because the
    // direction of an edge is unpredictable
    for (let k = 0; k < n; k++) RANK[ORDER[k]] = k;
    for (let e = 0, f = 1; e < n; e++, f = f + 1 < n ? f + 1 : 0) {
        const fUpper = (RANK[f] - RANK[e]) >> 31; // -1 if f comes first, else 0
        UP[e] = (f & fUpper) | (e & ~fUpper);
        LO[e] = (e & fUpper) | (f & ~fUpper);
    }

    out = template.slice(0, 3 * (n - 2)); // a simple ring gives exactly n - 2 triangles
    count = 0; numNodes = 0;
    let na = 0, numRegions = 0; // active edges; regions created

    for (let k = 0; k < n; k++) {
        // Edge p arrives at v and edge v leaves it, in ring order
        const v = ORDER[k], p = v > 0 ? v - 1 : n - 1;
        const prevEnds = UP[p] === p, nextEnds = UP[v] !== v;

        if (prevEnds !== nextEnds) {
            // Regular vertex: `down` takes the place of the edge that ends. An edge at an odd position
            // is the right side of its region, at an even position the left side
            const down = prevEnds ? v : p, pos = POS[prevEnds ? p : v];
            act[pos] = down;
            POS[down] = pos;
            if (pos & 1) appendRight(regs[pos >> 1], v); else prependLeft(regs[pos >> 1], v);
            if ((pos > 0 && !apart(act[pos - 1], down)) || (pos + 1 < na && !apart(down, act[pos + 1]))) return null;

        } else if (!prevEnds) {
            // Start vertex. Find its position among the active edges; it must not lie on any of them
            let pos = 0;
            for (; pos < na; pos++) {
                const s = side(act[pos], v);
                if (s < 0) continue;
                if (!(s > 0)) return null;
                break;
            }
            // The turn at v decides which of its two edges is the left one (el)
            const q = v + 1 < n ? v + 1 : 0;
            const turn = (X[p] - X[v]) * (Y[q] - Y[v]) - (Y[p] - Y[v]) * (X[q] - X[v]);
            if (!(turn !== 0)) return null;
            const el = turn < 0 ? p : v, er = turn < 0 ? v : p;
            // Insert el, er at pos, and a new region at index g
            for (let i = na - 1; i >= pos; i--) { const e = act[i]; act[i + 2] = e; POS[e] = i + 2; }
            act[pos] = el; act[pos + 1] = er;
            POS[el] = pos; POS[er] = pos + 1;
            const g = (pos + 1) >> 1, r = numRegions++;
            for (let i = (na >> 1) - 1; i >= g; i--) regs[i + 1] = regs[i];
            regs[g] = r;
            na += 2;

            if ((pos & 1) === 0) {
                // v is outside: a new region opens between el and er, with v as its whole chain
                regLeft[r] = regRight[r] = regLast[r] = node(v, -1, -1);
            } else {
                // v is inside region a, which it splits. The diagonal goes to a's most recent vertex h,
                // which v can see. a keeps the chain up to h and gains v; the new region r, on the right,
                // gets v followed by the chain from a copy of h onwards
                const a = regs[g - 1], h = regLast[a];
                const h2 = node(cv[h], -1, cn[h]);
                if (cn[h] >= 0) cp[cn[h]] = h2;
                regRight[r] = regRight[a] === h ? h2 : regRight[a];
                const vl = node(v, h, -1), vr = node(v, -1, h2);
                cn[h] = vl; cp[h2] = vr;
                regRight[a] = regLast[a] = vl;
                regLeft[r] = regLast[r] = vr;
                cutLeftwards(vl);
                cutRightwards(vr);
            }
            if ((pos > 0 && !apart(act[pos - 1], el)) || (pos + 2 < na && !apart(er, act[pos + 2]))) return null;

        } else {
            // End vertex: its two edges must be adjacent in the active list
            const pp = POS[p], pv = POS[v], pos = pp < pv ? pp : pv;
            if (pp - pv !== 1 && pv - pp !== 1) return null;
            const g = (pos + 1) >> 1;
            if ((pos & 1) === 0) {
                // The region between them closes. Adding v must consume the whole chain
                const r = regs[g];
                appendRight(r, v);
                if (cn[regLeft[r]] !== regRight[r]) return null;
            } else {
                // The regions on either side, a and b, merge. Both receive v; then b's chain is linked on
                // after a's, dropping b's copy of v
                const a = regs[g - 1], b = regs[g];
                appendRight(a, v);
                prependLeft(b, v);
                const va = regRight[a], after = cn[regLeft[b]];
                cn[va] = after; cp[after] = va;
                regRight[a] = regRight[b];
                regLast[a] = va;
            }
            // Remove the two edges and one region. The edges that become adjacent are tested
            na -= 2;
            for (let i = g; i < na >> 1; i++) regs[i] = regs[i + 1];
            for (let i = pos; i < na; i++) { const e = act[i + 2]; act[i] = e; POS[e] = i; }
            if (pos > 0 && pos < na && !apart(act[pos - 1], act[pos])) return null;
        }
    }
    if (na !== 0) return null;
    if (count !== out.length) out.length = count; // fewer than n - 2 if degenerate triangles were skipped
    return out;
}
