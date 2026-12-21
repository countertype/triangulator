//! The full sweep: polygons with holes that may touch, overlap or cross themselves
//!
//! A line is swept over the vertices in (y, x) order. The edges that cross it are kept in order from left
//! to right. There is one general rule for every point that anything happens at (an event): take out the
//! edges that come down to the point, whether they end there or go through it, and put in the ones that
//! leave it, in order of direction, with shorter ways through it for a point that is one vertex and
//! nothing else. Every gap between two edges has a winding number: how many more edges to its left go
//! down than up, following the contours. That tells if the gap is inside, and an edge with inside on one
//! side only is a boundary. A region is a run of inside gaps from one boundary to the next, and has a
//! chain of the vertices above the line that still border untriangulated area, cut back whenever a corner
//! on it bends away from the region, each cut giving a triangle. Two neighboring edges that cross
//! further down give an event at the crossing, where a vertex is added


#[derive(Clone, Copy, Default)]
struct Edge {
    up: i32,     // start of the remaining piece, advanced at each split
    lo: i32,     // original lower endpoint
    top: i32,    // original upper endpoint, used with lo for all line tests
    generation: u32, // splits since this edge entered the sweep
    pos: i32,    // where it is among the active edges
    wind_of: i32, // winding number of the gap to its right
    region: i32, // region of that gap, or -1 if it's outside
    wind: i32,   // 1 if it goes down following its contour, -1 if up
}

#[derive(Clone, Copy, Default)]
struct Vertex {
    e0: i32, // its two edges
    e1: i32,
}

/// A region's chain is a run of vertices, chains[lo..hi], from the one on its left side to the one on its
/// right, in a stretch of its own, chains[start..end], with room to grow at either end. What a vertex
/// costs is mostly waiting for one read from memory that the next depends on, and this way the corner at
/// an end of a chain is read by place, not by following links. When the room runs out, or a region
/// splits, or two become one, vertices are copied to a new stretch: they are few
#[derive(Clone, Copy, Default)]
struct Region {
    lo: u32,
    hi: u32,
    last: u32, // where the most recent vertex is
    start: u32,
    end: u32,
}

/// Room left at either end of a new chain, besides as much as it is long
const ROOM: u32 = 8;

#[derive(Clone, Copy)]
struct Event {
    x: f64,
    y: f64,
    e: i32,
    f: i32,
    generations: [u32; 2], // discard the event if either edge has since been split
}

/// (ax, ay) comes before (bx, by) in sweep order
#[inline(always)]
fn above(ax: f64, ay: f64, bx: f64, by: f64) -> bool {
    ay < by || (ay == by && ax < bx)
}

#[inline(always)]
fn put(list: &mut Vec<i32>, k: usize, value: i32) {
    if k < list.len() {
        list[k] = value;
    } else {
        list.push(value);
    }
}

#[derive(Default)]
pub(crate) struct Crossing {
    cap: usize, // input vertices and edges
    pub(crate) pts: Vec<[f64; 2]>, // input vertices followed by crossings, in output order
    verts: Vec<Vertex>,
    edges: Vec<Edge>,
    order: Vec<i32>, // input vertices in sweep order
    order2: Vec<i32>,
    k0: Vec<u32>, // sort keys
    k1: Vec<u32>,
    act: Vec<i32>, // active edges, left to right
    regions: Vec<Region>,
    chains: Vec<i32>,
    chains_used: usize,
    na: i32,
    nonzero: bool,
    out: Vec<u32>,
    added: Vec<f64>,
    leaving: Vec<i32>,      // edges that leave the current point
    leaving_wind: Vec<i32>, // winding number to the right of each
    here: Vec<i32>,         // input vertices at the current point
    heap: Vec<Event>,    // crossings found and not reached yet, as a binary heap by (y, x)
    pub(crate) reason: &'static str,
    pub(crate) leftover: u32,
    pub(crate) widened: u32,
}

impl Crossing {
    /// Only input vertices need incident edges, sort keys and slots in the active list
    fn alloc(&mut self, size: usize) {
        self.cap = size;
        self.verts.resize(size, Vertex::default());
        self.edges.resize(size, Edge::default());
        self.order.resize(size, 0);
        self.order2.resize(size, 0);
        self.k0.resize(size, 0);
        self.k1.resize(size, 0);
        self.act.resize(size + 4, 0);
    }

    #[inline(always)]
    fn p(&self, v: i32) -> [f64; 2] {
        *at!(self.pts, v)
    }

    /// < 0 if edge e passes to the left of the point, > 0 if to the right, 0 if through it
    #[inline(always)]
    fn side(&self, e: i32, px: f64, py: f64) -> f64 {
        let edge = at!(self.edges, e);
        let a = self.p(edge.top);
        let b = self.p(edge.lo);
        (b[0] - a[0]) * (py - a[1]) - (b[1] - a[1]) * (px - a[0])
    }

    /// The lines of the three edges go through one point. This is asked of the lines as given, not of a
    /// crossing point that has been rounded, so that edges that meet in one point are taken there together
    fn concurrent(&self, e: i32, f: i32, g: i32) -> bool {
        let line = |e: i32| {
            let edge = at!(self.edges, e);
            let p = self.p(edge.top);
            let q = self.p(edge.lo);
            let a = q[1] - p[1];
            let b = p[0] - q[0];
            (a, b, a * p[0] + b * p[1])
        };
        let (a1, b1, c1) = line(e);
        let (a2, b2, c2) = line(f);
        let (a3, b3, c3) = line(g);
        a1 * (b2 * c3 - b3 * c2) - b1 * (a2 * c3 - a3 * c2) + c1 * (a2 * b3 - a3 * b2) == 0.0
    }

    /// the two edges lie on one line
    fn same_line(&self, e: i32, f: i32) -> bool {
        let edge = at!(self.edges, f);
        let a = self.p(edge.top);
        let b = self.p(edge.lo);
        self.side(e, a[0], a[1]) == 0.0 && self.side(e, b[0], b[1]) == 0.0
    }

    /// index of the first active edge that isn't to the left of the point
    #[inline]
    fn find_pos(&self, px: f64, py: f64) -> i32 {
        let (mut lo, mut hi) = (0, self.na);
        while lo < hi {
            let mid = (lo + hi) >> 1;
            if self.side(*at!(self.act, mid), px, py) < 0.0 {
                lo = mid + 1;
            } else {
                hi = mid;
            }
        }
        lo
    }

    /// The hint is useful only when both neighbors clearly bracket the crossing
    /// Cancellation here just sends us to the ordinary search. All incidence
    /// and winding tests still use the original predicates
    #[inline]
    fn clear_side(&self, e: i32, x: f64, y: f64, sign: f64) -> bool {
        let edge = &self.edges[e as usize];
        let [ax, ay] = self.p(edge.top);
        let [bx, by] = self.p(edge.lo);
        let u = (bx - ax) * (y - ay);
        let v = (by - ay) * (x - ax);
        (u - v) * sign > (u.abs() + v.abs()) * f64::EPSILON.sqrt()
    }

    /// All consecutive edges through the point, starting at the first candidate
    #[inline]
    fn incident_end(&self, mut hi: i32, x: f64, y: f64) -> i32 {
        while hi < self.na && self.side(self.act[hi as usize], x, y) == 0.0 {
            hi += 1;
        }
        hi
    }

    /// A stretch for a chain of `len` vertices with `room` to grow at either end. Returns where it starts
    #[inline]
    fn stretch(&mut self, len: u32, room: u32) -> u32 {
        let start = self.chains_used;
        self.chains_used += (len + 2 * room) as usize;
        if self.chains_used > self.chains.len() {
            self.chains.resize(2 * self.chains_used, 0);
        }
        start as u32
    }

    /// A region with vertex v as its chain
    #[inline]
    fn new_region(&mut self, v: i32) -> i32 {
        let start = self.stretch(1, ROOM);
        let at = start + ROOM;
        *at_mut!(self.chains, at) = v;
        self.regions.push(Region { lo: at, hi: at + 1, last: at, start, end: at + 1 + ROOM });
        self.regions.len() as i32 - 1
    }

    /// Move the chain of region r to a new stretch, with room at either end for as much as it is long
    /// and `extra` more
    #[cold]
    #[inline(never)]
    fn grow(&mut self, r: i32, extra: u32) {
        let Region { lo, hi, last, .. } = *at!(self.regions, r);
        let len = hi - lo;
        let room = len + extra + ROOM;
        let start = self.stretch(len, room);
        let at = start + room;
        self.chains.copy_within(lo as usize..hi as usize, at as usize);
        *at_mut!(self.regions, r) = Region { lo: at, hi: at + len, last: at + (last - lo), start, end: at + len + room };
    }

    /// the corner at b bends away from the region below the chain a, b, c
    #[inline(always)]
    fn bends(&self, a: i32, b: i32, c: i32) -> f64 {
        let (a, b, c) = (self.p(a), self.p(b), self.p(c));
        let turn = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
        if turn == 0.0 && (a[0] - c[0]).abs() + (a[1] - c[1]).abs()
            < f64::EPSILON * ((a[0] - b[0]).abs() + (a[1] - b[1]).abs()) {
            // When a and c are close, subtracting b can erase their separation
            (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
        } else {
            turn
        }
    }

    #[inline(always)]
    fn triangle(&mut self, a: i32, b: i32, c: i32) {
        self.out.extend_from_slice(&[a as u32, b as u32, c as u32]);
    }

    /// Cut corners back from the right end of the chain at chains[lo..hi], where vertex v has just been
    /// put. Leave straight corners in place to preserve shared edge endpoints
    #[inline(always)]
    fn cut_right(&mut self, lo: u32, mut hi: u32, v: i32) -> u32 {
        while hi - lo >= 3 {
            let (a, b) = (*at!(self.chains, hi - 3), *at!(self.chains, hi - 2));
            let t = self.bends(a, b, v);
            if !(t > 0.0) {
                break;
            }
            self.triangle(a, b, v);
            *at_mut!(self.chains, hi - 2) = v;
            hi -= 1;
        }
        hi
    }

    /// The same from the left end. Returns where the chain starts then
    #[inline(always)]
    fn cut_left(&mut self, mut lo: u32, hi: u32, v: i32) -> u32 {
        while hi - lo >= 3 {
            let (b, c) = (*at!(self.chains, lo + 1), *at!(self.chains, lo + 2));
            let t = self.bends(v, b, c);
            if !(t > 0.0) {
                break;
            }
            self.triangle(v, b, c);
            *at_mut!(self.chains, lo + 1) = v;
            lo += 1;
        }
        lo
    }

    /// Put vertex v at the right end of the chain of region r
    #[inline]
    fn append_right(&mut self, r: i32, v: i32) {
        if at!(self.regions, r).hi == at!(self.regions, r).end {
            self.grow(r, 0);
        }
        let Region { lo, hi, .. } = *at!(self.regions, r);
        *at_mut!(self.chains, hi) = v;
        let hi = self.cut_right(lo, hi + 1, v);
        let region = at_mut!(self.regions, r);
        region.hi = hi;
        region.last = hi - 1;
    }

    /// Put vertex v at the left end of the chain of region r
    #[inline]
    fn prepend_left(&mut self, r: i32, v: i32) {
        if at!(self.regions, r).lo == at!(self.regions, r).start {
            self.grow(r, 0);
        }
        let Region { lo, hi, .. } = *at!(self.regions, r);
        *at_mut!(self.chains, lo - 1) = v;
        let lo = self.cut_left(lo - 1, hi, v);
        let region = at_mut!(self.regions, r);
        region.lo = lo;
        region.last = lo;
    }

    fn push_crossing(&mut self, x: f64, y: f64, e: i32, f: i32) {
        let generations = [self.edges[e as usize].generation, self.edges[f as usize].generation];
        let item = Event { x, y, e, f, generations };
        let mut i = self.heap.len();
        self.heap.push(item);
        while i > 0 {
            let parent = (i - 1) >> 1;
            let up = self.heap[parent];
            if !above(x, y, up.x, up.y) {
                break;
            }
            self.heap[i] = up;
            i = parent;
        }
        self.heap[i] = item;
    }

    fn pop_crossing(&mut self) {
        let Some(item) = self.heap.pop() else { return };
        let last = self.heap.len();
        if last == 0 {
            return;
        }
        let mut i = 0;
        loop {
            let mut child = 2 * i + 1;
            if child >= last {
                break;
            }
            if child + 1 < last && above(self.heap[child + 1].x, self.heap[child + 1].y, self.heap[child].x, self.heap[child].y) {
                child += 1;
            }
            if !above(self.heap[child].x, self.heap[child].y, item.x, item.y) {
                break;
            }
            self.heap[i] = self.heap[child];
            i = child;
        }
        self.heap[i] = item;
    }

    /// If the neighboring active edges at i and i + 1 have to cross below the point, remember where. They
    /// do if the one on the left ends up on the right: the lower end that comes first is on the wrong
    /// side of the other edge. `leaving` is for two edges that both leave the point, which can't cross at
    /// it again
    // Let the WASM optimizer share this test across call sites
    #[cfg_attr(not(target_arch = "wasm32"), inline(always))]
    fn check_crossing(&mut self, i: i32, px: f64, py: f64, leaving: bool) {
        if i < 0 || i + 1 >= self.na {
            return;
        }
        let (e, f) = (*at!(self.act, i), *at!(self.act, i + 1));
        let (a, b) = (at!(self.edges, e).lo, at!(self.edges, f).lo);
        let (pa, pb) = (self.p(a), self.p(b));
        if pa[0] == pb[0] && pa[1] == pb[1] {
            return;
        }
        // kept short, as nearly every pair stops here: the rest is in its own function
        let e_first = pa[1] < pb[1] || (pa[1] == pb[1] && pa[0] < pb[0]);
        let other = at!(self.edges, if e_first { f } else { e });
        let (t, u) = (self.p(other.top), self.p(other.lo));
        let s = if e_first {
            (u[1] - t[1]) * (pa[0] - t[0]) - (u[0] - t[0]) * (pa[1] - t[1])
        } else {
            (u[0] - t[0]) * (pb[1] - t[1]) - (u[1] - t[1]) * (pb[0] - t[0])
        };
        if s >= 0.0 {
            self.note_crossing(e, f, a, b, e_first, s, px, py, leaving);
        }
    }

    #[cold]
    #[inline(never)]
    #[allow(clippy::too_many_arguments)]
    fn note_crossing(&mut self, e: i32, f: i32, a: i32, b: i32, e_first: bool, s: f64, px: f64, py: f64, leaving: bool) {
        let first = self.p(if e_first { a } else { b });
        if s == 0.0 {
            // Two edges with a common origin can meet again only if they
            // overlap. Resolve a rounded direction tie at their lower ends
            if leaving && self.p(self.edges[e as usize].top) == self.p(self.edges[f as usize].top)
                && self.leaves_left(e, f)
            {
                return;
            }
            // the end is on the other edge: that edge has to be taken there too, when the end is reached
            self.push_crossing(first[0], first[1], e, f);
            return;
        }

        // where the lines of the two edges meet
        let (ee, ef) = (*at!(self.edges, e), *at!(self.edges, f));
        let (pa, pb, pc, pd) = (self.p(ee.top), self.p(ee.lo), self.p(ef.top), self.p(ef.lo));
        let o3 = (pd[0] - pc[0]) * (pa[1] - pc[1]) - (pd[1] - pc[1]) * (pa[0] - pc[0]);
        let o4 = (pd[0] - pc[0]) * (pb[1] - pc[1]) - (pd[1] - pc[1]) * (pb[0] - pc[0]);
        let t = o3 / (o3 - o4);
        let mut x = pa[0] + t * (pb[0] - pa[0]);
        let mut y = pa[1] + t * (pb[1] - pa[1]);

        // rounding can put that outside of where it has to be: from the point to the first lower end;
        // and two edges that start at the same point have their one crossing there
        let (c, d) = (self.p(ee.up), self.p(ef.up));
        if !above(px, py, x, y) || (c[0] == d[0] && c[1] == d[1]) {
            if leaving {
                return;
            }
            x = px;
            y = py;
        } else if above(first[0], first[1], x, y) {
            x = first[0];
            y = first[1];
        }
        self.push_crossing(x, y, e, f);
    }

    /// edge a leaves a point to the left of edge b, going by the direction of their lines
    #[inline]
    fn leaves_left(&self, a: i32, b: i32) -> bool {
        let (ea, eb) = (at!(self.edges, a), at!(self.edges, b));
        let (a1, a2, b1, b2) = (self.p(ea.top), self.p(ea.lo), self.p(eb.top), self.p(eb.lo));
        let turn = (a2[0] - a1[0]) * (b2[1] - b1[1]) - (a2[1] - a1[1]) * (b2[0] - b1[0]);
        if turn == 0.0 && a1 == b1 {
            (a2[0] - a1[0]) * (b2[1] - a2[1]) < (a2[1] - a1[1]) * (b2[0] - a2[0])
        } else {
            turn < 0.0
        }
    }

    /// move the active edges at [from, end) to start at `to`, keeping where each one is up to date
    #[inline]
    fn move_edges(&mut self, to: i32, from: i32, end: i32) {
        let by = to - from;
        if by < 0 {
            for i in from..end {
                let e = *at!(self.act, i);
                *at_mut!(self.act, i + by) = e;
                at_mut!(self.edges, e).pos = i + by;
            }
        } else {
            for i in (from..end).rev() {
                let e = *at!(self.act, i);
                *at_mut!(self.act, i + by) = e;
                at_mut!(self.edges, e).pos = i + by;
            }
        }
    }

    /// v comes before u in sweep order
    #[inline(always)]
    fn before(&self, v: i32, u: i32) -> bool {
        let (v, u) = (self.p(v), self.p(u));
        v[1] < u[1] || (v[1] == u[1] && v[0] < u[0])
    }

    /// Put the first m vertices in `order` in sweep order: by y, then by x. Short runs by insertion, then
    /// merged; vertices at the same point stay in the order they came in
    fn sort_order(&mut self, m: usize) {
        const RUN: usize = 16;
        let mut s = 0;
        while s < m {
            let e = (s + RUN).min(m);
            self.insertion_sort(s, e);
            s += RUN;
        }
        let mut w = RUN;
        while w < m {
            let mut s = 0;
            while s < m {
                let (mid, e) = ((s + w).min(m), (s + 2 * w).min(m));
                let (mut i, mut j, mut o) = (s, mid, s);
                while i < mid && j < e {
                    let (u, v) = (self.order[i], self.order[j]);
                    if self.before(v, u) {
                        self.order2[o] = v;
                        j += 1;
                    } else {
                        self.order2[o] = u;
                        i += 1;
                    }
                    o += 1;
                }
                while i < mid {
                    self.order2[o] = self.order[i];
                    o += 1;
                    i += 1;
                }
                while j < e {
                    self.order2[o] = self.order[j];
                    o += 1;
                    j += 1;
                }
                s += 2 * w;
            }
            std::mem::swap(&mut self.order, &mut self.order2);
            w *= 2;
        }
    }

    #[inline]
    fn insertion_sort(&mut self, start: usize, end: usize) {
        for i in start + 1..end {
            let v = *at!(self.order, i);
            let mut j = i;
            while j > start {
                let u = *at!(self.order, j - 1);
                if !self.before(v, u) {
                    break;
                }
                *at_mut!(self.order, j) = u;
                j -= 1;
            }
            *at_mut!(self.order, j) = v;
        }
    }

    /// The same for whole-number coordinates in a box of width w and at most 2^32 points, with (min_x,
    /// min_y) as its corner: each vertex gets its place in the box as a key, and those are sorted a byte
    /// at a time
    fn sort_order_ints(&mut self, m: usize, min_x: f64, min_y: f64, w: f64, size: f64) {
        for k in 0..m {
            let p = self.p(self.order[k]);
            self.k0[k] = ((p[1] - min_y) * w + (p[0] - min_x)) as u32;
        }
        let bits = 32 - ((size - 1.0) as u32).leading_zeros();
        let mut counts = [0u32; 256];
        let mut shift = 0;
        while shift < bits {
            counts.fill(0);
            for &key in &self.k0[..m] {
                counts[((key >> shift) & 255) as usize] += 1;
            }
            let mut sum = 0;
            for c in counts.iter_mut() {
                let n = *c;
                *c = sum;
                sum += n;
            }
            for k in 0..m {
                let key = self.k0[k];
                let slot = &mut counts[((key >> shift) & 255) as usize];
                let at = *slot as usize;
                *slot += 1;
                self.k1[at] = key;
                self.order2[at] = self.order[k];
            }
            std::mem::swap(&mut self.k0, &mut self.k1);
            std::mem::swap(&mut self.order, &mut self.order2);
            shift += 8;
        }
    }

    /// Put the first m vertices in `order` in sweep order. A few are sorted by insertion; more by their
    /// place in the box around them, if they're whole numbers and the box isn't too big for that; else by
    /// merging
    fn sort_vertices(&mut self, m: usize) {
        if m <= 48 {
            self.insertion_sort(0, m);
            return;
        }
        let (mut min_x, mut min_y, mut max_x, mut max_y) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
        let mut ints = true;
        for k in 0..m {
            let [x, y] = self.p(self.order[k]);
            min_x = min_x.min(x);
            max_x = max_x.max(x);
            min_y = min_y.min(y);
            max_y = max_y.max(y);
            ints &= x == (x as i32) as f64 && y == (y as i32) as f64;
        }
        let width = max_x - min_x + 1.0;
        let size = (max_y - min_y + 1.0) * width;
        if ints && size <= 4294967296.0 {
            self.sort_order_ints(m, min_x, min_y, width, size);
        } else {
            self.sort_order(m);
        }
    }

    #[inline(always)]
    fn inside(&self, wind: i32) -> bool {
        if self.nonzero {
            wind != 0
        } else {
            wind & 1 != 0
        }
    }

    /// Split region a in two at vertex v, which is inside it, and give the part on the right: the chain
    /// is split at its most recent vertex, which v is in sight of
    fn split_region(&mut self, a: i32, v: i32) -> i32 {
        if at!(self.regions, a).hi == at!(self.regions, a).end {
            self.grow(a, 0);
        }
        // the new region, on the right, gets v and then a copy of the chain from its most recent vertex
        // on; the region keeps the chain up to that one, and then v
        let Region { lo, hi, last, .. } = *at!(self.regions, a);
        let moved = hi - last;
        let room = moved + ROOM;
        let start = self.stretch(moved + 1, room);
        let at = start + room;
        *at_mut!(self.chains, at) = v;
        self.chains.copy_within(last as usize..hi as usize, at as usize + 1);
        self.regions.push(Region { lo: at, hi: at + 1 + moved, last: at, start, end: at + 1 + moved + room });
        let b = self.regions.len() as i32 - 1;

        *at_mut!(self.chains, last + 1) = v;
        let a_hi = self.cut_right(lo, last + 2, v);
        let region = at_mut!(self.regions, a);
        region.hi = a_hi;
        region.last = a_hi - 1;

        let b_lo = self.cut_left(at, at + 1 + moved, v);
        let region = at_mut!(self.regions, b);
        region.lo = b_lo;
        region.last = b_lo;
        b
    }

    /// Regions a and b, which have just been given the same vertex at the right and left end of their
    /// chains, become one: a, with the chain of b after its own
    fn join_regions(&mut self, a: i32, b: i32) {
        let Region { lo: b_lo, hi: b_hi, .. } = *at!(self.regions, b);
        let moved = b_hi - b_lo - 1;
        if at!(self.regions, a).hi + moved > at!(self.regions, a).end {
            self.grow(a, moved);
        }
        let hi = at!(self.regions, a).hi;
        self.chains.copy_within(b_lo as usize + 1..b_hi as usize, hi as usize);
        let region = at_mut!(self.regions, a);
        region.hi = hi + moved;
        region.last = hi - 1;
    }

    /// With exact arithmetic nothing is left of the chain of a region that closes at vertex v but its two
    /// ends. A rounded crossing point can make a corner bend the wrong way by a hair and hold back the
    /// ones before it: v is below all that's left, so fan it out from there
    fn fan_leftover(&mut self, r: i32, v: i32) {
        let Region { lo, hi, .. } = *at!(self.regions, r);
        for c in lo..hi.saturating_sub(2) {
            let (vc, vn) = (*at!(self.chains, c), *at!(self.chains, c + 1));
            if self.bends(vc, vn, v) != 0.0 {
                self.triangle(vc, vn, v);
            }
            self.leftover += 1;
        }
    }

    /// The same as `handle_point`, for what almost every point of a valid input is: one vertex v, with
    /// nothing else there but its own two edges, which are the ones at [lo, hi). An edge ends and the other
    /// goes on in its place; or both start, and a region opens or splits; or both end, and a region closes
    /// or two become one. Returns false if the point is something else
    fn handle_vertex(&mut self, px: f64, py: f64, v: i32, lo: i32, hi: i32) -> bool {
        let Vertex { e0, e1 } = *at!(self.verts, v);
        let starts0 = at!(self.edges, e0).up == v;
        let starts1 = at!(self.edges, e1).up == v;
        let left_edge = if lo > 0 { *at!(self.act, lo - 1) } else { -1 };
        let wind_left = if lo > 0 { at!(self.edges, left_edge).wind_of } else { 0 };
        let in_left = self.inside(wind_left);

        if starts0 != starts1 {
            let (up, down) = if starts0 { (e1, e0) } else { (e0, e1) };
            if hi - lo != 1 || *at!(self.act, lo) != up {
                return false;
            }
            let Edge { wind_of: wind, region, .. } = *at!(self.edges, up);
            let edge = at_mut!(self.edges, down);
            edge.wind_of = wind;
            edge.region = region;
            edge.pos = lo;
            *at_mut!(self.act, lo) = down;
            if self.inside(wind) != in_left {
                if in_left {
                    let r = at!(self.edges, left_edge).region;
                    self.append_right(r, v);
                } else {
                    self.prepend_left(region, v);
                }
            }
            self.check_crossing(lo - 1, px, py, false);
            self.check_crossing(lo, px, py, false);
            return true;
        }

        if starts0 {
            if hi != lo {
                return false;
            }
            let el = if self.leaves_left(e1, e0) { e1 } else { e0 };
            let er = if el == e0 { e1 } else { e0 };
            let wind = wind_left + at!(self.edges, el).wind;
            if wind + at!(self.edges, er).wind != wind_left {
                return false;
            }
            self.move_edges(lo + 2, lo, self.na);
            self.na += 2;
            *at_mut!(self.act, lo) = el;
            *at_mut!(self.act, lo + 1) = er;
            let (region_l, region_r) = if self.inside(wind) == in_left {
                let r = if in_left { at!(self.edges, left_edge).region } else { -1 };
                (r, r)
            } else if !in_left {
                (self.new_region(v), -1)
            } else {
                let a = at!(self.edges, left_edge).region;
                let b = self.split_region(a, v);
                let mut i = lo + 2;
                while i < self.na && at!(self.edges, *at!(self.act, i)).region == a {
                    let e = *at!(self.act, i);
                    at_mut!(self.edges, e).region = b;
                    i += 1;
                }
                (-1, b)
            };
            let edge = at_mut!(self.edges, el);
            edge.pos = lo;
            edge.wind_of = wind;
            edge.region = region_l;
            let edge = at_mut!(self.edges, er);
            edge.pos = lo + 1;
            edge.wind_of = wind_left;
            edge.region = region_r;
            self.check_crossing(lo - 1, px, py, false);
            self.check_crossing(lo, px, py, true);
            self.check_crossing(lo + 1, px, py, false);
            return true;
        }

        if hi - lo != 2 {
            return false;
        }
        let (f0, f1) = (*at!(self.act, lo), *at!(self.act, lo + 1));
        if at!(self.edges, f1).wind_of != wind_left || !((f0 == e0 && f1 == e1) || (f0 == e1 && f1 == e0)) {
            return false;
        }
        let (mut a, mut renamed) = (-1, -1);
        if self.inside(at!(self.edges, f0).wind_of) != in_left {
            if !in_left {
                let r = at!(self.edges, f0).region;
                self.append_right(r, v);
                self.fan_leftover(r, v);
            } else {
                a = at!(self.edges, left_edge).region;
                renamed = at!(self.edges, f1).region;
                self.append_right(a, v);
                self.prepend_left(renamed, v);
                self.join_regions(a, renamed);
            }
        }
        self.move_edges(lo, lo + 2, self.na);
        self.na -= 2;
        if renamed >= 0 {
            let mut i = lo;
            while i < self.na && at!(self.edges, *at!(self.act, i)).region == renamed {
                let e = *at!(self.act, i);
                at_mut!(self.edges, e).region = a;
                i += 1;
            }
        }
        self.check_crossing(lo - 1, px, py, false);
        true
    }

    /// Handle everything at a point: `count` input vertices in `here`, and the active edges at [lo, hi)
    /// that come down to it. `rep` is the vertex that stands for the point in the result
    fn handle_point(&mut self, px: f64, py: f64, rep: i32, count: usize, mut lo: i32, mut hi: i32) -> bool {
        // edges that leave the point: those of the vertices here that start at them...
        let mut k = 0usize;
        for i in 0..count {
            let v = self.here[i];
            let Vertex { e0, e1 } = self.verts[v as usize];
            for e in [e0, e1] {
                if self.edges[e as usize].up == v {
                    put(&mut self.leaving, k, e);
                    k += 1;
                    continue;
                }
                // One that ends here is among the ones found coming down, unless rounding has put it on
                // the wrong side of a neighbor: then everything up to it counts as coming down here too
                if (lo..hi).any(|j| self.act[j as usize] == e) {
                    continue;
                }
                let Some(j) = (0..self.na).find(|&j| self.act[j as usize] == e) else {
                    self.reason = "edge that ends at a point is not there";
                    return false;
                };
                if j < lo {
                    lo = j;
                } else {
                    hi = j + 1;
                }
                self.widened += 1;
            }
        }
        // ...and the rest of the ones that go through it
        for j in lo..hi {
            let e = self.act[j as usize];
            let w = self.edges[e as usize].lo;
            let pw = self.p(w);
            if pw[0] == px && pw[1] == py {
                continue; // ends here
            }
            // Only the remaining piece can be active again. Keep the edge slot
            // and the original line, and invalidate queued pairs involving the old piece
            let edge = &mut self.edges[e as usize];
            edge.up = rep;
            edge.generation += 1;
            put(&mut self.leaving, k, e);
            k += 1;
        }
        // in order of direction (insertion sort: there are few)
        for i in 1..k {
            let e = self.leaving[i];
            let mut j = i;
            while j > 0 && self.leaves_left(e, self.leaving[j - 1]) {
                self.leaving[j] = self.leaving[j - 1];
                j -= 1;
            }
            self.leaving[j] = e;
        }

        let m = (hi - lo) as usize;
        if m == 0 && k == 0 {
            return true;
        }

        // the gaps on either side of the edges coming down (the same one, if there are none)
        let wind_left = if lo > 0 { self.edges[self.act[lo as usize - 1] as usize].wind_of } else { 0 };
        let wind_right = if hi > 0 { self.edges[self.act[hi as usize - 1] as usize].wind_of } else { 0 };
        let (in_left, in_right) = (self.inside(wind_left), self.inside(wind_right));

        // the winding numbers between the edges that leave have to end up at that of the gap on the right
        let (mut wind, mut boundaries_leaving) = (wind_left, 0);
        let mut was = in_left;
        for i in 0..k {
            wind += self.edges[self.leaving[i] as usize].wind;
            put(&mut self.leaving_wind, i, wind);
            let now = self.inside(wind);
            if now != was {
                boundaries_leaving += 1;
            }
            was = now;
        }
        if wind != wind_right {
            self.reason = "winding numbers at a point do not add up";
            return false;
        }

        // Regions between boundaries that come down close. `a` is the region that ends at the point on
        // its right, `b` the one that ends at it on its left
        let (mut a, mut b, mut boundaries) = (-1, -1, 0);
        let mut was = in_left;
        for i in lo..hi {
            let now = self.inside(self.edges[self.act[i as usize] as usize].wind_of);
            if now == was {
                continue;
            }
            boundaries += 1;
            if was {
                let at_left = if boundaries == 1 { lo - 1 } else { i - 1 };
                let r = self.edges[self.act[at_left as usize] as usize].region;
                self.append_right(r, rep);
                if boundaries == 1 {
                    a = r;
                } else {
                    self.fan_leftover(r, rep);
                }
            }
            was = now;
        }
        let mut renamed = -1; // a region that the gaps further right have to go from
        if boundaries > 0 {
            if in_right {
                b = self.edges[self.act[hi as usize - 1] as usize].region;
                self.prepend_left(b, rep);
            }
            if boundaries_leaving == 0 && a >= 0 {
                // no boundary leaves the point: the two become one
                self.join_regions(a, b);
                renamed = b;
                b = a;
            }
        } else if in_left {
            a = self.edges[self.act[lo as usize - 1] as usize].region;
            b = a;
            if boundaries_leaving > 0 {
                // the point is inside a region, which the boundaries leaving it split in two
                renamed = a;
                b = self.split_region(a, rep);
            }
        }

        // the edges and the gaps to their right
        let k = k as i32;
        if k != m as i32 {
            self.move_edges(lo + k, hi, self.na);
        }
        self.na += k - m as i32;
        let mut region = if in_left { a } else { -1 };
        let (mut was, mut crossed) = (in_left, 0);
        for i in 0..k {
            let now = self.inside(self.leaving_wind[i as usize]);
            if now != was {
                crossed += 1;
                region = if !now {
                    -1
                } else if crossed == boundaries_leaving {
                    b
                } else {
                    self.new_region(rep)
                };
            }
            was = now;
            let e = self.leaving[i as usize];
            self.act[(lo + i) as usize] = e;
            let edge = &mut self.edges[e as usize];
            edge.pos = lo + i;
            edge.wind_of = self.leaving_wind[i as usize];
            edge.region = region;
        }
        if k == 0 && lo > 0 {
            let e = self.act[lo as usize - 1];
            self.edges[e as usize].region = region;
        }
        if renamed >= 0 {
            let mut i = lo + k;
            while i < self.na && self.edges[self.act[i as usize] as usize].region == renamed {
                let e = self.act[i as usize];
                self.edges[e as usize].region = b;
                i += 1;
            }
        }

        // new neighbors may cross further down
        self.check_crossing(lo - 1, px, py, false);
        for i in lo..lo + k - 1 {
            self.check_crossing(i, px, py, true);
        }
        if k > 0 {
            self.check_crossing(lo + k - 1, px, py, false);
        }
        true
    }

    /// Triangulate into `triangles`, with the coordinates of any vertices added at crossings in `added`
    /// (their indices follow the input's). Returns false if the sweep can't make sense of the input
    #[cfg_attr(target_arch = "wasm32", inline(never))]
    pub(crate) fn run(&mut self, data: &[f64], holes: &[u32], dim: usize, nonzero: bool, triangles: &mut Vec<u32>, added: &mut Vec<f64>, ranks: &[u32]) -> bool {
        std::mem::swap(&mut self.out, triangles);
        std::mem::swap(&mut self.added, added);
        let done = self.sweep(data, holes, dim, nonzero, ranks);
        std::mem::swap(&mut self.out, triangles);
        std::mem::swap(&mut self.added, added);
        if !done {
            triangles.clear();
            added.clear();
        }
        done
    }

    #[inline(always)]
    fn orient(&mut self, i: i32, j: i32, reversed: bool) {
        let mask = -(reversed as i32);
        let up = (j & mask) | (i & !mask);
        let lo = (i & mask) | (j & !mask);
        self.edges[i as usize] = Edge { up, lo, top: up, wind: 1 + 2 * mask, ..Edge::default() };
    }

    fn sweep(&mut self, data: &[f64], holes: &[u32], dim: usize, nonzero: bool, ranks: &[u32]) -> bool {
        let n = data.len() / dim;
        self.reason = "";
        self.leftover = 0;
        self.widened = 0;
        self.nonzero = nonzero;
        self.out.clear();
        self.added.clear();
        if n < 3 || n * dim != data.len() {
            self.reason = "fewer than 3 vertices";
            return false;
        }
        if n > i32::MAX as usize {
            self.reason = "too many input vertices";
            return false;
        }
        if n > self.cap {
            self.alloc(n.next_power_of_two());
        }
        self.pts.resize(n, [0.; 2]);

        // contours, without points that repeat the one before; every vertex left gets its two edges
        let mut m = 0usize;
        for h in 0..=holes.len() {
            let from = if h == 0 { 0 } else { holes[h - 1] as usize };
            let to = if h == holes.len() { n } else { holes[h] as usize };
            if from > to || to > n {
                self.reason = "contour bounds out of order";
                return false;
            }
            let (mut first, mut last, mut count) = (usize::MAX, usize::MAX, 0usize);
            let (mut last_x, mut last_y) = (0.0, 0.0);
            for i in from..to {
                let (x, y) = (data[i * dim], data[i * dim + 1]);
                if !x.is_finite() || !y.is_finite() {
                    self.reason = "coordinate that is not a finite number";
                    return false;
                }
                self.pts[i] = [x, y];
                if last == usize::MAX {
                    first = i;
                } else if x == last_x && y == last_y {
                    continue;
                } else {
                    self.verts[last].e1 = i as i32; // for now: the next vertex
                }
                last = i;
                last_x = x;
                last_y = y;
                count += 1;
            }
            while count > 1 && self.pts[first] == self.pts[last] {
                // drop a closing point: find the vertex before it
                let mut p = first;
                while self.verts[p].e1 as usize != last {
                    p = self.verts[p].e1 as usize;
                }
                last = p;
                count -= 1;
            }
            if count < 3 {
                continue; // no area
            }
            self.verts[last].e1 = first as i32;
            // edge i runs from vertex i to the next one
            let (mut i, mut prev) = (first, last);
            for _ in 0..count {
                let j = self.verts[i].e1 as usize;
                self.edges[i].lo = j as i32; // for now: its other end
                self.order[m] = i as i32;
                m += 1;
                self.verts[i].e0 = prev as i32; // edge from the vertex before
                self.verts[i].e1 = i as i32; // edge to the vertex after
                prev = i;
                i = j;
            }
        }
        if m == 0 {
            return true;
        }
        // The low bit marks a coincident successor. Removing vertices
        // leaves gaps but preserves relative order, including ties
        if ranks.len() == n {
            if m < n {
                self.order2[..n].fill(-1);
            }
            for k in 0..m {
                let i = if m == n { k as i32 } else { self.order[k] };
                let j = self.edges[i as usize].lo;
                let rank = ranks[i as usize];
                let pos = (rank >> 1) as usize;
                if m == n {
                    self.order[pos] = i;
                } else {
                    self.order2[pos] = i;
                }
                self.orient(i, j, ranks[j as usize] < rank);
            }
            if m < n {
                let mut k = 0;
                for &v in &self.order2[..n] {
                    if v >= 0 {
                        self.order[k] = v;
                        k += 1;
                    }
                }
                debug_assert_eq!(k, m);
            }
        } else {
            self.sort_vertices(m);
            for k in 0..m {
                self.order2[self.order[k] as usize] = k as i32;
            }
            for k in 0..m {
                let i = self.order[k];
                let j = self.edges[i as usize].lo;
                self.orient(i, j, self.order2[j as usize] < k as i32);
            }
        }

        self.na = 0;
        self.regions.clear();
        self.chains_used = 0;
        self.heap.clear();
        self.out.reserve(3 * (m + 2 * holes.len()));

        let m = m as i32;
        let mut k = 0i32;
        let (mut last_x, mut last_y, mut last_rep) = (f64::NAN, f64::NAN, -1i32);
        while k < m || !self.heap.is_empty() {
            // Most points by far are one vertex where an edge ends and the next one of its contour goes on,
            // with no crossing or touch noted there: that is done right here
            if k < m {
                let v = *at!(self.order, k);
                let [vx, vy] = self.p(v);
                let before_crossings = match self.heap.first() {
                    Some(top) => above(vx, vy, top.x, top.y),
                    None => true,
                };
                if before_crossings && (k + 1 == m || self.p(*at!(self.order, k + 1)) != [vx, vy]) {
                    let Vertex { e0, e1 } = *at!(self.verts, v);
                    let starts0 = at!(self.edges, e0).up == v;
                    if starts0 != (at!(self.edges, e1).up == v) {
                        let (up, down) = if starts0 { (e1, e0) } else { (e0, e1) };
                        let Edge { pos, wind_of: wind, region, .. } = *at!(self.edges, up);
                        if pos < self.na && *at!(self.act, pos) == up {
                            let edge = at_mut!(self.edges, down);
                            edge.wind_of = wind;
                            edge.region = region;
                            edge.pos = pos;
                            *at_mut!(self.act, pos) = down;
                            let in_right = self.inside(wind);
                            let left_edge = if pos > 0 { *at!(self.act, pos - 1) } else { -1 };
                            let wind_left = if pos > 0 { at!(self.edges, left_edge).wind_of } else { 0 };
                            if in_right != self.inside(wind_left) {
                                if in_right {
                                    self.prepend_left(region, v);
                                } else {
                                    let r = at!(self.edges, left_edge).region;
                                    self.append_right(r, v);
                                }
                            }
                            self.check_crossing(pos - 1, vx, vy, false);
                            self.check_crossing(pos, vx, vy, false);
                            last_x = vx;
                            last_y = vy;
                            last_rep = v;
                            k += 1;
                            continue;
                        }
                    } else {
                        // both of its edges start, where the vertex is among the active edges and on none
                        // of them; or both end, next to each other
                        let mut from = -1;
                        if starts0 {
                            from = self.find_pos(vx, vy);
                            if from < self.na && self.side(*at!(self.act, from), vx, vy) == 0.0 {
                                from = -1;
                            }
                        } else {
                            let pos = at!(self.edges, e0).pos;
                            if pos < self.na && *at!(self.act, pos) == e0 {
                                from = if pos > 0 && *at!(self.act, pos - 1) == e1 { pos - 1 } else { pos };
                                if from + 2 > self.na {
                                    from = -1;
                                }
                            }
                        }
                        if from >= 0 && self.handle_vertex(vx, vy, v, from, if starts0 { from } else { from + 2 }) {
                            last_x = vx;
                            last_y = vy;
                            last_rep = v;
                            k += 1;
                            continue;
                        }
                    }
                }
            }

            // the next point: of a vertex or a crossing, whichever comes first
            let (px, py) = match self.heap.first() {
                Some(top) if k >= m || { let p = self.p(self.order[k as usize]); above(top.x, top.y, p[0], p[1]) } => (top.x, top.y),
                _ => { let p = self.p(self.order[k as usize]); (p[0], p[1]) }
            };

            // everything at it: vertices, edges that pass through it, and pairs of edges that cross at it
            let mut count = 0usize;
            while k < m && self.p(self.order[k as usize]) == [px, py] {
                put(&mut self.here, count, self.order[k as usize]);
                count += 1;
                k += 1;
            }
            let crossing_here = |heap: &Vec<Event>| matches!(heap.first(), Some(top) if top.x == px && top.y == py);
            // The edges at the point are found from one that ends at a vertex here, whose place among the
            // active ones is kept; with none, by where the point is among the edges
            let (mut lo, mut any) = (-1, count > 0);
            let mut hi = 0;
            if any {
                let v = self.here[0];
                let Vertex { e0, e1 } = self.verts[v as usize];
                let mut e = e0;
                if self.edges[e as usize].up == v {
                    e = e1;
                }
                if self.edges[e as usize].up != v {
                    let hint = self.edges[e as usize].pos;
                    if hint < self.na && self.act[hint as usize] == e {
                        lo = hint;
                    }
                }
                // A single vertex with no crossing or touch noted at its point has only its own edges
                // there: an edge through it would have been a neighbor of one that ends at it, and noted
                // when it became one. Only where both edges start does the point have to be looked up
                if count == 1 && !crossing_here(&self.heap) {
                    let (mut from, mut to) = (lo, lo + 1);
                    if lo >= 0 {
                        let other = if e0 == e { e1 } else { e0 };
                        if self.edges[other as usize].up != v {
                            // both end here
                            if lo > 0 && self.act[lo as usize - 1] == other {
                                from = lo - 1;
                            } else {
                                to = lo + 2;
                            }
                        }
                    } else if self.edges[e as usize].up == v {
                        from = self.find_pos(px, py);
                        to = from;
                        if from < self.na && self.side(self.act[from as usize], px, py) == 0.0 {
                            from = -1;
                        }
                    }
                    if from >= 0 && to <= self.na && self.handle_vertex(px, py, v, from, to) {
                        last_x = px;
                        last_y = py;
                        last_rep = v;
                        continue;
                    }
                }
                if lo < 0 {
                    lo = self.find_pos(px, py);
                    hi = lo;
                } else {
                    hi = lo + 1;
                    while lo > 0 && self.side(self.act[lo as usize - 1], px, py) == 0.0 {
                        lo -= 1;
                    }
                }
                hi = self.incident_end(hi, px, py);
            }
            let mut crossing = false;
            while crossing_here(&self.heap) {
                let Event { e, f, generations, .. } = self.heap[0];
                self.pop_crossing();
                crossing = true;
                let left = &self.edges[e as usize];
                let i = left.pos;
                if generations != [left.generation, self.edges[f as usize].generation]
                    || i + 1 >= self.na || self.act[i as usize] != e || self.act[i as usize + 1] != f
                {
                    continue;
                }
                if !any {
                    // Use the first live pair as the starting interval. Search
                    // when either outside edge might also pass through the point
                    lo = i;
                    hi = i + 2;
                    if (lo > 0 && !self.clear_side(self.act[lo as usize - 1], px, py, -1.0))
                        || (hi < self.na && !self.clear_side(self.act[hi as usize], px, py, 1.0))
                    {
                        let first = self.find_pos(px, py);
                        let end = self.incident_end(first, px, py);
                        if first < end {
                            lo = lo.min(first);
                            hi = hi.max(end);
                        }
                    }
                } else {
                    lo = lo.min(i);
                    hi = hi.max(i + 2);
                }
                any = true;
                // others through the point where the two meet (which two on one line don't say anything about)
                if self.leaves_left(e, f) || self.leaves_left(f, e) {
                    while lo > 0 && self.concurrent(e, f, self.act[lo as usize - 1]) {
                        lo -= 1;
                    }
                    while hi < self.na && self.concurrent(e, f, self.act[hi as usize]) {
                        hi += 1;
                    }
                }
            }
            if !any {
                continue;
            }
            // an edge on the same line as a neighbor that is at the point is at it too, whatever rounding says
            if hi > lo {
                while lo > 0 && self.same_line(self.act[lo as usize - 1], self.act[lo as usize]) {
                    lo -= 1;
                }
                while hi < self.na && self.same_line(self.act[hi as usize - 1], self.act[hi as usize]) {
                    hi += 1;
                }
            }

            let mut rep = if count > 0 {
                self.here[0]
            } else if px == last_x && py == last_y {
                last_rep
            } else {
                -1
            };
            if rep < 0 {
                // n edges cross in at most n (n - 1) / 2 places: more than that, and rounding has the sweep
                // going in circles
                if self.added.len() as u64 > n as u64 * (n as u64 - 1) {
                    self.reason = "more crossings than the edges can have";
                    return false;
                }
                if self.pts.len() >= i32::MAX as usize {
                    self.reason = "too many crossing vertices";
                    return false;
                }
                rep = self.pts.len() as i32;
                self.pts.push([px, py]);
                self.added.push(px);
                self.added.push(py);
            }
            last_x = px;
            last_y = py;
            last_rep = rep;
            if count == 1 && !crossing && self.handle_vertex(px, py, rep, lo, hi) {
                continue;
            }
            if !self.handle_point(px, py, rep, count, lo, hi) {
                return false;
            }
        }
        if self.na != 0 {
            self.reason = "edges left at the end";
            return false;
        }
        true
    }
}
