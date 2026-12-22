//! Sweep input vertices and crossings in (y, x) order. Each event replaces
//! a contiguous run of active edges with departures ordered by direction.
//! Each edge records the winding of the gap to its right. Adjacent filled
//! gaps form a region, even when their winding numbers differ.
//!
//! Only a change in fill extends a boundary chain. Cutting convex corners
//! from that chain emits triangles. Both the floating-point sweep and exact
//! replay apply the same region transitions in `replace_range`.

mod integer;
mod precise;

#[derive(Clone, Copy, Default)]
struct Edge {
    up: i32,     // start of the remaining piece, advanced at each split
    prev: i32,   // preceding edge in the input contour
    lo: i32,     // original lower endpoint
    top: i32,    // original upper endpoint, used with lo for all line tests
    pos: i32,    // cached slot in the active list
    wind_of: i32, // winding number of the gap to its right
    region: i32, // region of that gap, or -1 if it's outside
    wind: i32,   // 1 if it goes down following its contour, -1 if up
}

use crate::chain::{Node, Region};
use crate::planar::Planar;

#[derive(Clone, Copy)]
struct Event {
    x: f64,
    y: f64,
    e: i32,
    f: i32,
    starts: [i32; 2], // each split gives the remaining piece a fresh starting vertex
}

/// (ax, ay) comes before (bx, by) in sweep order
#[inline(always)]
fn above(ax: f64, ay: f64, bx: f64, by: f64) -> bool {
    ay < by || (ay == by && ax < bx)
}

#[derive(Default)]
pub(crate) struct Crossing {
    pub(crate) pts: Vec<[f64; 2]>, // input vertices followed by crossings, in output order
    edges: Vec<Edge>,
    order: Vec<i32>, // input vertices in sweep order
    act: Vec<i32>, // active edges, left to right
    regions: Vec<Region>,
    nodes: Vec<Node<i32>>,
    na: i32,
    stale_from: i32, // first slot whose position may have changed
    nonzero: bool,
    out: Vec<u32>,
    added: Vec<f64>,
    leaving: Vec<i32>,      // edges that leave the current point
    heap: Vec<Event>,    // crossings found and not reached yet, as a binary heap by (y, x)
    pub(crate) reason: &'static str,
    retry: bool,
    exact: Vec<std::sync::OnceLock<precise::Triple>>,
    scale: i32,
}

impl Crossing {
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
            let mid = lo + ((hi - lo) >> 1);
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

    #[inline]
    fn node(&mut self) -> u32 {
        let slot = u32::try_from(self.nodes.len()).expect("too many chain nodes");
        self.nodes.push(Node::default());
        slot
    }

    fn new_region(&mut self, v: i32) -> i32 {
        let slot = self.node();
        self.nodes[slot as usize].vertex = v;
        self.regions.push(Region::single(slot));
        self.regions.len() as i32 - 1
    }

    /// the corner at b bends away from the region below the chain a, b, c
    #[inline(always)]
    fn bends(&self, a: i32, b: i32, c: i32) -> f64 {
        if !self.exact.is_empty() {
            return self.precise_turn(a, b, c) as f64;
        }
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
    fn extend(&mut self, r: i32, right: bool, v: i32) {
        let Region { lo, hi, .. } = self.regions[r as usize];
        let (end, far) = if right { (hi, lo) } else { (lo, hi) };
        let mut at = end;
        while at != far {
            let node = self.nodes[at as usize];
            let next = if right { node.prev } else { node.next };
            let other = self.nodes[next as usize].vertex;
            let (a, c) = if right { (other, v) } else { (v, other) };
            if !(self.bends(a, node.vertex, c) > 0.) {
                break;
            }
            self.out.extend_from_slice(&[a as u32, node.vertex as u32, c as u32]);
            at = next;
        }
        // A cut detaches the old endpoint, leaving its slot free for v.
        let slot = if at == end { self.node() } else { end };
        self.regions[r as usize].link(&mut self.nodes, at, right, slot, v);
    }

    fn push_crossing(&mut self, x: f64, y: f64, e: i32, f: i32) {
        let starts = [self.edges[e as usize].up, self.edges[f as usize].up];
        let item = Event { x, y, e, f, starts };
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
        let e_first = above(pa[0], pa[1], pb[0], pb[1]);
        let s = if e_first { -self.side(f, pa[0], pa[1]) } else { self.side(e, pb[0], pb[1]) };
        if !s.is_finite() {
            self.retry = true;
        } else if s >= 0.0 {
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

        if leaving {
            return;
        }
        // Interpolate along e using the signed areas relative to f.
        let pa = self.p(at!(self.edges, e).top);
        let pb = self.p(a);
        let start = self.side(f, pa[0], pa[1]);
        let t = start / (start - self.side(f, pb[0], pb[1]));
        let x = pa[0] + t * (pb[0] - pa[0]);
        let y = pa[1] + t * (pb[1] - pa[1]);
        // Clamping a proper crossing to an endpoint can move it off the other line.
        if !above(px, py, x, y) || !above(x, y, first[0], first[1]) {
            self.retry = true;
            return;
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
        let slot = self.node();
        let child = self.regions[a as usize].split_at(&mut self.nodes, slot);
        let b = self.regions.len() as i32;
        self.regions.push(child);
        self.extend(a, true, v);
        self.extend(b, false, v);
        b
    }

    fn join_regions(&mut self, a: i32, b: i32) {
        let other = self.regions[b as usize];
        self.regions[a as usize].join(&mut self.nodes, other);
    }

    // An incomplete close can leave inverted triangles. Recompute the
    // event order and cuts from the original segments before committing.
    fn check_closed(&mut self, r: i32) {
        let Region { lo, hi, .. } = self.regions[r as usize];
        self.retry |= self.nodes[lo as usize].next != hi;
    }

    // Regular vertices replace one edge inline. A local extremum starts
    // or ends two edges. Leave ambiguous ranges to handle_point.
    fn extremum(&mut self, px: f64, py: f64, v: i32, starts: bool) -> bool {
        let p = at!(self.edges, v).prev;
        let lo;
        if starts {
            lo = self.find_pos(px, py);
            if lo < self.na && self.side(*at!(self.act, lo), px, py) == 0.0 {
                return false;
            }
            let (a, b) = if self.leaves_left(v, p) { (v, p) } else { (p, v) };
            if !self.replace_range(v, lo, lo, &[a, b]) {
                return false;
            }
        } else {
            lo = at!(self.edges, p).pos.min(at!(self.edges, v).pos);
            if lo + 1 >= self.na {
                return false;
            }
            let (a, b) = (*at!(self.act, lo), *at!(self.act, lo + 1));
            if !((a == p && b == v) || (a == v && b == p)) || !self.replace_range(v, lo, lo + 2, &[]) {
                return false;
            }
        }
        self.check_crossing(lo - 1, px, py, false);
        if starts {
            self.check_crossing(lo, px, py, true);
            self.check_crossing(lo + 1, px, py, false);
        }
        true
    }

    /// Input vertices at this event already form one contiguous run in sweep order.
    fn handle_point(&mut self, px: f64, py: f64, rep: i32, inputs: std::ops::Range<usize>, lo: i32, hi: i32) -> bool {
        self.leaving.clear();
        let check_incidence = !inputs.is_empty() || hi - lo > 2;
        for &v in &self.order[inputs] {
            let (e0, e1) = (self.edges[v as usize].prev, v);
            for e in [e0, e1] {
                if self.edges[e as usize].up == v {
                    self.leaving.push(e);
                    continue;
                }
                let pos = self.edges[e as usize].pos;
                if pos < lo || pos >= hi || self.act[pos as usize] != e {
                    return false;
                }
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
            // A rounded concurrence test can admit a distant neighbor.
            // This bound only requests replay. It never establishes incidence.
            if check_incidence {
                let [x, y] = self.p(self.edges[e as usize].top);
                let (dx, dy) = (pw[0] - x, pw[1] - y);
                let bound = 16. * f64::EPSILON * ((px.abs() + x.abs()) * dy.abs() + (py.abs() + y.abs()) * dx.abs());
                if !((dx * (py - y) - dy * (px - x)).abs() <= bound) {
                    return false;
                }
            }
            // Each input vertex is consumed once and each crossing gets a
            // new index. Changing up invalidates all queued pairs for this piece.
            let edge = &mut self.edges[e as usize];
            edge.up = rep;
            self.leaving.push(e);
        }
        // in order of direction (insertion sort: there are few)
        let k = self.leaving.len();
        for i in 1..k {
            let e = self.leaving[i];
            let mut j = i;
            while j > 0 && self.leaves_left(e, self.leaving[j - 1]) {
                self.leaving[j] = self.leaving[j - 1];
                j -= 1;
            }
            self.leaving[j] = e;
        }

        let leaving = std::mem::take(&mut self.leaving);
        let done = self.replace_range(rep, lo, hi, &leaving);
        self.leaving = leaving;
        if !done {
            return false;
        }
        let k = k as i32;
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

    // Both schedulers supply an incoming range and ordered departures.
    // Inline so extrema specialize to zero or two departures.
    #[inline(always)]
    fn replace_range(&mut self, rep: i32, lo: i32, hi: i32, leaving: &[i32]) -> bool {
        // Read both exterior gaps before overwriting any departing edge.
        let gap = |i: i32| if i == 0 { (0, -1) } else {
            let e = self.edges[self.act[i as usize - 1] as usize];
            (e.wind_of, e.region)
        };
        let (mut wind, left) = gap(lo);
        let (wind_right, old_right) = gap(hi);

        // Each filled run has a single owner. A change of owner is a boundary.
        let mut right = left;
        let mut arrived = false;
        for i in lo..hi {
            let next = self.edges[self.act[i as usize] as usize].region;
            if next == right {
                continue;
            }
            if right >= 0 {
                self.extend(right, true, rep);
                if arrived {
                    self.check_closed(right);
                }
            }
            right = next;
            arrived = true;
        }
        if arrived && right >= 0 {
            self.extend(right, false, rep);
        }

        // Everything after the last empty gap belongs to the right exterior.
        let mut suffix = 0;
        for (i, &e) in leaving.iter().enumerate() {
            let edge = &mut self.edges[e as usize];
            wind += edge.wind;
            edge.wind_of = wind;
            if !self.inside(wind) {
                suffix = i + 1;
            }
        }
        if wind != wind_right {
            self.reason = "winding numbers at a point do not add up";
            return false;
        }
        // A filled left gap splits or joins only when the two exterior
        // gaps are connected on exactly one side of the event.
        if left >= 0 && arrived != (suffix > 0) {
            if arrived {
                self.join_regions(left, right);
                right = left;
            } else {
                right = self.split_region(left, rep);
            }
        }

        let end = lo + leaving.len() as i32;
        if end != hi {
            if hi < self.na {
                self.act.copy_within(hi as usize..self.na as usize, end as usize);
                self.stale_from = self.stale_from.min(end);
            }
            self.na += end - hi;
        }
        let mut region = left;
        for (i, &e) in leaving.iter().enumerate() {
            if i >= suffix {
                region = right;
            } else if !self.inside(self.edges[e as usize].wind_of) {
                region = -1;
            } else if region < 0 {
                region = self.new_region(rep);
            }
            let pos = lo + i as i32;
            self.act[pos as usize] = e;
            let edge = &mut self.edges[e as usize];
            edge.pos = pos;
            edge.region = region;
        }
        if old_right != right {
            for &e in &self.act[end as usize..self.na as usize] {
                let edge = &mut self.edges[e as usize];
                if edge.region != old_right {
                    break;
                }
                edge.region = right;
            }
        }
        true
    }

    /// Triangulate into `triangles`, with the coordinates of any vertices added at crossings in `added`
    /// (their indices follow the input's). Returns false if the sweep can't make sense of the input
    #[cfg_attr(target_arch = "wasm32", inline(never))]
    pub(crate) fn run(&mut self, data: &[f64], holes: &[u32], dim: usize, nonzero: bool, triangles: &mut Vec<u32>, added: &mut Vec<f64>, prepared: Option<&Planar>) -> bool {
        std::mem::swap(&mut self.out, triangles);
        std::mem::swap(&mut self.added, added);
        let done = self.sweep(data, holes, dim, nonzero, prepared);
        std::mem::swap(&mut self.out, triangles);
        std::mem::swap(&mut self.added, added);
        if !done {
            triangles.clear();
            added.clear();
        }
        done
    }

    #[inline(always)]
    fn orient(&mut self, prev: i32, i: i32, j: i32, reversed: bool) {
        let mask = -(reversed as i32);
        let up = (j & mask) | (i & !mask);
        let lo = (i & mask) | (j & !mask);
        self.edges[i as usize] = Edge { prev, up, lo, top: up, wind: 1 + 2 * mask, ..Edge::default() };
    }

    fn sweep(&mut self, data: &[f64], holes: &[u32], dim: usize, nonzero: bool, prepared: Option<&Planar>) -> bool {
        let n = data.len() / dim;
        self.reason = "";
        self.retry = false;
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
        if n > self.edges.len() {
            self.edges.resize(n, Edge::default());
            self.act.resize(n + 4, 0);
        }
        self.order.clear();
        self.order.resize(n, -1);
        // Keep a contiguous copy so intersections can follow the input points.
        if let Some(planar) = prepared {
            self.pts.clear();
            self.pts.extend_from_slice(&planar.pts[..n]);
        } else {
            self.pts.resize(n, [0.; 2]);
            for (point, input) in self.pts.iter_mut().zip(data.chunks_exact(dim)) {
                if !input[0].is_finite() || !input[1].is_finite() {
                    self.reason = "coordinate that is not a finite number";
                    return false;
                }
                *point = [input[0], input[1]];
            }
        }

        // The active list is still empty. Use it to compact one contour at
        // a time, retaining the original indices for both sweeps.
        let mut m = 0;
        let mut from = 0;
        for to in holes.iter().map(|&h| h as usize).chain(std::iter::once(n)) {
            if from > to || to > n {
                self.reason = "contour bounds out of order";
                return false;
            }
            let mut len = 0;
            for i in from..to {
                if i == from || self.pts[i] != self.pts[i - 1] {
                    self.act[len] = i as i32;
                    len += 1;
                }
            }
            if len > 1 && self.pts[self.act[len - 1] as usize] == self.pts[from] {
                len -= 1;
            }
            from = to;
            if len < 3 {
                continue;
            }
            let (mut prev, mut i) = (self.act[len - 2], self.act[len - 1]);
            for k in 0..len {
                let j = self.act[k];
                let reversed = if let Some(planar) = prepared {
                    let ranks = &planar.rank;
                    let rank = ranks[i as usize];
                    self.order[(rank >> 1) as usize] = i;
                    ranks[j as usize] < rank
                } else {
                    self.order[m + k] = i;
                    let ([x, y], [u, v]) = (self.p(i), self.p(j));
                    above(u, v, x, y)
                };
                self.orient(prev, i, j, reversed);
                (prev, i) = (i, j);
            }
            m += len;
        }
        if m == 0 {
            return true;
        }
        if prepared.is_none() {
            let pts = &self.pts;
            self.order[..m].sort_unstable_by(|&a, &b| {
                let [x, y] = pts[a as usize];
                let [u, v] = pts[b as usize];
                y.partial_cmp(&v).unwrap().then_with(|| x.partial_cmp(&u).unwrap()).then(a.cmp(&b))
            });
        } else if m < n {
            self.order.retain(|&v| v >= 0);
            debug_assert_eq!(self.order.len(), m);
        }

        self.na = 0;
        self.stale_from = i32::MAX;
        self.regions.clear();
        self.nodes.clear();
        self.nodes.reserve(m);
        self.heap.clear();
        self.out.reserve(3 * (m + 2 * holes.len()));

        let m = m as i32;
        let mut k = 0i32;
        let mut last = [f64::NAN; 2];
        while !self.retry && (k < m || !self.heap.is_empty()) {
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
                    let (e0, e1) = (at!(self.edges, v).prev, v);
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
                            let left = if pos > 0 { at!(self.edges, *at!(self.act, pos - 1)).region } else { -1 };
                            // At a boundary exactly one side is filled. The other has region -1.
                            if left != region {
                                self.extend(left.max(region), left >= 0, v);
                            }
                            self.check_crossing(pos - 1, vx, vy, false);
                            self.check_crossing(pos, vx, vy, false);
                            last = [vx, vy];
                            k += 1;
                            continue;
                        }
                    } else if self.extremum(vx, vy, v, starts0) {
                        last = [vx, vy];
                        k += 1;
                        continue;
                    }
                }
            }

            // Fast vertices validate their own slots. Restore the shifted
            // suffix before using positions to identify a whole crossing.
            if self.stale_from < self.na {
                for i in self.stale_from..self.na {
                    let e = *at!(self.act, i);
                    at_mut!(self.edges, e).pos = i;
                }
                self.stale_from = i32::MAX;
                continue;
            }
            // the next point: of a vertex or a crossing, whichever comes first
            let (px, py) = match self.heap.first() {
                Some(top) if k >= m || { let p = self.p(self.order[k as usize]); above(top.x, top.y, p[0], p[1]) } => (top.x, top.y),
                _ => { let p = self.p(self.order[k as usize]); (p[0], p[1]) }
            };

            // everything at it: vertices, edges that pass through it, and pairs of edges that cross at it
            let start = k;
            while k < m && self.p(self.order[k as usize]) == [px, py] {
                k += 1;
            }
            let crossing_here = |heap: &Vec<Event>| matches!(heap.first(), Some(top) if top.x == px && top.y == py);
            // The edges at the point are found from one that ends at a vertex here, whose place among the
            // active ones is kept; with none, by where the point is among the edges
            let (mut lo, mut any) = (-1, k > start);
            let mut hi = 0;
            if any {
                let v = self.order[start as usize];
                let p = self.edges[v as usize].prev;
                let e = if self.edges[p as usize].up == v { v } else { p };
                let edge = &self.edges[e as usize];
                if edge.up != v && edge.pos < self.na && self.act[edge.pos as usize] == e {
                    lo = edge.pos;
                    hi = lo + 1;
                    while lo > 0 && self.side(self.act[lo as usize - 1], px, py) == 0.0 {
                        lo -= 1;
                    }
                } else {
                    lo = self.find_pos(px, py);
                    hi = lo;
                }
                hi = self.incident_end(hi, px, py);
            }
            while crossing_here(&self.heap) {
                let Event { e, f, starts, .. } = self.heap[0];
                self.pop_crossing();
                let left = &self.edges[e as usize];
                let i = left.pos;
                if starts != [left.up, self.edges[f as usize].up]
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

            let rep = if k > start {
                self.order[start as usize]
            } else {
                if [px, py] == last {
                    self.retry = true;
                    break;
                }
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
                let rep = self.pts.len() as i32;
                self.pts.push([px, py]);
                self.added.extend([px, py]);
                rep
            };
            last = [px, py];
            if !self.handle_point(px, py, rep, start as usize..k as usize, lo, hi) {
                self.retry = true;
            }
        }
        if self.retry {
            return self.replay(n, m as usize);
        }
        if self.na != 0 {
            self.reason = "edges left at the end";
            return false;
        }
        true
    }
}
