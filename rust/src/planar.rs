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
//! hint maintenance and linked nodes for small inputs

use crate::cdt::{Adjacency, Links, BOUNDARY};
use crate::chain::{Node, Region};
use crate::fan;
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
    used: u32,        // linked nodes allocated in this sweep
    shared: bool,     // there has been such a point
    pending: Pending,
    triangles: usize, // number of initialized triples in the spare capacity
}

#[derive(Default)]
pub(crate) struct Planar {
    size: usize, // how many vertices there is room for
    pub(crate) pts: Vec<[f64; 2]>,
    // Small sorts use packed integer keys or exact f32 coordinate rows
    keys: Vec<i32>,
    xs: Vec<f32>,
    ys: Vec<f32>,
    // Radix sort scratch for larger inputs
    wide: Vec<u64>,
    spare: Vec<u64>,
    order: Vec<u32>, // scratch permutation for comparison sorts only
    pub(crate) rank: Vec<u32>,
    events: Vec<Event>,
    spans: Vec<Span>, // immutable endpoints, separate from the 16-byte active edges
    edges: Vec<Edge>,
    regions: Vec<Region>,
    chains: Vec<u32>,
    nodes: Vec<Node<u32>>,
    hints: Vec<u32>,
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

    /// Find the two active edges strictly bracketing v. Small inputs start
    /// at the left fence. Larger inputs follow the strip's hint to a live
    /// edge, then walk in the direction given by the orientation test.
    #[inline(always)]
    fn locate(&self, v: u32, left: u32) -> Option<(u32, u32)> {
        let mut e = if FIXED { at!(self.edges, left).right } else { *at!(self.hints, self.place(v)) };
        if !FIXED {
            while !at!(self.edges, e).active {
                e = at!(self.edges, e).left;
            }
        }
        let mut s = self.side(e, v);
        let mut l = if FIXED { left } else { e };
        if FIXED || s < 0.0 {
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
        (s > 0.0).then_some((l, e))
    }

    /// Keep straight corners so adjacent triangles share edge endpoints.
    #[inline(always)]
    fn cut(&mut self, r: u32, right: bool, v: u32, mut incoming: u32) {
        let Region { lo, hi, .. } = *at!(self.regions, r);
        let (mut e, far) = if right { (hi, lo) } else { (lo, hi) };
        let sign = if right { 1. } else { -1. };
        let pv = self.p(v);
        while e != far {
            let (next, b, a) = if FIXED {
                let next = if right { e - 1 } else { e + 1 };
                (next, *at!(self.chains, e), *at!(self.chains, next))
            } else {
                let node = *at!(self.nodes, e);
                let next = if right { node.prev } else { node.next };
                (next, node.vertex, at!(self.nodes, next).vertex)
            };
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
                let base = links.sides[(if right { next } else { e }) as usize];
                links.attach(base, edge + !right as u32);
                links.attach(incoming, edge + right as u32);
                incoming = edge + 2;
            } else if !FIXED {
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
            e = next;
        }
        let region = at_mut!(self.regions, r);
        if FIXED {
            let slot = if right { e + 1 } else { e - 1 };
            *at_mut!(self.chains, slot) = v;
            region.last = slot;
            if right { region.hi = slot; } else { region.lo = slot; }
        } else {
            region.link(self.nodes, e, right, self.s.used, v);
            self.s.used += 1;
        }
        if let Some(links) = self.adjacency.links() {
            links.sides[(if right { e } else { region.lo }) as usize] = incoming;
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

    #[inline(always)]
    fn push(&mut self, r: u32, right: bool, v: u32) {
        self.cut(r, right, v, BOUNDARY);
    }

    #[inline(always)]
    fn open(&mut self, el: u32, er: u32, v: u32) {
        let r = self.s.regions_used;
        self.s.regions_used += 1;
        *at_mut!(self.regions, r) = if FIXED {
            let slot = r * STRIDE + SMALL as u32;
            *at_mut!(self.chains, slot) = v;
            Region::single(slot)
        } else {
            let slot = self.s.used;
            self.s.used += 1;
            self.nodes[slot as usize].vertex = v;
            Region::single(slot)
        };
        self.set_side(el, r, false);
        self.set_side(er, r, true);
    }

    /// Split region a at its most recent vertex, which the point that edges start at is in sight of: the
    /// region keeps its chain up to that one, then `v_left`; a new one, on the right, gets `v_right` (at
    /// the same point), then the suffix starting at the pivot. Returns the new one
    #[inline(always)]
    fn split(&mut self, a: u32, v_left: u32, v_right: u32) -> u32 {
        let b = self.s.regions_used;
        self.s.regions_used += 1;
        let Region { last, hi, .. } = *at!(self.regions, a);
        let child = if FIXED {
            let lo = b * STRIDE + SMALL as u32 + 1;
            self.copy(last, lo, hi - last + 1);
            at_mut!(self.regions, a).hi = last;
            Region { lo, hi: lo + (hi - last), last: lo }
        } else {
            let slot = self.s.used;
            self.s.used += 1;
            self.regions[a as usize].split_at(self.nodes, slot)
        };
        *at_mut!(self.regions, b) = child;
        let diagonal = if let Some(links) = self.adjacency.links() {
            // Each side belongs to its left node. Linked suffixes keep their slots.
            if last != hi {
                links.copy(last, child.lo, if FIXED { hi - last } else { 1 });
            }
            links.split()
        } else {
            BOUNDARY
        };
        self.cut(b, false, v_right, diagonal);
        self.cut(a, true, v_left, diagonal);
        b
    }

    #[inline(always)]
    fn close(&mut self, a: u32, v: u32) -> bool {
        self.push(a, true, v);
        let Region { lo, hi, .. } = *at!(self.regions, a);
        if FIXED { hi == lo + 1 } else { self.nodes[lo as usize].next == hi }
    }

    #[inline(always)]
    fn merge(&mut self, a: u32, b: u32, va: u32, vb: u32) {
        self.push(a, true, va);
        self.push(b, false, vb);
        let other = *at!(self.regions, b);
        let hi = at!(self.regions, a).hi;
        let moved = if FIXED { other.hi - other.lo } else { 1 };
        if let Some(links) = self.adjacency.links() {
            links.copy(other.lo, hi, moved);
        }
        if FIXED {
            self.copy(other.lo + 1, hi + 1, moved);
            at_mut!(self.regions, a).hi += moved;
        } else {
            self.regions[a as usize].join(self.nodes, other);
        }
    }
}

#[inline(always)]
fn turn(a: [f64; 2], b: [f64; 2], c: [f64; 2]) -> f64 {
    (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])
}

// Above the split sizes only a convex ring can take the short path. Keeping
// this test out of line leaves the first call on a short ring no larger
#[inline(never)]
fn long_convex(data: &[f64]) -> bool {
    convex_prefix(data.as_chunks::<2>().0)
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

    /// Load xy pairs, compute the bounds and check whether the coordinates
    /// are integers. Small sweeps also pack signed 16-bit coordinates into
    /// sortable keys. The maximum key stays reserved for sort padding.
    ///
    /// Adding 1.5 × 2^52 puts the rounded integer in the low bits. Subtract
    /// it again to check the round trip before using the packed keys.
    #[inline(always)]
    fn load<const FIXED: bool>(&mut self, data: &[f64], dim: usize, n: usize) -> ([f64; 2], [f64; 2], bool, bool) {
        const ROUND: f64 = 6755399441055744.0;
        #[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
        {
            use core::arch::wasm32::*;
            // Take x and y together. The compiler keeps them in separate scalars
            let round = f64x2_splat(ROUND);
            let (mut lo, mut hi) = (f64x2_splat(f64::INFINITY), f64x2_splat(f64::NEG_INFINITY));
            let mut exact = i64x2_splat(-1);
            for v in 0..n {
                // SAFETY: vertex v has two coordinates in `data` and a slot in `pts`
                let c = unsafe { v128_load(data.as_ptr().add(v * dim).cast()) };
                unsafe { v128_store(self.pts.as_mut_ptr().add(v).cast(), c) };
                let rounded = f64x2_add(c, round);
                exact = v128_and(exact, f64x2_eq(f64x2_sub(rounded, round), c));
                lo = f64x2_pmin(lo, c);
                hi = f64x2_pmax(hi, c);
                if FIXED {
                    let (x, y) = (i16x8_extract_lane::<0>(rounded) as i32, i16x8_extract_lane::<4>(rounded) as i32);
                    *at_mut!(self.keys, v) = (y << 16) + (x + 32768);
                }
            }
            let min = [f64x2_extract_lane::<0>(lo), f64x2_extract_lane::<1>(lo)];
            let max = [f64x2_extract_lane::<0>(hi), f64x2_extract_lane::<1>(hi)];
            let whole = i64x2_all_true(exact);
            let small = whole & (min[0] >= -32768.0) & (min[1] >= -32768.0) & (max[0] < 32767.0) & (max[1] < 32767.0);
            return (min, max, small, whole);
        }
        #[cfg(not(all(target_arch = "wasm32", target_feature = "simd128")))]
        {
            let (mut min, mut max, mut whole) = ([f64::INFINITY; 2], [f64::NEG_INFINITY; 2], [true; 2]);
            for v in 0..n {
                let c = [*at!(data, v * dim), *at!(data, v * dim + 1)];
                *at_mut!(self.pts, v) = c;
                let mut ints = [0i16; 2];
                for j in 0..2 {
                    let rounded = c[j] + ROUND;
                    whole[j] &= rounded - ROUND == c[j];
                    ints[j] = rounded.to_bits() as i16;
                    // f64::min and max become library calls in WASM
                    if c[j] < min[j] { min[j] = c[j]; }
                    if c[j] > max[j] { max[j] = c[j]; }
                }
                if FIXED {
                    *at_mut!(self.keys, v) = ((ints[1] as i32) << 16) + (ints[0] as i32 + 32768);
                }
            }
            let whole = whole[0] & whole[1];
            let small = whole & (min[0] >= -32768.0) & (min[1] >= -32768.0) & (max[0] < 32767.0) & (max[1] < 32767.0);
            (min, max, small, whole)
        }
    }

    /// Triangulate the contours in `data` into `out`, leaving it untouched on a decline
    /// On decline, lend the workspace only if points and ranks are ready.
    pub(crate) fn run(
        &mut self,
        data: &[f64],
        holes: &[u32],
        dim: usize,
        nonzero: bool,
        out: &mut Vec<u32>,
    ) -> Result<(), Option<&Self>> {
        let n = if dim == 2 { data.len() / 2 } else { data.len() / dim };
        // Keep the existing conservative bound on packed ranks, chain
        // slots and output indices.
        if n < 3 || n > (u32::MAX as usize - 1024) / 16 {
            return Err(None);
        }
        self.shared = false;
        if holes.is_empty() && dim == 2 && fan::SHORT.contains(&n) {
            if (n <= fan::SPLIT || long_convex(data)) && fan::short_ring(data, out, &mut self.convex) {
                return Ok(());
            }
        } else if holes.is_empty() && n <= FAN_SIZE && fan::single::<false>(data, dim, n, out) {
            return Ok(());
        }
        if n <= SMALL {
            self.sweep::<true>(data, holes, dim, n, nonzero, out, &mut ())
        } else {
            self.sweep::<false>(data, holes, dim, n, nonzero, out, &mut ())
        }
    }

    /// A failed legalization can reuse the same prepared geometry as a failed sweep.
    pub(crate) fn cdt(
        &mut self, data: &[f64], holes: &[u32], dim: usize, nonzero: bool, out: &mut Vec<u32>, links: &mut Links,
    ) -> Result<(), Option<&Self>> {
        let n = data.len() / dim;
        // The high bit of a half-edge index is reserved for unresolved splits
        if !(3..=(i32::MAX as usize - 16) / 9).contains(&n) || holes.len() >= n / 3 {
            return Err(None);
        }
        if n <= SMALL {
            self.sweep::<true>(data, holes, dim, n, nonzero, out, links)
        } else {
            self.sweep::<false>(data, holes, dim, n, nonzero, out, links)
        }
    }

    #[cfg_attr(target_arch = "wasm32", inline(never))]
    fn sweep<const FIXED: bool>(
        &mut self, data: &[f64], holes: &[u32], dim: usize, n: usize, nonzero: bool,
        out: &mut Vec<u32>, adjacency: &mut impl Adjacency,
    ) -> Result<(), Option<&Self>> {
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
                return Err(None);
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

        // An explicit closing point creates a zero-length edge. Hand off
        // the sorted ranks before allocating any regions or building events.
        if holes.is_empty() && self.pts[0] == self.pts[n - 1] {
            return Err(Some(self));
        }

        // Orient each edge once. Scatter the events directly into sweep order so
        // the inner loop can read vertex, predecessor and event kind together.
        // The low bit of each packed rank moves to the high bit of the vertex
        let mut first = 0;
        for h in 0..=holes.len() {
            // the contour from vertex `first` up to `end`
            let end = if h < holes.len() { holes[h] as usize } else { n };
            if end > n || end < first + 3 {
                return Err(Some(self));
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
        // Each new region consumes two distinct starting edges. At a shared
        // event with k vertices a split takes three nodes and at most k - 1
        // other intervals open. A merge takes two pushes. Thus 3n suffices.
        let slots = if FIXED {
            let slots = (n / 2) * STRIDE as usize;
            if self.chains.len() < slots {
                self.chains.resize(slots, 0);
            }
            slots
        } else {
            if self.nodes.len() < 3 * n {
                self.nodes.resize(3 * n, Node::default());
            }
            3 * n
        };
        if let Some(links) = adjacency.links() {
            links.begin(n, slots, small && max[0] - min[0] <= 4096. && max[1] - min[1] <= 4096.);
        }
        let work = Work::<FIXED, _> {
            adjacency,
            pts: &self.pts,
            events: &self.events[..n],
            spans: &self.spans,
            edges: &mut self.edges,
            regions: &mut self.regions,
            chains: &mut self.chains,
            nodes: &mut self.nodes,
            hints: &mut self.hints,
            places,
            hint_min: min[0],
            hint_scale: places as f64 / (max[0] - min[0] + 1.0),
            starts: &mut self.starts,
            triangles: out.spare_capacity_mut().as_chunks_mut::<3>().0,
            s: State { regions_used: 0, used: 0, shared: false, pending: Pending::NONE, triangles: 0 },
        };
        let Some((triangles, shared)) = work.events(n, nonzero) else { return Err(Some(self)) };
        self.shared = shared;
        // SAFETY: put initializes three consecutive slots before advancing
        // the count. Failed attempts leave the original length untouched
        unsafe { out.set_len(start + 3 * triangles) };
        if let Some(links) = adjacency.links() {
            if !links.legalize(&self.pts[..n], out) {
                return Err(Some(self));
            }
        }
        Ok(())
    }
}

/// Borrow the workspace for one sweep. Passing the slices by value keeps
/// the hot loop independent of the vectors that own their storage.
struct Work<'a, const FIXED: bool, A> {
    adjacency: &'a mut A,
    pts: &'a [[f64; 2]],
    events: &'a [Event],
    spans: &'a [Span],
    edges: &'a mut [Edge],
    regions: &'a mut [Region],
    chains: &'a mut [u32],
    nodes: &'a mut [Node<u32>],
    // For finding where a vertex is among many active edges: an active edge that was last seen near each
    // of a row of places across the box, to start looking from (see `locate`). No places: from the left
    hints: &'a mut [u32],
    places: usize,
    hint_min: f64,
    hint_scale: f64,
    starts: &'a mut Vec<u32>,
    triangles: &'a mut [[std::mem::MaybeUninit<u32>; 3]],
    s: State,
}

impl<const FIXED: bool, A: Adjacency> Work<'_, FIXED, A> {
    #[inline(always)]
    fn events(mut self, n: usize, nonzero: bool) -> Option<(usize, bool)> {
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
            let Event { vertex: v, prev: p, kind } = *at!(self.events, k);
            if v & SAME != 0 {
                // several vertices at one point: all of them at once
                self.s.shared = true;
                let mut end = k + 1;
                while at!(self.events, end).vertex & SAME != 0 {
                    end += 1;
                }
                end += 1;
                if end == k + 2 {
                    if let Some(done) = self.touch(self.events[k], self.events[k + 1]) {
                        if !done { return None; }
                        k = end;
                        continue;
                    }
                }
                self = self.point(k, end, left, nonzero)?;
                k = end;
                continue;
            }
            k += 1;
            // edge p comes to v and edge v leaves it, going around the contour

            // Test the two less common extrema separately. Ordinary vertices
            // fall through without a single hard-to-predict branch.
            match kind {
                0 => {
                    // both edges start, between edges l and e: a region opens, or one splits in two. v has
                    // to be off every other edge
                    let (l, e) = self.locate(v, left)?;
                    let q = at!(self.spans, v).lo; // the vertex after v in its contour: edge v starts here
                    let (pp, pv, pq) = (self.p(p), self.p(v), self.p(q));
                    let turn = (pp[0] - pv[0]) * (pq[1] - pv[1]) - (pp[1] - pv[1]) * (pq[0] - pv[0]);
                    if !(turn > 0.0 || turn < 0.0) {
                        return None;
                    }
                    let (el, er) = if turn < 0.0 { (p, v) } else { (v, p) };
                    let Edge { right_side, region: a, .. } = *at!(self.edges, l);
                    let inside = !right_side;
                    // Every outside interval has winding zero. An inside interval starts
                    // at l, so its winding is just the direction of l. A split must
                    // cancel that winding, or the new gap would still be filled
                    if nonzero && inside && self.down(l) == self.down(el) {
                        return None;
                    }
                    self.insert_pair(l, el, er, e);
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
                        return None;
                    }
                    // el and er, the left and the right one of the two, between edges l and r
                    let (el, er) = if p_left { (p, v) } else { (v, p) };
                    let (l, r) = (at!(self.edges, el).left, at!(self.edges, er).right);
                    let (pa, pc, pd) = (self.p(v), self.p(at!(self.spans, p).up), self.p(at!(self.spans, v).up));
                    let along = (pa[0] - pc[0]) * (pa[1] - pd[1]) - (pa[1] - pc[1]) * (pa[0] - pd[0]);
                    if !(self.between(v, l, r) & (along != 0.0)) {
                        return None;
                    }
                    // (if the left one is a right side, what is between the two is outside)
                    let Edge { region: a, right_side: outside, .. } = *at!(self.edges, el);
                    if !outside {
                        if !self.close(a, v) {
                            return None; // corners left over
                        }
                    } else {
                        let b = at!(self.edges, er).region;
                        self.merge(a, b, v, v);
                        at_mut!(self.edges, r).region = a;
                    }
                    at_mut!(self.edges, l).right = r;
                    at_mut!(self.edges, r).left = l;
                    if !FIXED {
                        self.retire_pair(el, er, l);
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
                        return None;
                    }
                    self.push(region, right_side, v);
                }
            }
        }
        (self.edges[n].right == right).then_some((self.s.triangles, self.s.shared))
    }

    #[inline(always)]
    fn insert_pair(&mut self, l: u32, a: u32, b: u32, r: u32) {
        for (prev, e, next) in [(l, a, b), (a, b, r)] {
            let edge = at_mut!(self.edges, e);
            (edge.left, edge.right, edge.active) = (prev, next, true);
        }
        at_mut!(self.edges, l).right = a;
        at_mut!(self.edges, r).left = b;
    }

    #[inline(always)]
    fn retire_pair(&mut self, a: u32, b: u32, l: u32) {
        for e in [a, b] {
            let edge = at_mut!(self.edges, e);
            (edge.active, edge.left) = (false, l);
        }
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
        self.insert_pair(l, a, b, r);
        if !FIXED {
            self.retire_pair(el, er, l);
            self.hint(v, b);
        }
        Some(true)
    }

    /// Only shared points that cannot be resolved by `touch` reach this handler.
    #[inline(never)]
    fn point(mut self, from: usize, to: usize, left: u32, nonzero: bool) -> Option<Self> {
        // Other shared events need the crossing sweep to unify CDT indices
        if self.adjacency.links().is_some() {
            return None;
        }
        let v0 = self.events[from].vertex & !SAME;
        let here = self.p(v0);
        // Incoming edges already form an ordered run in the active list.
        // Keep one anchor and the expected count. Only departures need sorting.
        let (mut first, mut count) = (0, 0);
        self.starts.clear();
        for event in &self.events[from..to] {
            let v = event.vertex & !SAME;
            for e in [event.prev, v] {
                let span = self.spans[e as usize];
                if self.p(span.up ^ span.lo ^ v) == here {
                    return None;
                }
                if span.lo == v {
                    first = e;
                    count += 1;
                    continue;
                }
                let mut j = self.starts.len();
                while j > 0 {
                    let side = self.side(self.starts[j - 1], span.lo);
                    if side < 0.0 {
                        break;
                    }
                    if !(side > 0.0) {
                        return None;
                    }
                    j -= 1;
                }
                self.starts.insert(j, e);
            }
        }

        let (l, r);
        let mut last = first;
        if count == 0 {
            (l, r) = self.locate(v0, left)?;
        } else {
            let (pts, spans) = (self.pts, self.spans);
            let ends_here = |e: u32| e < left && pts[spans[e as usize].lo as usize] == here;
            while ends_here(self.edges[first as usize].left) {
                first = self.edges[first as usize].left;
            }
            l = self.edges[first as usize].left;
            let mut e = first;
            let mut previous_side = self.edges[l as usize].right_side;
            for i in 0..count {
                if !ends_here(e) || self.edges[e as usize].right_side == previous_side {
                    return None;
                }
                previous_side = !previous_side;
                if i > 0 {
                    if !(self.side(last, self.spans[e as usize].up) < 0.0) {
                        return None;
                    }
                    let prev = self.edges[last as usize];
                    if !prev.right_side && !self.close(prev.region, self.spans[last as usize].lo) {
                        return None;
                    }
                }
                let edge = &mut self.edges[e as usize];
                if !FIXED {
                    (edge.active, edge.left) = (false, l);
                }
                last = e;
                e = edge.right;
            }
            r = e;
            if ends_here(r) || !self.between(v0, l, r) {
                return None;
            }
        }

        // The exterior gaps either meet, split, or continue past the point.
        let Edge { right_side, region: a, .. } = self.edges[l as usize];
        let inside_left = !right_side;
        let t = self.starts.len();
        let b = self.edges[r as usize].region;
        if t == 0 && inside_left {
            self.merge(a, b, self.spans[first as usize].lo, self.spans[last as usize].lo);
            self.edges[r as usize].region = a;
        } else if t > 0 {
            let (u, v) = (self.starts[0], self.starts[t - 1]);
            let (x, y) = (self.spans[u as usize].up, self.spans[v as usize].up);
            if count == 0 && inside_left {
                self.edges[r as usize].region = self.split(a, x, y);
            } else {
                if inside_left {
                    self.push(a, true, x);
                }
                if self.edges[r as usize].right_side {
                    self.push(b, false, y);
                }
            }
            if inside_left {
                self.set_side(u, a, true);
            }
            if self.edges[r as usize].right_side {
                self.set_side(v, self.edges[r as usize].region, false);
            }
        }
        // Only the gaps between outgoing edges are new. When the gap before
        // s is filled, the next one must be empty, so the directions cancel
        let mut before = l;
        for j in 0..t {
            let s = self.starts[j];
            let inside_before = inside_left ^ (j & 1 == 1);
            if j + 1 < t && nonzero && inside_before && self.down(before) == self.down(s) {
                return None;
            }
            {
                let edge = &mut self.edges[s as usize];
                (edge.left, edge.active) = (before, true);
            }
            self.edges[before as usize].right = s;
            before = s;
            if j + 1 < t && !inside_before {
                self.open(s, self.starts[j + 1], self.spans[s as usize].up);
            }
        }
        self.edges[before as usize].right = r;
        self.edges[r as usize].left = before;
        if !FIXED {
            self.hint(v0, before);
        }
        Some(self)
    }
}

#[cfg(test)]
#[path = "../tests/unit/planar.rs"]
mod tests;
