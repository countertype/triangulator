//! Constrained Delaunay triangulation of the filled region. The planar
//! sweep links neighboring triangles as it emits them. For crossings we
//! first resolve winding, then match the edges of the resulting mesh

use crate::{Mesh, Polygon, Rule, Triangulator};
pub(crate) mod predicates;

impl Triangulator {
    /// Compute a constrained Delaunay triangulation of the region selected
    /// by the fill rule. Only the boundary of the fill is constrained.
    /// An input segment inside a solid region can disappear under nonzero fill
    ///
    /// Returns `false` and clears both buffers if the sweep fails or the
    /// resulting mesh has inconsistent orientation or repeated directed edges
    pub fn cdt_into(&mut self, polygon: Polygon<'_>, mesh: &mut Mesh) -> bool {
        let Polygon {
            data,
            hole_indices,
            dim,
            rule,
        } = polygon;
        let Mesh { triangles, added } = mesh;
        triangles.clear();
        added.clear();
        if dim < 2 || data.len() % dim != 0 || data.len() / dim < 3 {
            return false;
        }
        // A triangle or simple quad needs at most one diagonal, so it
        // can avoid allocating the sweep and adjacency buffers
        if hole_indices.is_empty() && data.len() / dim <= 4 && small_ring(data, dim, triangles) {
            return true;
        }
        let links = self.links.get_or_insert_with(Box::default);
        let nonzero = rule == Rule::NonZero;
        let prepared = match self.planar.cdt(data, hole_indices, dim, nonzero, triangles, links) {
            Ok(()) => return true,
            Err(prepared) => prepared,
        };
        if self
            .crossing
            .run(data, hole_indices, dim, nonzero, triangles, added, prepared)
            && links.rebuild(&self.crossing.pts, triangles)
        {
            return true;
        }
        triangles.clear();
        added.clear();
        false
    }
}

fn small_ring(data: &[f64], dim: usize, triangles: &mut Vec<u32>) -> bool {
    let n = data.len() / dim;
    let at = |i: usize| [data[i * dim], data[i * dim + 1]];
    let (a, b, c) = (at(0), at(1), at(2));
    if !a.into_iter().chain(b).chain(c).all(f64::is_finite) {
        return false;
    }
    let first = predicates::turn(a, b, c);
    if first == 0 {
        return false;
    }
    if n == 3 {
        triangles.extend_from_slice(if first > 0 { &[0, 1, 2] } else { &[0, 2, 1] });
        return true;
    }
    let d = at(3);
    if !d.into_iter().all(f64::is_finite) {
        return false;
    }
    // The diagonal is interior if both triangles have the same winding.
    // A bow tie admits neither diagonal. Only a convex quad admits both,
    // and only then can the opposite vertex lie inside the circumcircle
    let (ac, ccw) = if predicates::turn(a, c, d) == first {
        let inside = if first > 0 {
            predicates::inside::<false>(a, b, c, d)
        } else {
            predicates::inside::<false>(a, c, b, d)
        };
        (!inside, first > 0)
    } else {
        let other = predicates::turn(b, c, d);
        if other == 0 || predicates::turn(b, d, a) != other {
            return false;
        }
        (false, other > 0)
    };
    triangles.extend_from_slice(match (ac, ccw) {
        (true, true) => &[0, 1, 2, 0, 2, 3],
        (true, false) => &[0, 2, 1, 0, 3, 2],
        (false, true) => &[1, 2, 3, 1, 3, 0],
        (false, false) => &[1, 3, 2, 1, 0, 3],
    });
    true
}

// Monomorphization removes the adjacency work from ordinary triangulation
pub(crate) trait Adjacency {
    fn links(&mut self) -> Option<&mut Links>;
}

impl Adjacency for () {
    #[inline(always)]
    fn links(&mut self) -> Option<&mut Links> {
        None
    }
}

impl Adjacency for Links {
    #[inline(always)]
    fn links(&mut self) -> Option<&mut Links> {
        Some(self)
    }
}

pub(crate) const BOUNDARY: u32 = u32::MAX;
const SPLIT: u32 = 1 << 31;

#[derive(Default)]
pub(crate) struct Links {
    // Each chain segment stores its side at its left node. The
    // crossing fallback can reuse this storage once the sweep has ended
    pub(crate) sides: Vec<u32>,
    pending: Vec<u32>,
    twin: Vec<u32>,
    stack: Vec<u32>,
    queued: Vec<bool>,
    grid: bool,
}

impl Links {
    pub(crate) fn begin(&mut self, n: usize, slots: usize, grid: bool) {
        self.grid = grid;
        if self.sides.len() < slots {
            self.sides.resize(slots, BOUNDARY);
        }
        self.pending.clear();

        // Match the sweep's conservative reservation, including attempts
        // that are abandoned before the polygon has been validated
        self.reset(9 * n + 16);
    }

    fn reset(&mut self, capacity: usize) {
        self.stack.clear();
        self.twin.clear();
        self.twin.resize(capacity, BOUNDARY);
        self.queued.clear();
        self.queued.resize(capacity, false);
    }

    #[inline]
    pub(crate) fn copy(&mut self, from: u32, to: u32, count: u32) {
        self.sides
            .copy_within(from as usize..(from + count) as usize, to as usize);
    }

    // Either side of a split can be triangulated first. Give both chains
    // the same slot until the second triangle supplies the missing twin
    #[inline]
    pub(crate) fn split(&mut self) -> u32 {
        let slot = self.pending.len() as u32;
        self.pending.push(BOUNDARY);
        SPLIT | slot
    }

    #[inline]
    pub(crate) fn attach(&mut self, mut tag: u32, edge: u32) {
        if tag == BOUNDARY {
            return;
        }
        if tag & SPLIT != 0 {
            let slot = &mut self.pending[(tag ^ SPLIT) as usize];
            if *slot == BOUNDARY {
                *slot = edge;
                return;
            }
            tag = *slot;
        }
        self.twin[tag as usize] = edge;
        self.twin[edge as usize] = tag;
        self.queued[tag as usize] = true;
        self.stack.push(tag);
    }

    // A crossing may split or cancel an input edge. Only the finished mesh
    // tells us which of its edges bound the fill and which are free to flip
    fn rebuild(&mut self, pts: &[[f64; 2]], t: &mut [u32]) -> bool {
        if t.len() >= SPLIT as usize {
            return false;
        }
        if t.is_empty() {
            return true;
        }
        self.grid = false;
        self.reset(t.len());

        // A single large sweep can leave a large chain arena. Clear only
        // the vertices in this mesh and keep the rest for the next sweep
        let slots = 2 * pts.len();
        if self.sides.len() < slots {
            self.sides.resize(slots, BOUNDARY);
        }
        let scratch = &mut self.sides[..slots];
        scratch.fill(BOUNDARY);
        let (heads, incoming) = scratch.split_at_mut(pts.len());

        // Each corner belongs to one vertex list, so its link can become
        // its twin index as soon as we leave that corner
        for (i, &v) in t.iter().enumerate() {
            self.twin[i] = std::mem::replace(&mut heads[v as usize], i as u32);
        }

        for (v, &head) in heads.iter().enumerate() {
            // At v the other endpoint identifies each incoming edge. A
            // corner stored by an earlier list cannot have vertex v
            let mut i = head;
            while i != BOUNDARY {
                let slot = &mut incoming[t[prev(i as usize)] as usize];
                if *slot != BOUNDARY && t[*slot as usize] as usize == v {
                    return false;
                }
                *slot = i;
                i = self.twin[i as usize];
            }
            let mut i = head;
            while i != BOUNDARY {
                let other = incoming[t[next(i as usize)] as usize];
                let twin = if other != BOUNDARY && t[other as usize] as usize == v {
                    prev(other as usize) as u32
                } else {
                    BOUNDARY
                };
                i = std::mem::replace(&mut self.twin[i as usize], twin);
            }
        }

        // Seed each interior edge once, in triangle emission order. This
        // keeps nearby triangles together when several flips propagate
        for (i, &other) in self.twin.iter().enumerate() {
            if other < i as u32 {
                self.queued[other as usize] = true;
                self.stack.push(other);
            }
        }
        self.legalize(pts, t)
    }

    pub(crate) fn legalize(&mut self, pts: &[[f64; 2]], t: &mut [u32]) -> bool {
        // The bounded grid sweep already established these signs exactly.
        // A rounded intersection can invert a tiny triangle, invalidating
        // the in-circle test on both sides of an otherwise legal edge
        if !self.grid {
            for face in t.chunks_exact(3) {
                let [a, b, c] = [0, 1, 2].map(|i| pts[face[i] as usize]);
                if predicates::turn(a, b, c) <= 0 {
                    return false;
                }
            }
            self.restore::<false>(pts, t);
        } else {
            self.restore::<true>(pts, t);
        }
        true
    }

    #[inline(always)]
    fn enqueue(&mut self, i: usize) {
        if self.twin[i] != BOUNDARY && !self.queued[i] {
            self.queued[i] = true;
            self.stack.push(i as u32);
        }
    }

    #[inline(always)]
    fn join(&mut self, i: usize, j: u32) {
        self.twin[i] = j;
        if j != BOUNDARY {
            self.twin[j as usize] = i as u32;
        }
    }

    fn restore<const GRID: bool>(&mut self, pts: &[[f64; 2]], t: &mut [u32]) {
        // A flip can move a boundary onto a queued slot. Read its current
        // twin on pop and never flip an edge with only one incident face
        while let Some(edge) = self.stack.pop() {
            let i = edge as usize;
            self.queued[i] = false;
            let j = self.twin[i];
            if j == BOUNDARY {
                continue;
            }
            let j = j as usize;
            let p = prev(i);
            let q = prev(j);
            let a = pts[t[i] as usize];
            let b = pts[t[j] as usize];
            let c = pts[t[p] as usize];
            let d = pts[t[q] as usize];
            if !predicates::inside::<GRID>(a, b, c, d) {
                continue;
            }

            // (a,b,c) and (b,a,d) become (d,b,c) and (c,a,d). The new
            // diagonal is legal by construction. Only the four outer edges
            // acquired a different opposite vertex
            t[i] = t[q];
            t[j] = t[p];
            let old = self.twin[p];
            self.join(i, self.twin[q]);
            self.join(j, old);
            self.join(p, q as u32);
            self.enqueue(i);
            self.enqueue(j);
            self.enqueue(next(i));
            self.enqueue(next(j));
        }
    }
}

#[inline(always)]
fn prev(i: usize) -> usize {
    if i.is_multiple_of(3) {
        i + 2
    } else {
        i - 1
    }
}
#[inline(always)]
fn next(i: usize) -> usize {
    if i % 3 == 2 {
        i - 2
    } else {
        i + 1
    }
}

#[cfg(test)]
#[path = "../tests/unit/cdt.rs"]
mod tests;
