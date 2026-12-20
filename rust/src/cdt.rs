//! Constrained Delaunay triangulation of the filled region. The planar
//! sweep links neighboring triangles as it emits them. For crossings we
//! first resolve winding, then match the edges of the resulting mesh

use crate::{Mesh, Polygon, Rule, Triangulator};
use std::collections::HashMap;
mod predicates;

impl Triangulator {
    /// Triangulate the same filled region as [`Self::triangulate_into`] and
    /// legalize interior edges. Only the boundary of the fill is constrained.
    /// An input segment inside a solid region can disappear under nonzero fill
    ///
    /// Returns false and clears both output buffers if triangulation fails
    /// or rounded coordinates prevent consistent triangle orientation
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
        let links = self.links.get_or_insert_with(Box::default);
        let nonzero = rule == Rule::NonZero;
        if self.planar.cdt(data, hole_indices, dim, nonzero, triangles, links) {
            return true;
        }
        if self.crossing.run(data, hole_indices, dim, nonzero, triangles, added, &[])
            && links.rebuild(&self.crossing.pts, triangles)
        {
            return true;
        }
        triangles.clear();
        added.clear();
        false
    }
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
    // sides[i] describes the segment from chains[i] to chains[i+1]
    pub(crate) sides: Vec<u32>,
    pending: Vec<u32>,
    twin: Vec<u32>,
    stack: Vec<u32>,
    queued: Vec<bool>,
    grid: bool,
    edges: HashMap<(u32, u32), u32>,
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
        self.sides.copy_within(from as usize..(from + count) as usize, to as usize);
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

    // The crossing sweep can introduce new vertices and cancel entire
    // boundaries. Match the final triangle edges by their endpoint indices
    fn rebuild(&mut self, pts: &[[f64; 2]], t: &mut [u32]) -> bool {
        if t.len() >= SPLIT as usize {
            return false;
        }
        self.grid = false;
        self.reset(t.len());
        self.edges.clear();
        for i in 0..t.len() {
            let (a, b) = (t[i], t[next(i)]);
            if let Some(other) = self.edges.remove(&(b, a)) {
                self.attach(other, i as u32);
            } else if self.edges.insert((a, b), i as u32).is_some() {
                return false;
            }
        }
        self.legalize(pts, t)
    }

    pub(crate) fn legalize(&mut self, pts: &[[f64; 2]], t: &mut [u32]) -> bool {
        if self.grid {
            self.restore::<true>(pts, t)
        } else {
            for face in t.chunks_exact(3) {
                let [a, b, c] = [0, 1, 2].map(|i| pts[face[i] as usize]);
                if !predicates::positive(a, b, c) {
                    return false;
                }
            }
            self.restore::<false>(pts, t)
        }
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

    fn restore<const GRID: bool>(&mut self, pts: &[[f64; 2]], t: &mut [u32]) -> bool {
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

            // (a,b,c) and (b,a,d) become (d,b,c) and (c,a,d).
            // Only the four sides of this quadrilateral need another check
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
        true
    }
}

#[inline(always)]
fn prev(i: usize) -> usize {
    if i % 3 == 0 {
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
