//! Replay ambiguous events using the original input lines. A point is
//! (x/w, y/w) on a common integer grid with w positive. Cross products
//! construct both the line between points and the point between lines.

use super::{above, integer::Int, Crossing};
use crate::cdt::predicates;
use std::{
    cell::OnceCell,
    cmp::{Ordering, Reverse},
    collections::BinaryHeap,
    sync::OnceLock,
};

#[derive(Clone, Default)]
pub(super) struct Triple(Int, Int, Int);

fn det(x: &Int, y: &Int, a: &Int, b: &Int) -> Int {
    &(x * b) - &(y * a)
}

impl Triple {
    fn cross(&self, q: &Self) -> Self {
        Self(
            det(&self.1, &self.2, &q.1, &q.2),
            det(&self.2, &self.0, &q.2, &q.0),
            det(&self.0, &self.1, &q.0, &q.1),
        )
    }

    fn side(&self, p: &Self) -> Ordering {
        let x = &self.0 * &p.0;
        let y = &self.1 * &p.1;
        let w = &self.2 * &p.2;
        x.plus(y).plus(w).sign()
    }

    fn turn(&self, b: &Self, c: &Self) -> i8 {
        self.cross(b).side(c) as i8
    }
}

// Only points participate in ordering. Equal keys describe one event,
// even if different pairs of edges discovered it.
impl Ord for Triple {
    fn cmp(&self, q: &Self) -> Ordering {
        det(&self.1, &self.2, &q.1, &q.2)
            .sign()
            .then_with(|| det(&self.0, &self.2, &q.0, &q.2).sign())
    }
}

impl PartialOrd for Triple {
    fn partial_cmp(&self, q: &Self) -> Option<Ordering> {
        Some(self.cmp(q))
    }
}
impl PartialEq for Triple {
    fn eq(&self, q: &Self) -> bool {
        self.cmp(q).is_eq()
    }
}
impl Eq for Triple {}

impl Crossing {
    fn point(&self, i: i32) -> &Triple {
        self.exact[i as usize].get_or_init(|| {
            let [x, y] = self.pts[i as usize];
            Triple(
                Int::coordinate(x, self.scale),
                Int::coordinate(y, self.scale),
                Int::one(),
            )
        })
    }

    pub(super) fn precise_turn(&self, a: i32, b: i32, c: i32) -> i8 {
        let n = self.pts.len() - self.added.len() / 2;
        if (a.max(b).max(c) as usize) < n {
            if a == c || b == c {
                return 0;
            }
            return predicates::turn(self.p(a), self.p(b), self.p(c));
        }
        self.point(a).turn(self.point(b), self.point(c))
    }

    fn line<'a>(&self, lines: &'a [OnceCell<Triple>], e: usize) -> &'a Triple {
        lines[e].get_or_init(|| {
            let edge = self.edges[e];
            self.point(edge.top).cross(self.point(edge.lo))
        })
    }

    fn incidence(&self, e: i32, v: i32) -> i8 {
        let edge = self.edges[e as usize];
        self.precise_turn(edge.top, edge.lo, v)
    }

    // Test collisions with surviving input vertices in the original order.
    fn occupied(&self, m: usize, xy: [f64; 2]) -> bool {
        self.order[..m]
            .binary_search_by(|&i| {
                let [x, y] = self.pts[i as usize];
                y.partial_cmp(&xy[1])
                    .unwrap()
                    .then_with(|| x.partial_cmp(&xy[0]).unwrap())
            })
            .is_ok()
    }

    #[cold]
    pub(super) fn replay(&mut self, n: usize, m: usize) -> bool {
        self.out.clear();
        self.added.clear();
        self.pts.truncate(n);
        self.na = 0;
        self.regions.clear();
        self.nodes.clear();
        self.retry = false;
        let done = self.precise_events(m);
        self.exact = Vec::new();
        self.reason = if done { "" } else { "crossing mesh is not representable" };
        done
    }

    fn precise_events(&mut self, m: usize) -> bool {
        let scale = self
            .pts
            .iter()
            .flatten()
            .copied()
            .filter(|&x| x != 0.)
            .map(Int::power)
            .min()
            .unwrap_or(0);
        let key = |p: [f64; 2]| p.map(|x| if x == 0. { 0 } else { x.to_bits() });
        self.scale = scale;
        self.exact.resize_with(self.pts.len(), OnceLock::new);
        let mut stored = Vec::new();
        let lines: Vec<OnceCell<Triple>> = (0..self.pts.len()).map(|_| OnceCell::new()).collect();
        let mut queue = BinaryHeap::<Reverse<Triple>>::new();
        let mut cursor = 0;
        while cursor < m || !queue.is_empty() {
            let input = cursor < m && queue.peek().is_none_or(|q| self.point(self.order[cursor]) <= &q.0);
            let rep;
            self.leaving.clear();
            if input {
                rep = self.order[cursor];
                while cursor < m && self.pts[self.order[cursor] as usize] == self.pts[rep as usize] {
                    let v = self.order[cursor];
                    cursor += 1;
                    for e in [self.edges[v as usize].prev, v] {
                        if self.edges[e as usize].top == v {
                            self.leaving.push(e);
                        }
                    }
                }
            } else {
                let Reverse(p) = queue.pop().unwrap();
                let xy = [p.0.rounded(&p.2, scale, false), p.1.rounded(&p.2, scale, false)];
                if self.occupied(m, xy) || self.pts.len() >= i32::MAX as usize {
                    return false;
                }
                rep = self.pts.len() as i32;
                self.pts.push(xy);
                self.added.extend(xy);
                stored.push(key(xy));
                self.exact.push(OnceLock::from(p));
            }

            while queue.peek().is_some_and(|q| self.point(rep) == &q.0) {
                queue.pop();
            }
            let active = &self.act[..self.na as usize];
            let lo = active.partition_point(|&e| self.incidence(e, rep) < 0);
            let mut hi = lo;
            while hi < active.len() && self.incidence(active[hi], rep) == 0 {
                let e = active[hi];
                if !input || self.p(self.edges[e as usize].lo) != self.p(rep) {
                    self.leaving.push(e);
                }
                hi += 1;
            }
            if !input && hi - lo < 2 {
                return false;
            }
            let mut leaving = std::mem::take(&mut self.leaving);
            leaving.sort_by(|&a, &b| {
                let (u, v) = (self.line(&lines, a as usize), self.line(&lines, b as usize));
                det(&u.0, &u.1, &v.0, &v.1).sign()
            });
            let k = leaving.len();
            let done = self.replace_range(rep, lo as i32, hi as i32, &leaving);
            self.leaving = leaving;
            if !done || self.retry {
                return false;
            }

            // Only the two outer pairs can meet again. Strict segment
            // intersections stay valid even if the pair loses adjacency.
            for gap in [lo, lo + k].into_iter().take(if k == 0 { 1 } else { 2 }) {
                if gap == 0 || gap >= self.na as usize {
                    continue;
                }
                let (a, b) = (self.act[gap - 1] as usize, self.act[gap] as usize);
                let (u, v) = (self.edges[a].lo, self.edges[b].lo);
                let ([x, y], [s, t]) = (self.p(u), self.p(v));
                let crosses = if above(x, y, s, t) {
                    self.incidence(b as i32, u) < 0
                } else {
                    self.incidence(a as i32, v) > 0
                };
                if !crosses {
                    continue;
                }
                let q = self.line(&lines, a).cross(self.line(&lines, b));
                if q.2.sign().is_gt() && &q > self.point(rep) && &q < self.point(u) && &q < self.point(v) {
                    queue.push(Reverse(q));
                }
            }
        }
        stored.sort_unstable();
        if self.na != 0 || stored.windows(2).any(|w| w[0] == w[1]) {
            return false;
        }
        let inverted = |pts: &[[f64; 2]]| {
            self.out.chunks_exact(3).find(|face| {
                let [a, b, c] = [0, 1, 2].map(|i| pts[face[i] as usize]);
                crate::cdt::predicates::turn(a, b, c) <= 0
            })
        };
        let Some(face) = inverted(&self.pts) else { return true };

        // One adjusted crossing may restore the partition. Try only the
        // adjacent floats bracketing the exact coordinates, then check all faces.
        let n = self.pts.len() - self.added.len() / 2;
        for &vertex in face {
            let v = vertex as usize;
            if v < n {
                continue;
            }
            let p = self.exact[v].get().unwrap();
            let [x, y] = self.pts[v];
            let u = p.0.rounded(&p.2, scale, true);
            let t = p.1.rounded(&p.2, scale, true);
            for candidate in [[u, y], [x, t], [u, t]] {
                if self.occupied(m, candidate) || stored.binary_search(&key(candidate)).is_ok() {
                    continue;
                }
                self.pts[v] = candidate;
                if inverted(&self.pts).is_none() {
                    let j = 2 * (v - n);
                    self.added[j..j + 2].copy_from_slice(&candidate);
                    return true;
                }
            }
            self.pts[v] = [x, y];
        }
        false
    }
}
