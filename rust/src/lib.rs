//! Triangulate polygons with holes that may touch, overlap or cross themselves
//!
//! The inside is taken by the even-odd or the nonzero rule. Where edges cross, vertices are added, so the
//! triangles index the input's vertices followed by any that were added
//!
//! ```
//! use triangulator::{Rule, Triangulator};
//!
//! let mut triangulator = Triangulator::new();
//! let (mut triangles, mut added) = (Vec::new(), Vec::new());
//! // a square with a square hole
//! let data = [0., 0., 10., 0., 10., 10., 0., 10., 2., 2., 2., 8., 8., 8., 8., 2.];
//! assert!(triangulator.triangulate(&data, &[4], 2, Rule::NonZero, &mut triangles, &mut added));
//! assert_eq!(triangles.len(), 8 * 3);
//! assert!(added.is_empty());
//! ```
//!
//! A fan handles simple contours with at most one reflex vertex. The planar sweep handles
//! shared vertices and holes. Only the full sweep inserts vertices at crossings
//!
//! Use [`BatchTriangulator`] to process many independent polygons in parallel

/// Read a slot. Bounds are checked in debug builds only: every index comes from the sweeps' own
/// bookkeeping, and the tests run with the checks on
macro_rules! at {
    ($slots:expr, $index:expr) => {{
        #[cfg(debug_assertions)]
        {
            &$slots[$index as usize]
        }
        #[cfg(not(debug_assertions))]
        {
            #[allow(unused_unsafe)]
            unsafe {
                $slots.get_unchecked($index as usize)
            }
        }
    }};
}

/// Write to a slot; see [`at`]
macro_rules! at_mut {
    ($slots:expr, $index:expr) => {{
        #[cfg(debug_assertions)]
        {
            &mut $slots[$index as usize]
        }
        #[cfg(not(debug_assertions))]
        {
            #[allow(unused_unsafe)]
            unsafe {
                $slots.get_unchecked_mut($index as usize)
            }
        }
    }};
}

mod batch;
mod crossing;
mod fan;
mod order;
mod planar;

pub use batch::{BatchTriangulator, Mesh, Polygon};

/// The fill rule: what counts as inside, given how the contours wind around a point
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum Rule {
    /// A point is inside if a ray from it crosses the contours an odd number of times
    EvenOdd,
    /// A point is inside if the contours wind around it a nonzero number of times. The default
    #[default]
    NonZero,
}

/// Triangulates polygons, keeping its working memory from one to the next
#[derive(Default)]
pub struct Triangulator {
    planar: planar::Planar,
    crossing: crossing::Crossing,
}

impl Triangulator {
    pub fn new() -> Self {
        Self::default()
    }

    /// Triangulate a polygon into `triangles`, three vertex indices for each
    ///
    /// `data` holds `dim` coordinates per vertex, of which the first two are used. `hole_indices` are the
    /// vertices at which each contour after the first one starts. The x and y of vertices added where edges
    /// cross are put in `added`; their indices follow those of the input's vertices. Both `triangles` and
    /// `added` are cleared first
    ///
    /// Returns false, with nothing in `triangles`, if the input can't be made sense of: fewer than three
    /// vertices, a coordinate that isn't finite, or `data.len()` not a multiple of `dim`
    pub fn triangulate(
        &mut self,
        data: &[f64],
        hole_indices: &[u32],
        dim: usize,
        rule: Rule,
        triangles: &mut Vec<u32>,
        added: &mut Vec<f64>,
    ) -> bool {
        triangles.clear();
        added.clear();
        if dim < 2 {
            return false;
        }
        // (for the usual two numbers to a vertex, without a division, which is slow)
        let n = if dim == 2 { data.len() / 2 } else { data.len() / dim };
        if n * dim != data.len() {
            return false;
        }
        // Triangles and quads have direct tests. The small sweep checks fans
        // for itself. A large fan is worth catching before sorting
        if hole_indices.is_empty() && n >= 3 && (n <= 4 || n > planar::SMALL) && fan::fan(data, dim, triangles) {
            return true;
        }
        let nonzero = rule == Rule::NonZero;
        let ranks = if n > 4 {
            match self.planar.run(data, hole_indices, dim, nonzero, triangles) {
                Ok(()) => return true,
                Err(ranks) => ranks,
            }
        } else {
            &[]
        };
        self.crossing.run(data, hole_indices, dim, nonzero, triangles, added, ranks)
    }

    /// The same with only the full sweep, whatever the input: for measuring the other two against
    #[doc(hidden)]
    pub fn crossing_only(
        &mut self,
        data: &[f64],
        hole_indices: &[u32],
        dim: usize,
        rule: Rule,
        triangles: &mut Vec<u32>,
        added: &mut Vec<f64>,
    ) -> bool {
        triangles.clear();
        added.clear();
        if dim < 2 || data.len() % dim != 0 {
            return false;
        }
        self.crossing.run(data, hole_indices, dim, rule == Rule::NonZero, triangles, added, &[])
    }

    /// Only the two methods that take a contour if it is simple, with no sweep to fall back on: for checking
    /// that they never take one that isn't
    #[doc(hidden)]
    pub fn simple_ring_only(&mut self, data: &[f64], dim: usize, triangles: &mut Vec<u32>) -> bool {
        triangles.clear();
        if dim < 2 || data.len() % dim != 0 || data.len() / dim < 3 {
            return false;
        }
        let n = data.len() / dim;
        if n <= 4 || n > planar::SMALL {
            fan::fan(data, dim, triangles)
        } else {
            // The planar sweep also accepts shared vertices, which violate simplicity
            let done = self.planar.run(data, &[], dim, false, triangles).is_ok() && !self.planar.shared;
            if !done {
                triangles.clear();
            }
            done
        }
    }

    /// Exercise the planar path without a crossing fallback
    #[doc(hidden)]
    pub fn planar_only(&mut self, data: &[f64], hole_indices: &[u32], dim: usize, rule: Rule, triangles: &mut Vec<u32>) -> bool {
        triangles.clear();
        dim >= 2 && data.len() % dim == 0 && self.planar.run(data, hole_indices, dim, rule == Rule::NonZero, triangles).is_ok()
    }

    /// Compatibility entry point for benchmarks restricted to 5 through 128 vertices
    #[doc(hidden)]
    pub fn ring_only(&mut self, data: &[f64], hole_indices: &[u32], dim: usize, rule: Rule, triangles: &mut Vec<u32>) -> bool {
        triangles.clear();
        dim >= 2 && (5..=planar::SMALL).contains(&(data.len() / dim)) && self.planar_only(data, hole_indices, dim, rule, triangles)
    }

    /// Why the last call that returned false did, if the full sweep was what gave up
    pub fn reason(&self) -> &'static str {
        self.crossing.reason
    }
}

/// Triangulate one polygon with a triangulator made for the occasion. See [`Triangulator::triangulate`]; with
/// many polygons, keeping one triangulator is faster
pub fn triangulate(data: &[f64], hole_indices: &[u32], dim: usize, rule: Rule) -> Option<(Vec<u32>, Vec<f64>)> {
    let (mut triangles, mut added) = (Vec::new(), Vec::new());
    Triangulator::new().triangulate(data, hole_indices, dim, rule, &mut triangles, &mut added).then_some((triangles, added))
}

#[cfg(test)]
#[path = "../tests/unit/order.rs"]
mod order_tests;
