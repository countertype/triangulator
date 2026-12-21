//! Triangulate contours that may share vertices. A crossing, overlap or fill-rule
//! disagreement returns false so the caller can run the full sweep
//!
//! Process vertices in (y, x) order. Active edges form a doubly linked list
//! between two vertical fences. Every other gap is an inside region. Its
//! chain holds the boundary above the sweep line still to be triangulated.
//! Pushing a vertex onto either end cuts off every newly convex corner
//!
//! An event replaces an edge, opens or splits a region, or closes or merges
//! regions. Consecutive vertices at the same point form one event. Incoming
//! edges must be contiguous and ordered, outgoing edges leave in angle order.
//! Reject zero-length edges and coincident directions
//!
//! At each event the vertex must lie strictly between its outside neighbors.
//! Edges about to cross are adjacent. After crossing they are out of order,
//! so they cannot accept a vertex between them and the endpoint test fails
//!
//! For nonzero fill, an outside gap must have winding zero. The edge on the
//! left of a filled gap therefore determines its winding (+1 or -1). Check
//! that the next edge cancels it whenever a new outside gap is created
//!
//! Both sizes use this event loop. A const parameter lets the compiler remove
//! hint maintenance and chain growth for small inputs

use crate::cdt::{Adjacency, Links, BOUNDARY};
use crate::fan::{self, Turns};
use crate::order;

// On an event, the next vertex has the same coordinates
const SAME: u32 = 1 << 31;

/// Vertex limit for linear searches and fixed chain rows
pub(crate) const SMALL: usize = 128;

/// Limit for the single-fan test outside the packed xy path in `short_ring`
const FAN_SIZE: usize = 8;

// A region opens or splits on a pair of outgoing edges. There are at most n/2
// such pairs, including at shared points. Give each small region a row with
// n places to prepend, 3n to the right and slack for a block copy.
// A split adds at most three entries (two ends and the duplicated pivot).
// A merge transfers entries from a retired region. Cuts only remove entries
const STRIDE: u32 = 4 * SMALL as u32 + 32;

/// The two incident edges in contour order. Bit zero says the previous edge ends
/// here, bit one says the following edge ends here
#[derive(Clone, Copy, Default)]
struct Event {
    vertex: u32, // input index, with SAME on all but the last vertex of a run
    prev: u32,
    kind: u32,
}

#[derive(Clone, Copy, Default)]
struct Span {
    up: u32, // upper and lower vertex; edge i runs from vertex i to the next in its contour
    lo: u32,
}

#[derive(Clone, Copy, Default)]
struct Edge {
    // Once inactive, left forwards a stale hint to the replacement or the left neighbor
    left: u32,
    right: u32,
    region: u32,      // the region it is a side of
    right_side: bool, // which side of its region it is
    active: bool,     // used to follow stale search hints
}

#[derive(Clone, Copy, Default)]
struct Region {
    lo: u32, // its chain is chains[lo..hi], from the vertex on its left side to the one on its right
    hi: u32,
    last: u32, // where the most recent vertex is in it
    base: u32, // the room it has is chains[base..end]
    end: u32,
}

// A thin triangle can wait for its neighbor while the sweep visits other
// regions. The two endpoints identify the diagonal left on the chain
#[derive(Clone, Copy)]
struct Pending {
    edge: u64,
    opposite: u32,
    slot: u32,
}

impl Pending {
    const NONE: Self = Self { edge: u64::MAX, opposite: 0, slot: 0 };

    // Input indices are below u32::MAX, so no diagonal matches NONE
    fn key(left: u32, right: u32) -> u64 {
        (left as u64) << 32 | right as u64
    }
}

/// What changes as the sweep goes through the vertices, apart from what is in the rows
#[derive(Clone, Copy)]
struct State {
    regions_used: u32,
    top: u32,         // how much of `chains` has been given out
    full: bool,       // there wasn't enough
    shared: bool,     // there has been such a point
    pending: Pending,
    triangles: usize, // number of initialized triples in the spare capacity
}

#[derive(Default)]
pub(crate) struct Planar {
    size: usize, // how many vertices there is room for
    pts: Vec<[f64; 2]>,
    // Small sorts use packed integer keys or exact f32 coordinate rows
    keys: Vec<i32>,
    xs: Vec<f32>,
    ys: Vec<f32>,
    // Radix sort scratch for larger inputs
    wide: Vec<u64>,
    spare: Vec<u64>,
    order: Vec<u32>, // scratch permutation for comparison sorts only
    rank: Vec<u32>,
    events: Vec<Event>,
    spans: Vec<Span>, // immutable endpoints, separate from the 16-byte active edges
    edges: Vec<Edge>,
    regions: Vec<Region>,
    chains: Vec<u32>,
    hints: Vec<u32>,
    ends: Vec<u32>,
    starts: Vec<u32>,
    /// After a run that took a polygon: it has vertices at the same point
    pub(crate) shared: bool,
    pub(crate) convex: bool,
}

impl<const FIXED: bool, A: Adjacency> Work<'_, FIXED, A> {
    #[inline(always)]
    fn p(&self, v: u32) -> [f64; 2] {
        *at!(self.pts, v)
    }

    /// < 0 if edge e passes to the left of vertex v, > 0 if to the right, 0 if through it
    #[inline(always)]
    fn side(&self, e: u32, v: u32) -> f64 {
        let edge = at!(self.spans, e);
        let (a, b, p) = (self.p(edge.up), self.p(edge.lo), self.p(v));
        (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])
    }

    /// vertex v is to the right of edge `left` and to the left of edge `right`, and on neither
    #[inline(always)]
    fn between(&self, v: u32, left: u32, right: u32) -> bool {
        (self.side(left, v) < 0.0) & (self.side(right, v) > 0.0)
    }

    /// Does the contour follow this edge in sweep order?
    #[inline(always)]
    fn down(&self, e: u32) -> bool {
        at!(self.spans, e).up == e
    }

    #[inline(always)]
    fn set_side(&mut self, e: u32, region: u32, right_side: bool) {
        let edge = at_mut!(self.edges, e);
        edge.region = region;
        edge.right_side = right_side;
    }

    /// Hint positions are bounded by the square root of the vertex count and fit in u32
    #[inline(always)]
    fn place(&self, v: u32) -> usize {
        (((self.p(v)[0] - self.hint_min) * self.hint_scale) as u32 as usize).min(self.places - 1)
    }

    /// Note that active edge e is near where vertex v is
    #[inline(always)]
    fn hint(&mut self, v: u32, e: u32) {
        let place = self.place(v);
        *at_mut!(self.hints, place) = e;
    }

    /// The two active edges next to each other that vertex v is strictly between, if there are such.
    /// Among few, looked for from the fence on the left. Among many, going through them all from one end
    /// is most of the work there is, so it is looked for from an active edge that was last seen near where
    /// v is, to the left or to the right as that edge is to the right or to the left of v. Whatever edge
    /// it starts from, what it comes to is two neighbors with v between them, which is all that is asked
    /// of where v is put
    #[inline(always)]
    fn locate(&self, v: u32, left: u32) -> Option<(u32, u32)> {
        if FIXED {
            let (mut l, mut e) = (left, at!(self.edges, left).right);
            let mut s = self.side(e, v);
            while s < 0.0 {
                l = e;
                e = at!(self.edges, e).right;
                s = self.side(e, v);
            }
            return if s > 0.0 { Some((l, e)) } else { None };
        }
        let mut e = *at!(self.hints, self.place(v));
        while !at!(self.edges, e).active {
            e = at!(self.edges, e).left;
        }
        let mut s = self.side(e, v);
        let mut l = e;
        if s < 0.0 {
            while s < 0.0 {
                l = e;
                e = at!(self.edges, e).right;
                s = self.side(e, v);
            }
        } else {
            loop {
                if e == left {
                    return None;
                }
                l = at!(self.edges, e).left;
                let side = self.side(l, v);
                if side < 0.0 {
                    break;
                }
                (e, s) = (l, side);
            }
        }
        if s > 0.0 {
            Some((l, e))
        } else {
            None
        }
    }

    /// Keep straight corners so adjacent triangles share edge endpoints.
    /// The reserved end slot lets us postpone writing v until the last cut
    // Let the WASM optimizer share this loop across call sites
    #[cfg_attr(not(target_arch = "wasm32"), inline(always))]
    fn cut(&mut self, lo: u32, hi: u32, right: bool, v: u32, mut incoming: u32) -> (u32, u32) {
        let d: isize = if right { 1 } else { -1 };
        let sign = d as f64;
        let mut e = (if right { hi - 1 } else { lo }) as isize;
        let mut count = hi - lo;
        let pv = self.p(v);
        while count >= 3 {
            let (b, a) = (*at!(self.chains, e - d), *at!(self.chains, e - 2 * d));
            let (pb, pa) = (self.p(b), self.p(a));
            let t = sign * ((pb[0] - pa[0]) * (pv[1] - pb[1]) - (pb[1] - pa[1]) * (pv[0] - pb[0]));
            if !(t > 0.0) {
                break;
            }
            let mut mid = b;
            let (first, third) = if right { (a, v) } else { (v, a) };
            if let Some(links) = self.adjacency.links() {
                // Prepending reverses the first two sides of the triangle.
                // In both directions edge 2 faces the next corner
                let edge = 3 * self.s.triangles as u32;
                let base = links.sides[(if right { e - 2 } else { e + 1 }) as usize];
                links.attach(base, edge + !right as u32);
                links.attach(incoming, edge + right as u32);
                incoming = edge + 2;
            } else if !FIXED && !cfg!(target_arch = "wasm32") {
                // The shared edge runs in the opposite direction in the saved triangle
                let (left, right_vertex) = if right { (a, b) } else { (b, a) };
                let pending = self.s.pending;
                if pending.edge == Pending::key(left, right_vertex) {
                    self.s.pending = Pending::NONE;
                    let pp = self.p(pending.opposite);
                    let (ax, ay) = (pa[0] - pv[0], pa[1] - pv[1]);
                    let (bx, by) = (pb[0] - pv[0], pb[1] - pv[1]);
                    let (dx, dy) = (pp[0] - pv[0], pp[1] - pv[1]);
                    let u = sign * (ax * dy - ay * dx);
                    let w = sign * (dx * by - dy * bx);
                    // Both replacement triangles must have positive area.
                    // Keep the old diagonal when the in-circle test ties
                    let inside = (ax * ax + ay * ay) * w + (bx * bx + by * by) * u > (dx * dx + dy * dy) * t;
                    let flip = (u > 0.) & (w > 0.) & inside;
                    self.triangles[pending.slot as usize][if right { 0 } else { 2 }].write(if flip { v } else { a });
                    if flip {
                        mid = pending.opposite;
                    }
                }
                // The new diagonal joins a to v. Twice the area divided by
                // squared length is altitude over length. Using just the
                // horizontal span selects a subset of especially flat triangles
                if t * 80. < (pa[0] - pv[0]).powi(2) && self.events.len() > SMALL {
                    self.s.pending = Pending { edge: Pending::key(first, third), opposite: mid, slot: self.s.triangles as u32 };
                }
            }
            self.put(first, mid, third);
            e -= d;
            count -= 1;
        }
        if let Some(links) = self.adjacency.links() {
            links.sides[e as usize - right as usize] = incoming;
        }
        *at_mut!(self.chains, e) = v;
        if right {
            (lo, e as u32 + 1)
        } else {
            (e as u32, hi)
        }
    }

    /// Bump allocation for large inputs. Leave slack for block copies. On exhaustion
    /// the next event restarts the sweep with a larger arena. Until then the front
    /// of the arena has enough space for the current operation
    #[inline(always)]
    fn room(&mut self, size: u32) -> u32 {
        let base = self.s.top;
        if base as u64 + size as u64 + 32 > self.chains.len() as u64 {
            self.s.full = true;
            return 0;
        }
        self.s.top = base + size;
        base
    }

    /// Move the chain of region r to new room, with space for `left` and `right` more at its ends and as
    /// much again as it is long
    #[inline(always)]
    fn grow(&mut self, r: u32, left: u32, right: u32) {
        self.s = self.again().grow_apart(r, left, right);
    }

    #[cold]
    #[inline(never)]
    fn grow_apart(mut self, r: u32, left: u32, right: u32) -> State {
        let region = self.regions[r as usize];
        let len = region.hi - region.lo;
        let (before, after) = (len + left + 8, len + right + 8);
        let base = self.room(before + len + after);
        let end = base + before + len + after;
        if let Some(links) = self.adjacency.links() {
            links.copy(region.lo, base + before, len - 1);
        }
        self.chains.copy_within(region.lo as usize..region.hi as usize, (base + before) as usize);
        self.regions[r as usize] =
            Region { lo: base + before, hi: base + before + len, last: region.last - region.lo + base + before, base, end };
        self.s
    }

    /// Reborrow the slices for an out-of-line call. Passing Work by value lets
    /// the hot loop keep its pointers in registers. Only State comes back
    #[inline(always)]
    fn again(&mut self) -> Work<'_, FIXED, A> {
        Work {
            adjacency: self.adjacency,
            pts: self.pts,
            events: self.events,
            spans: self.spans,
            edges: &mut *self.edges,
            regions: &mut *self.regions,
            chains: &mut *self.chains,
            hints: &mut *self.hints,
            places: self.places,
            hint_min: self.hint_min,
            hint_scale: self.hint_scale,
            ends: &mut *self.ends,
            starts: &mut *self.starts,
            triangles: &mut *self.triangles,
            s: self.s,
        }
    }

    /// Write into the reserved tail. Only a successful sweep commits it
    #[inline(always)]
    fn put(&mut self, a: u32, b: u32, c: u32) {
        let dst = &mut self.triangles[self.s.triangles];
        dst[0].write(a);
        dst[1].write(b);
        dst[2].write(c);
        self.s.triangles += 1;
    }

    /// Copy `count` vertices of a chain from one place in `chains` to another that doesn't overlap it.
    /// Short copies use a single four-index block. Both ranges have room for the padding
    #[inline(always)]
    fn copy(&mut self, from: u32, to: u32, count: u32) {
        let (from, to) = (from as usize, to as usize);
        if count <= 4 {
            let block: [u32; 4] = self.chains[from..from + 4].try_into().unwrap();
            self.chains[to..to + 4].copy_from_slice(&block);
        } else {
            self.chains.copy_within(from..from + count as usize, to);
        }
    }

    /// Reserve one region and start its chain with v. A split will immediately
    /// copy another chain's suffix to its right
    #[inline(always)]
    fn new_region(&mut self, v: u32, suffix: u32) -> u32 {
        let r = self.s.regions_used;
        self.s.regions_used += 1;
        let (base, lo, end) = if FIXED {
            let base = r * STRIDE;
            (base, base + SMALL as u32, base + STRIDE)
        } else {
            // Leave more room on the right, where merges append a neighboring chain
            let size = 32 + suffix;
            let base = self.room(size);
            (base, base + 8, base + size)
        };
        debug_assert!((end as usize) <= self.chains.len());
        *at_mut!(self.chains, lo) = v;
        *at_mut!(self.regions, r) = Region { lo, hi: lo + 1, last: lo, base, end };
        r
    }

    /// Put vertex v at the right or the left end of the chain of region r, and cut back the corners there
    #[inline(always)]
    fn push(&mut self, r: u32, right: bool, v: u32) {
        let region = at!(self.regions, r);
        if !FIXED && ((right && region.hi == region.end) || (!right && region.lo == region.base)) {
            self.grow(r, 1, 1);
        }
        let region = at!(self.regions, r);
        let (lo, hi) = (region.lo, region.hi);
        let (lo, hi) = if right { (lo, hi + 1) } else { (lo - 1, hi) };
        debug_assert!(lo >= region.base && hi <= region.end);
        let (lo, hi) = self.cut(lo, hi, right, v, BOUNDARY);
        let region = at_mut!(self.regions, r);
        (region.lo, region.hi, region.last) = (lo, hi, if right { hi - 1 } else { lo });
    }

    /// A region opens at vertex v between edges el and er
    #[inline(always)]
    fn open(&mut self, el: u32, er: u32, v: u32) {
        let r = self.new_region(v, 0);
        self.set_side(el, r, false);
        self.set_side(er, r, true);
    }

    /// Split region a at its most recent vertex, which the point that edges start at is in sight of: the
    /// region keeps its chain up to that one, then `v_left`; a new one, on the right, gets `v_right` (at
    /// the same point), then a copy of the chain from that one on. Returns the new one
    #[inline(always)]
    fn split(&mut self, a: u32, v_left: u32, v_right: u32) -> u32 {
        if !FIXED && {
            let region = at!(self.regions, a);
            region.hi == region.end
        } {
            self.grow(a, 0, 1);
        }
        let Region { lo, hi, last, base, end } = *at!(self.regions, a);
        let moved = hi - last;
        let b = self.new_region(v_right, moved);
        let start = at!(self.regions, b).lo;
        debug_assert!(start + 1 + moved <= at!(self.regions, b).end);
        debug_assert!(last + 1 < end);
        self.copy(last, start + 1, moved);
        let diagonal = if let Some(links) = self.adjacency.links() {
            links.copy(last, start + 1, moved - 1);
            links.split()
        } else {
            BOUNDARY
        };
        let (b_lo, b_hi) = self.cut(start, start + 1 + moved, false, v_right, diagonal);
        let child = at_mut!(self.regions, b);
        (child.lo, child.hi, child.last) = (b_lo, b_hi, b_lo);
        let (a_lo, a_hi) = self.cut(lo, last + 2, true, v_left, diagonal);
        *at_mut!(self.regions, a) = Region { lo: a_lo, hi: a_hi, last: a_hi - 1, base, end };
        b
    }

    /// The region closes at vertex v, which has to finish it
    #[inline(always)]
    fn close(&mut self, a: u32, v: u32) -> bool {
        self.push(a, true, v);
        let Region { lo, hi, .. } = *at!(self.regions, a);
        hi - lo == 2
    }

    /// Regions a and b, the one to the left of the other, become one at a point where a has vertex `va`
    /// and b has `vb`: a takes the chain of b after its own
    #[inline(always)]
    fn merge(&mut self, a: u32, b: u32, va: u32, vb: u32) {
        self.push(a, true, va);
        self.push(b, false, vb);
        let Region { lo: b_lo, hi: b_hi, .. } = *at!(self.regions, b);
        let moved = b_hi - b_lo - 1;
        if !FIXED && {
            let region = at!(self.regions, a);
            region.hi + moved.max(4) > region.end
        } {
            self.grow(a, 0, moved.max(4));
        }
        let region = *at!(self.regions, a);
        debug_assert!(region.hi + moved.max(4) <= region.end);
        if let Some(links) = self.adjacency.links() {
            links.copy(b_lo, region.hi - 1, moved);
        }
        self.copy(b_lo + 1, region.hi, moved);
        *at_mut!(self.regions, a) = Region { hi: region.hi + moved, last: region.hi - 1, ..region };
    }
}

#[inline(always)]
fn turn(a: [f64; 2], b: [f64; 2], c: [f64; 2]) -> f64 {
    (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])
}

// Reject most nonconvex rings with seven independent sign tests before scanning the ring
#[inline(always)]
fn convex_prefix(p: &[[f64; 2]]) -> bool {
    let negative = |i: usize| turn(p[i], p[i + 1], p[i + 2]).is_sign_negative();
    let sign = negative(0);
    (negative(1) == sign) & (negative(2) == sign) & (negative(3) == sign)
        & (negative(4) == sign) & (negative(5) == sign) & (negative(6) == sign)
}

// A strictly convex ring has only two active edges. Walk its two sides in sweep
// order, emitting exactly the triangles the planar sweep cuts from its two ends.
// Equal turn signs alone would also accept stars, so require strict progress in
// (y, x) order all the way to the common endpoint
#[inline(never)]
fn convex_ring(p: &[[f64; 2]], out: &mut Vec<u32>) -> bool {
    let before = |a: [f64; 2], b: [f64; 2]| a[1] < b[1] || (a[1] == b[1] && a[0] < b[0]);
    let n = p.len();
    let mut first = 0;
    let (mut a, mut b) = (p[n - 2], p[n - 1]);
    let sign = turn(a, b, p[0]).signum();
    for (i, &c) in p.iter().enumerate() {
        if !(turn(a, b, c) * sign > 0.) {
            return false;
        }
        if before(c, p[first]) {
            first = i;
        }
        (a, b) = (b, c);
    }

    let prev = |i| if i == 0 { n - 1 } else { i - 1 };
    let next = |i| if i + 1 == n { 0 } else { i + 1 };
    let (mut l, mut r) = (first, first);
    let start = out.len();
    out.reserve(3 * (n - 2));
    let mut last = first;
    for i in 1..n {
        let u = if sign > 0. { prev(l) } else { next(l) };
        let v = if sign > 0. { next(r) } else { prev(r) };
        let left = before(p[u], p[v]);
        let at = if left { u } else { v };
        if !before(p[last], p[at]) {
            out.truncate(start);
            return false;
        }
        if i > 1 {
            let (a, b, c) = if left { (at, l, r) } else { (l, r, at) };
            let area = if left { -turn(p[r], p[l], p[at]) } else { turn(p[l], p[r], p[at]) };
            if !(area > 0.) {
                out.truncate(start);
                return false;
            }
            out.extend_from_slice(&[a as u32, b as u32, c as u32]);
        }
        if left {
            l = at;
        } else {
            r = at;
        }
        last = at;
    }
    true
}

impl Planar {
    /// Room for polygons of up to n vertices
    #[cold]
    #[inline(never)]
    fn resize(&mut self, n: usize) {
        let size = (2 * self.size).max(n).max(SMALL);
        self.size = size;
        self.pts.resize(size + 4, [0.0; 2]);
        self.keys.resize(SMALL + 16, 0);
        self.xs.resize(SMALL + 8, 0.0);
        self.ys.resize(SMALL + 8, 0.0);
        self.order.resize(size, 0);
        self.rank.resize(size, 0);
        self.events.resize(size, Event::default());
        self.spans.resize(size + 2, Span::default());
        self.edges.resize(size + 2, Edge::default());
        self.regions.resize(size / 2 + 1, Region::default());
    }

    /// Take the coordinates of the n vertices in, and for each a number that is the less the earlier it
    /// comes, if the coordinates are 16-bit whole numbers. Returns the box around them, if they are all
    /// such numbers (with one to spare at the top), and if they are all whole numbers at least. A
    /// coordinate that isn't a number is in no box, and isn't a whole number either
    ///
    /// Adding 1.5 * 2^52 to a number rounds it to a whole one, which is then in the low bits of the sum as
    /// it is stored; taking it off again gives the number back only if it was whole. All of it is plain
    /// arithmetic on the x and y of a vertex side by side
    #[inline(always)]
    fn load<const FIXED: bool>(&mut self, data: &[f64], dim: usize, n: usize) -> ([f64; 2], [f64; 2], bool, bool) {
        const ROUND: f64 = 6755399441055744.0;
        let (mut min, mut max, mut whole) = ([f64::INFINITY; 2], [f64::NEG_INFINITY; 2], [true; 2]);
        for v in 0..n {
            let c = [*at!(data, v * dim), *at!(data, v * dim + 1)];
            *at_mut!(self.pts, v) = c;
            let mut ints = [0i16; 2];
            for j in 0..2 {
                let rounded = c[j] + ROUND;
                whole[j] &= rounded - ROUND == c[j];
                ints[j] = rounded.to_bits() as i16;
                min[j] = min[j].min(c[j]);
                max[j] = max[j].max(c[j]);
            }
            if FIXED {
                *at_mut!(self.keys, v) = ((ints[1] as i32) << 16) + (ints[0] as i32 + 32768);
            }
        }
        let whole = whole[0] & whole[1];
        let small = whole & (min[0] >= -32768.0) & (min[1] >= -32768.0) & (max[0] < 32767.0) & (max[1] < 32767.0);
        (min, max, small, whole)
    }

    /// Triangulate the contours in `data` into `out`, leaving it untouched on a decline
    /// The crossing sweep can borrow the packed ranks unless we declined before sorting
    pub(crate) fn run(
        &mut self,
        data: &[f64],
        holes: &[u32],
        dim: usize,
        nonzero: bool,
        out: &mut Vec<u32>,
    ) -> Result<(), &[u32]> {
        let n = if dim == 2 { data.len() / 2 } else { data.len() / dim };
        // Chain offsets fit in u32. Even the largest individual relocation
        // (three chain lengths, room for a merge and padding) must fit
        if n < 3 || n > (u32::MAX as usize - 1024) / 16 {
            return Err(&[]);
        }
        self.shared = false;
        if holes.is_empty() && dim == 2 && fan::SHORT.contains(&n) {
            if fan::short_ring(data, out, &mut self.convex) {
                return Ok(());
            }
        } else if holes.is_empty() && n <= FAN_SIZE {
            let at = |i: usize| (data[i * dim], data[i * dim + 1]);
            let mut turns = Turns::default();
            let (mut a, mut b) = (at(n - 2), at(n - 1));
            for v in 0..n {
                let c = at(v);
                turns.corner(if v == 0 { n - 1 } else { v - 1 }, a, b, c);
                (a, b) = (b, c);
            }
            if let Some((v, against, area)) = turns.apex() {
                if fan::finish(&at, n, v, against, area, out) {
                    return Ok(());
                }
            }
        }
        if n <= SMALL {
            self.sweep::<true>(data, holes, dim, n, nonzero, out, &mut ())
        } else {
            self.sweep::<false>(data, holes, dim, n, nonzero, out, &mut ())
        }
    }

    /// On a decline, return the stable ranks if ordering completed
    pub(crate) fn cdt(
        &mut self, data: &[f64], holes: &[u32], dim: usize, nonzero: bool, out: &mut Vec<u32>, links: &mut Links,
    ) -> Result<(), &[u32]> {
        let n = data.len() / dim;
        // The high bit of a half-edge index is reserved for unresolved splits
        if !(3..=(i32::MAX as usize - 16) / 9).contains(&n) || holes.len() >= n / 3 {
            return Err(&[]);
        }
        let done = if n <= SMALL {
            self.sweep::<true>(data, holes, dim, n, nonzero, out, links)
        } else {
            self.sweep::<false>(data, holes, dim, n, nonzero, out, links)
        };
        if let Err(ranks) = done {
            let len = ranks.len();
            return Err(&self.rank[..len]);
        }
        if links.legalize(&self.pts[..n], out) {
            Ok(())
        } else {
            Err(&self.rank[..n])
        }
    }

    #[cfg_attr(target_arch = "wasm32", inline(never))]
    fn sweep<const FIXED: bool>(
        &mut self, data: &[f64], holes: &[u32], dim: usize, n: usize, nonzero: bool,
        out: &mut Vec<u32>, adjacency: &mut impl Adjacency,
    ) -> Result<(), &[u32]> {
        if n > self.size {
            self.resize(n);
        }

        // The coordinates and the box around them (with the two usual lengths of a vertex known to the
        // compiler, which then takes them in two numbers at a time)
        let (min, max, small, whole) = if dim == 2 { self.load::<FIXED>(data, 2, n) } else { self.load::<FIXED>(data, dim, n) };
        // Fractional coordinates can still use row counting if they round-trip through f32
        let mut narrow = false;
        if !small {
            let mut numbers = true;
            narrow = FIXED;
            for v in 0..n {
                let [x, y] = self.pts[v];
                numbers &= x.is_finite() & y.is_finite();
                if FIXED {
                    let (xf, yf) = (x as f32, y as f32);
                    narrow &= (xf as f64 == x) & (yf as f64 == y);
                    self.xs[v] = xf;
                    self.ys[v] = yf;
                }
            }
            if !numbers {
                return Err(&[]);
            }
        }
        // Each turn subtracts two products bounded by the area of the box
        if adjacency.links().is_none() && FIXED && n >= 9 && holes.is_empty() && convex_prefix(&self.pts)
            && (max[0] - min[0]) * (max[1] - min[1]) < f64::MAX / 2.
            && convex_ring(&self.pts[..n], out)
        {
            return Ok(());
        }
        // Choose the narrowest exact representation. All sorters return stable ranks
        if FIXED {
            if small {
                self.keys[n..n + 16].copy_from_slice(&[i32::MAX; 16]);
                order::by_counting_keys(&self.keys, n, &mut self.rank)
            } else if narrow {
                self.xs[n..n + 8].copy_from_slice(&[f32::INFINITY; 8]);
                self.ys[n..n + 8].copy_from_slice(&[f32::INFINITY; 8]);
                order::by_counting_rows(&self.xs, &self.ys, n, &mut self.rank)
            } else if n <= order::POINTS {
                order::by_counting_points(&self.pts, n, &mut self.rank)
            } else if cfg!(target_arch = "wasm32") {
                // Reuse the large sweep's height bins to avoid linking another sort into WASM
                order::by_height(&self.pts, n, min[1], max[1], &mut self.order, &mut self.rank);
            } else {
                order::by_prefix(&self.pts, n, &mut self.order, &mut self.rank);
            }
        } else if !(whole
            && order::by_bytes(&self.pts, n, min, max[0] - min[0], max[1] - min[1], &mut self.wide, &mut self.spare, &mut self.rank))
        {
            order::by_height(&self.pts, n, min[1], max[1], &mut self.order, &mut self.rank);
        }

        // Orient each edge once. Scatter the events directly into sweep order so
        // the inner loop can read vertex, predecessor and event kind together.
        // The low bit of each packed rank moves to the high bit of the vertex
        let mut first = 0;
        for h in 0..=holes.len() {
            // the contour from vertex `first` up to `end`
            let end = if h < holes.len() { holes[h] as usize } else { n };
            if end > n || end < first + 3 {
                return Err(&self.rank[..n]);
            }
            let mut p = end - 1;
            let mut rank = *at!(self.rank, first);
            let mut prev_ends = (*at!(self.rank, p) < rank) as u32;
            for e in first..end {
                let f = if e + 1 < end { e + 1 } else { first };
                let next = *at!(self.rank, f);
                let next_ends = next < rank;
                let edge = at_mut!(self.spans, e);
                edge.up = if next_ends { f } else { e } as u32;
                edge.lo = if next_ends { e } else { f } as u32;
                self.events[(rank >> 1) as usize] =
                    Event { vertex: e as u32 | (rank << 31), prev: p as u32, kind: prev_ends + 2 * next_ends as u32 };
                rank = next;
                p = e;
                prev_ends = !next_ends as u32;
            }
            first = end;
        }
        self.spans[n] = Span { up: n as u32, lo: n as u32 + 1 };
        self.spans[n + 1] = Span { up: n as u32 + 2, lo: n as u32 + 3 };
        // The ends of the fences: an edge down either side of the box, a step away from it, so that every
        // vertex has an active edge on either side. (For coordinates so large that a step makes no
        // difference, the fence is on the box, and whatever comes next to it is taken to touch it: then
        // the answer is no, and the full sweep takes the polygon.)
        self.pts[n..n + 4].copy_from_slice(&[
            [min[0] - 1.0, min[1] - 1.0],
            [min[0] - 1.0, max[1] + 1.0],
            [max[0] + 1.0, min[1] - 1.0],
            [max[0] + 1.0, max[1] + 1.0],
        ]);
        // Among many vertices, the places across the box to look for an edge from: half the square root
        // of the number of vertices, which is about how many edges are active at a time. With many more
        // places than that, most of them hold an edge from long ago; measured on map tiles, this many
        // leaves two steps to go on average
        let places = if FIXED { 0 } else { (((n as f64).sqrt() / 2.0) as usize).max(1) };
        if self.hints.len() < places {
            self.hints.resize(places, 0);
        }

        // Each triangle consumes a chain entry. A split adds at most three
        // entries per vertex, even before a malformed polygon is rejected
        out.reserve(9 * n + 16);
        let start = out.len();
        // Each new region consumes two previously unused outgoing edges
        let required = if FIXED { (n / 2) * STRIDE as usize } else { 16 * n + 1024 };
        if self.chains.len() < required {
            self.chains.resize(required, 0);
        }
        loop {
            if let Some(links) = adjacency.links() {
                links.begin(n, self.chains.len(), small && max[0] - min[0] <= 4096. && max[1] - min[1] <= 4096.);
            }
            let work = Work::<FIXED, _> {
                adjacency,
                pts: &self.pts,
                events: &self.events[..n],
                spans: &self.spans,
                edges: &mut self.edges,
                regions: &mut self.regions,
                chains: &mut self.chains,
                hints: &mut self.hints,
                places,
                hint_min: min[0],
                hint_scale: places as f64 / (max[0] - min[0] + 1.0),
                ends: &mut self.ends,
                starts: &mut self.starts,
                triangles: out.spare_capacity_mut().as_chunks_mut::<3>().0,
                s: State { regions_used: 0, top: 0, full: false, shared: false, pending: Pending::NONE, triangles: 0 },
            };
            let (state, done) = work.events(n, nonzero);
            self.shared = state.shared;
            if state.full {
                let size = self.chains.len().saturating_mul(2).min(u32::MAX as usize - 32);
                if size <= self.chains.len() {
                    return Err(&self.rank[..n]);
                }
                self.chains.resize(size, 0);
                continue;
            }
            if done {
                // SAFETY: put initializes three consecutive slots before advancing
                // the count. Failed attempts leave the original length untouched
                unsafe { out.set_len(start + 3 * state.triangles) };
                return Ok(());
            }
            return Err(&self.rank[..n]);
        }
    }
}

/// What the sweep works on as it goes through the vertices: the polygon as it has been laid out, and the
/// active edges, regions and chains. The rows are borrowed as they are for the time it takes, and all of
/// it is handed from routine to routine as it is, so that where each row is doesn't have to be read again
/// after every write to another
struct Work<'a, const FIXED: bool, A> {
    adjacency: &'a mut A,
    pts: &'a [[f64; 2]],
    events: &'a [Event],
    spans: &'a [Span],
    edges: &'a mut [Edge],
    regions: &'a mut [Region],
    chains: &'a mut [u32],
    // For finding where a vertex is among many active edges: an active edge that was last seen near each
    // of a row of places across the box, to start looking from (see `locate`). No places: from the left
    hints: &'a mut [u32],
    places: usize,
    hint_min: f64,
    hint_scale: f64,
    ends: &'a mut Vec<u32>, // the edges that end and that start at a point with several vertices
    starts: &'a mut Vec<u32>,
    triangles: &'a mut [[std::mem::MaybeUninit<u32>; 3]],
    s: State,
}

impl<const FIXED: bool, A: Adjacency> Work<'_, FIXED, A> {
    /// Go through the n vertices in order. Returns what has changed, and false if the polygon isn't one to
    /// take or if room for chains ran out (`full`)
    #[inline(always)]
    fn events(mut self, n: usize, nonzero: bool) -> (State, bool) {
        let done = self.go(n, nonzero);
        (self.s, done)
    }

    #[inline(always)]
    fn go(&mut self, n: usize, nonzero: bool) -> bool {
        // The fences: an edge down either side of the box, a step away from it. The one on the left
        // counts as a right side: what comes after it is outside
        let (left, right) = (n as u32, n as u32 + 1);
        self.edges[n] = Edge { left, right, right_side: true, active: true, ..Edge::default() };
        self.edges[n + 1] = Edge { left, right, active: true, ..Edge::default() };
        if !FIXED {
            // Every hint starts at the fence. Only edges activated by this sweep can be reached
            self.hints[..self.places].fill(left);
        }

        let mut k = 0;
        while k < n {
            if !FIXED && self.s.full {
                return false;
            }
            let Event { vertex: v, prev: p, kind } = *at!(self.events, k);
            if v & SAME != 0 {
                // several vertices at one point: all of them at once
                self.s.shared = true;
                let mut end = k + 1;
                while at!(self.events, end).vertex & SAME != 0 {
                    end += 1;
                }
                end += 1;
                let (state, done) = self.again().point(k, end, left, nonzero);
                self.s = state;
                if !done {
                    return false;
                }
                k = end;
                continue;
            }
            k += 1;
            // edge p comes to v and edge v leaves it, going around the contour

            // (The two less usual kinds are asked for first, each on its own. Which kind a vertex is can't
            // be guessed by the processor, so the fewest wrong guesses come from guessing "no" to both;
            // asking for the usual kind first is a question it gets wrong nearly half the time, with
            // another one after it.)
            match kind {
                0 => {
                    // both edges start, between edges l and e: a region opens, or one splits in two. v has
                    // to be off every other edge
                    let Some((l, e)) = self.locate(v, left) else {
                        return false;
                    };
                    let q = at!(self.spans, v).lo; // the vertex after v in its contour: edge v starts here
                    let (pp, pv, pq) = (self.p(p), self.p(v), self.p(q));
                    let turn = (pp[0] - pv[0]) * (pq[1] - pv[1]) - (pp[1] - pv[1]) * (pq[0] - pv[0]);
                    if !(turn > 0.0 || turn < 0.0) {
                        return false;
                    }
                    let (el, er) = if turn < 0.0 { (p, v) } else { (v, p) };
                    let Edge { right_side, region: a, .. } = *at!(self.edges, l);
                    let inside = !right_side;
                    // Every outside interval has winding zero. An inside interval starts
                    // at l, so its winding is just the direction of l. A split must
                    // cancel that winding, or the new gap would still be filled
                    if nonzero && inside && self.down(l) == self.down(el) {
                        return false;
                    }
                    {
                        let edge = at_mut!(self.edges, el);
                        (edge.left, edge.right) = (l, er);
                        edge.active = true;
                        let edge = at_mut!(self.edges, er);
                        (edge.left, edge.right) = (el, e);
                        edge.active = true;
                    }
                    at_mut!(self.edges, l).right = el;
                    at_mut!(self.edges, e).left = er;
                    if !FIXED {
                        self.hint(v, el);
                    }
                    if !inside {
                        self.open(el, er, v);
                    } else {
                        let b = self.split(a, v, v);
                        self.set_side(el, a, true);
                        self.set_side(er, b, false);
                        at_mut!(self.edges, e).region = b;
                    }
                }
                3 => {
                    // both edges end: a region closes, or two become one. They have to be next to each
                    // other among the active ones, and not come in along each other
                    let p_left = at!(self.edges, p).right == v;
                    if !(p_left | (at!(self.edges, v).right == p)) {
                        return false;
                    }
                    // el and er, the left and the right one of the two, between edges l and r
                    let (el, er) = if p_left { (p, v) } else { (v, p) };
                    let (l, r) = (at!(self.edges, el).left, at!(self.edges, er).right);
                    let (pa, pc, pd) = (self.p(v), self.p(at!(self.spans, p).up), self.p(at!(self.spans, v).up));
                    let along = (pa[0] - pc[0]) * (pa[1] - pd[1]) - (pa[1] - pc[1]) * (pa[0] - pd[0]);
                    if !(self.between(v, l, r) & (along != 0.0)) {
                        return false;
                    }
                    // (if the left one is a right side, what is between the two is outside)
                    let Edge { region: a, right_side: outside, .. } = *at!(self.edges, el);
                    if !outside {
                        if !self.close(a, v) {
                            return false; // corners left over
                        }
                    } else {
                        let b = at!(self.edges, er).region;
                        self.merge(a, b, v, v);
                        at_mut!(self.edges, r).region = a;
                    }
                    at_mut!(self.edges, l).right = r;
                    at_mut!(self.edges, r).left = l;
                    if !FIXED {
                        for e in [el, er] {
                            let edge = at_mut!(self.edges, e);
                            (edge.active, edge.left) = (false, l);
                        }
                        self.hint(v, l);
                    }
                }
                _ => {
                    // one edge ends and the other goes on in its place
                    let (up, down) = if kind == 1 { (p, v) } else { (v, p) };
                    let Edge { left: l, right: r, region, right_side, .. } = *at!(self.edges, up);
                    *at_mut!(self.edges, down) = *at!(self.edges, up);
                    at_mut!(self.edges, l).right = down;
                    at_mut!(self.edges, r).left = down;
                    if !FIXED {
                        let edge = at_mut!(self.edges, up);
                        (edge.active, edge.left) = (false, down);
                        self.hint(v, down);
                    }
                    if !self.between(v, l, r) {
                        return false;
                    }
                    self.push(region, right_side, v);
                }
            }
        }
        self.edges[n].right == right && !self.s.full
    }

    // If one filled interval ends where another begins, their edge pairs
    // occupy the same gap. Replacing them directly avoids gathering and
    // sorting a general incident fan. A closing hole still needs a merge
    #[cfg_attr(not(target_arch = "wasm32"), inline(always))]
    #[cfg_attr(target_arch = "wasm32", inline(never))]
    fn touch(&mut self, first: Event, second: Event) -> Option<bool> {
        let (end, start) = if first.kind == 3 { (first, second) } else { (second, first) };
        if end.kind != 3 || start.kind != 0 {
            return None;
        }
        let v = end.vertex & !SAME;
        let w = start.vertex & !SAME;
        // A zero-length edge may connect the two input vertices. It has
        // never entered the active list, so its links cannot be read
        if self.spans[end.prev as usize].up == w || self.spans[v as usize].up == w {
            return Some(false);
        }
        let (el, er) = if self.edges[v as usize].right_side { (end.prev, v) } else { (v, end.prev) };
        let (left, right) = (self.edges[el as usize], self.edges[er as usize]);
        if left.right_side || !right.right_side || left.right != er {
            return None;
        }
        let (l, r) = (left.left, right.right);
        let turn = self.side(start.prev, self.spans[w as usize].lo);
        let incoming = self.side(el, self.spans[er as usize].up);
        if !self.edges[l as usize].right_side || !(turn < 0. || turn > 0.) || !(incoming < 0.) || !self.between(v, l, r) {
            return Some(false);
        }
        let (a, b) = if turn < 0. { (start.prev, w) } else { (w, start.prev) };
        // CDT pairs sides by index, so both faces use the same representative
        let (last, next) = if self.adjacency.links().is_some() {
            let rep = first.vertex & !SAME;
            (rep, rep)
        } else {
            (v, w)
        };
        if !self.close(left.region, last) {
            return Some(false);
        }
        self.open(a, b, next);
        self.edges[l as usize].right = a;
        self.edges[r as usize].left = b;
        self.edges[a as usize].left = l;
        self.edges[a as usize].right = b;
        self.edges[b as usize].left = a;
        self.edges[b as usize].right = r;
        if !FIXED {
            for e in [el, er] {
                let edge = &mut self.edges[e as usize];
                (edge.active, edge.left) = (false, l);
            }
            self.edges[a as usize].active = true;
            self.edges[b as usize].active = true;
            self.hint(v, b);
        }
        Some(true)
    }

    /// Keep multi-vertex events out of the ordinary vertex loop
    #[inline(never)]
    fn point(mut self, from: usize, to: usize, left: u32, nonzero: bool) -> (State, bool) {
        if to == from + 2 {
            if let Some(done) = self.touch(self.events[from], self.events[from + 1]) {
                return (self.s, done);
            }
        }
        // Other shared events need the crossing sweep to unify CDT indices
        if self.adjacency.links().is_some() {
            return (self.s, false);
        }
        // room for the edges that end and that start there
        let (mut ends, mut starts) = (std::mem::take(self.ends), std::mem::take(self.starts));
        let done = self.point_with(from, to, left, &mut ends, &mut starts, nonzero);
        (*self.ends, *self.starts) = (ends, starts);
        (self.s, done)
    }

    #[inline(always)]
    fn point_with(&mut self, from: usize, to: usize, left: u32, ends: &mut Vec<u32>, starts: &mut Vec<u32>, nonzero: bool) -> bool {
        let v0 = self.events[from].vertex & !SAME;
        let here = self.p(v0);
        ends.clear();
        starts.clear();
        for k in from..to {
            let v = self.events[k].vertex & !SAME;
            for e in [self.events[k].prev, v] {
                let edge = self.spans[e as usize];
                let other = edge.up ^ edge.lo ^ v;
                if edge.lo == v {
                    ends.push(e);
                } else {
                    starts.push(e);
                }
                if self.p(other) == here {
                    return false; // an edge with both ends here
                }
            }
        }

        // The edges that end have to be next to each other among the active ones: from any one of them,
        // to the leftmost, and from there to the right as far as they go. The point is between the two
        // edges l and r on either side of them, and each comes in to the left of the next. If none end,
        // l and r are found as for a single vertex
        let (l, r);
        let count = ends.len();
        if count > 0 {
            // The active edges ending here are exactly those with this lower endpoint
            let ends_here = |e: u32| e < left && self.p(self.spans[e as usize].lo) == here;
            let mut first = ends[0];
            loop {
                let before = self.edges[first as usize].left;
                if !ends_here(before) {
                    break;
                }
                first = before;
            }
            l = self.edges[first as usize].left;
            ends.clear();
            let mut e = first;
            while ends_here(e) {
                ends.push(e);
                e = self.edges[e as usize].right;
            }
            r = e;
            if ends.len() != count || !self.between(v0, l, r) {
                return false;
            }
            for pair in ends.windows(2) {
                if !(self.side(pair[0], self.spans[pair[1] as usize].up) < 0.0) {
                    return false;
                }
            }
        } else {
            let Some(found) = self.locate(v0, left) else {
                return false;
            };
            (l, r) = found;
        }
        if !FIXED {
            for &e in ends.iter() {
                let edge = &mut self.edges[e as usize];
                (edge.active, edge.left) = (false, l);
            }
        }
        // The edges that start, in order from left to right as they leave (few: by insertion)
        for i in 1..starts.len() {
            let s = starts[i];
            let q = self.spans[s as usize].lo;
            let mut j = i;
            while j > 0 {
                let side = self.side(starts[j - 1], q);
                if side < 0.0 {
                    break;
                }
                if !(side > 0.0) {
                    return false; // two that leave the same way
                }
                starts[j] = starts[j - 1];
                j -= 1;
            }
            starts[j] = s;
        }

        // The gaps on the way from l to r were by turns inside and outside, and are again, starting with
        // what the gap to the right of l is
        let Edge { right_side, region: region_left, .. } = self.edges[l as usize];
        let inside_left = !right_side;
        let (m, t) = (ends.len(), starts.len());
        if m > 0 {
            for i in 0..m {
                if self.edges[ends[i] as usize].right_side != (inside_left ^ (i & 1 == 1)) {
                    return false;
                }
            }
            // every region between two edges that end closes
            for i in 0..m - 1 {
                let Edge { right_side, region, .. } = self.edges[ends[i] as usize];
                let lo = self.spans[ends[i] as usize].lo;
                if !right_side && !self.close(region, lo) {
                    return false;
                }
            }
            // the regions to the left and to the right of them go on with an edge that starts as their
            // side here, or with none starting, become one
            let (a, b) = (self.edges[ends[0] as usize].region, self.edges[ends[m - 1] as usize].region);
            let inside_right = !self.edges[ends[m - 1] as usize].right_side;
            if t == 0 {
                if inside_left {
                    self.merge(a, b, self.spans[ends[0] as usize].lo, self.spans[ends[m - 1] as usize].lo);
                    self.edges[r as usize].region = a;
                }
            } else {
                if inside_left {
                    self.push(a, true, self.spans[starts[0] as usize].up);
                    self.set_side(starts[0], a, true);
                }
                if inside_right {
                    self.push(b, false, self.spans[starts[t - 1] as usize].up);
                    self.set_side(starts[t - 1], b, false);
                }
            }
        } else if inside_left {
            // edges start inside a region, which splits in two: its left part ends at the first of them,
            // and the last of them is the left side of the new one
            let b = self.split(region_left, self.spans[starts[0] as usize].up, self.spans[starts[t - 1] as usize].up);
            self.set_side(starts[0], region_left, true);
            self.set_side(starts[t - 1], b, false);
            self.edges[r as usize].region = b;
        }
        // Only the gaps between outgoing edges are new. When the gap before
        // s is filled, the next one must be empty, so the directions cancel
        let mut before = l;
        for j in 0..t {
            let s = starts[j];
            let inside_before = inside_left ^ (j & 1 == 1);
            if j + 1 < t && nonzero && inside_before && self.down(before) == self.down(s) {
                return false;
            }
            {
                let edge = &mut self.edges[s as usize];
                (edge.left, edge.active) = (before, true);
            }
            self.edges[before as usize].right = s;
            before = s;
            if j + 1 < t && !inside_before {
                self.open(s, starts[j + 1], self.spans[s as usize].up);
            }
        }
        self.edges[before as usize].right = r;
        self.edges[r as usize].left = before;
        if !FIXED {
            self.hint(v0, before);
        }
        true
    }
}

#[cfg(test)]
#[path = "../tests/unit/planar.rs"]
mod tests;
