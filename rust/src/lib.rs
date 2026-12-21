//! Triangulate polygons with holes that may touch, overlap or cross themselves
//!
//! The fill rule selects the regions to triangulate. Triangle indices refer to the input
//! vertices followed by any new intersection points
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
//! A single contour may admit a fan. For 7–12 packed xy pairs, the algorithm also tries
//! two fans sharing a diagonal. The planar sweep handles holes and shared vertices.
//! The crossing sweep splits edges and adds intersection points as needed
//!
//! [`Polygon::cdt`] preserves the boundary of the fill and legalizes
//! interior edges. [`Triangulator::cdt_into`] reuses the same workspace
//! and output buffers as [`Triangulator::triangulate_into`]
//!
//! Use [`BatchTriangulator`] to process many independent polygons in parallel

/// Callers must keep the index in bounds. Debug builds check this at each access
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

/// Mutable access has the same bounds requirement as [`at`]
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
mod cdt;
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
    links: Option<Box<cdt::Links>>,
}

impl Triangulator {
    pub fn new() -> Self {
        Self::default()
    }

    /// Triangulate the filled region, reusing the output buffers
    pub fn triangulate_into(&mut self, polygon: Polygon<'_>, mesh: &mut Mesh) -> bool {
        let Polygon { data, hole_indices, dim, rule } = polygon;
        self.triangulate(data, hole_indices, dim, rule, &mut mesh.triangles, &mut mesh.added)
    }

    /// The WASM loader can return a fresh array literal for a known convex
    /// pattern. A zero length asks it to read the ordinary output buffer
    #[doc(hidden)]
    pub fn triangulate_wasm(&mut self, polygon: Polygon<'_>, mesh: &mut Mesh) -> Option<usize> {
        self.planar.convex = false;
        if !self.triangulate_into(polygon, mesh) {
            return None;
        }
        Some(if self.planar.convex { polygon.data.len() / 2 } else { 0 })
    }

    /// Triangulate a polygon into `triangles`, three vertex indices for each
    ///
    /// Each vertex occupies `dim` values in `data`, with x and y first. Each entry in `hole_indices`
    /// is the starting vertex index of an additional contour. Both output buffers are cleared
    /// before each call. New intersections are stored as xy pairs in `added`, starting at vertex
    /// index `data.len() / dim` regardless of the input stride
    ///
    /// Returns `true` on success. Supply at least three complete vertices, finite x and y
    /// coordinates and a stride of at least two. Use the output buffers only on success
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
        // The small sweep checks short rings itself. On WASM try the direct
        // fan on longer rings before paying for compilation of either sweep
        let fan_limit = if cfg!(target_arch = "wasm32") { *fan::SHORT.end() } else { planar::SMALL };
        if hole_indices.is_empty() && n >= 3 && (n <= 4 || n > fan_limit) && fan::fan(data, dim, triangles) {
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
