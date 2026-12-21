use crate::{Rule, Triangulator};
use std::{sync::Mutex, thread};

/// A borrowed polygon. Keep all contours of a polygon together
#[derive(Clone, Copy, Debug)]
pub struct Polygon<'a> {
    /// Flat vertex coordinates, with x and y first
    pub data: &'a [f64],
    /// Starting vertex of each contour after the first
    pub hole_indices: &'a [u32],
    /// Coordinates per vertex
    pub dim: usize,
    /// Fill rule for this polygon
    pub rule: Rule,
}

impl<'a> Polygon<'a> {
    /// A single contour with xy coordinates and nonzero fill
    pub fn new(data: &'a [f64]) -> Self {
        Self { data, hole_indices: &[], dim: 2, rule: Rule::NonZero }
    }

    /// Triangulate once. For repeated calls use [`Triangulator::triangulate_into`]
    pub fn triangulate(self) -> Option<Mesh> {
        let mut mesh = Mesh::default();
        Triangulator::new().triangulate_into(self, &mut mesh).then_some(mesh)
    }

    /// Compute a constrained Delaunay mesh of the fill. For repeated calls
    /// use [`Triangulator::cdt_into`]
    pub fn cdt(self) -> Option<Mesh> {
        let mut mesh = Mesh::default();
        Triangulator::new().cdt_into(self, &mut mesh).then_some(mesh)
    }
}

/// Triangle indices and extra xy points, as in [`Triangulator::triangulate`]
#[derive(Debug, Default, PartialEq)]
pub struct Mesh {
    /// Three indices per triangle
    pub triangles: Vec<u32>,
    /// Intersection coordinates indexed after the input vertices
    pub added: Vec<f64>,
}

/// Triangulates independent polygons in parallel. Each worker reuses its own
/// sweep workspace. Results borrow the batch's buffers until the next call
///
/// ```
/// use triangulator::{BatchTriangulator, Polygon};
///
/// let mut batch = BatchTriangulator::new();
/// let results = batch.triangulate(&[
///     Polygon::new(&[0., 0., 2., 2., 0., 2., 2., 0.]),
///     Polygon::new(&[0., 0.]),
/// ]);
/// assert_eq!(results[0].as_ref().unwrap().added, [1., 1.]);
/// assert!(results[1].is_none());
/// ```
pub struct BatchTriangulator {
    limit: usize,
    workers: Vec<Triangulator>,
    results: Vec<Option<Mesh>>,
}

impl Default for BatchTriangulator {
    fn default() -> Self {
        Self::new()
    }
}

impl BatchTriangulator {
    /// Use the available parallelism, or one thread if it cannot be determined
    pub fn new() -> Self {
        Self::with_threads(thread::available_parallelism().map_or(1, usize::from))
    }

    /// Limit threads including the caller. Zero and one both run on the caller
    pub fn with_threads(threads: usize) -> Self {
        Self { limit: threads.max(1), workers: Vec::new(), results: Vec::new() }
    }

    /// Return one result per input in order. A failed polygon yields `None`
    /// and leaves the other results unaffected
    pub fn triangulate(&mut self, polygons: &[Polygon<'_>]) -> &[Option<Mesh>] {
        self.run(polygons, Triangulator::triangulate_into)
    }

    /// Apply [`Triangulator::cdt_into`] to independent polygons in input order
    pub fn cdt(&mut self, polygons: &[Polygon<'_>]) -> &[Option<Mesh>] {
        self.run(polygons, Triangulator::cdt_into)
    }

    fn run<F>(&mut self, polygons: &[Polygon<'_>], method: F) -> &[Option<Mesh>]
    where
        F: Fn(&mut Triangulator, Polygon<'_>, &mut Mesh) -> bool + Sync,
    {
        self.results.resize_with(polygons.len(), || None);
        let count = self.limit.min(polygons.len());
        if count == 0 {
            return &self.results;
        }
        if self.workers.len() < count {
            self.workers.resize_with(count, Triangulator::new);
        }
        let (caller, others) = self.workers[..count].split_first_mut().unwrap();
        if others.is_empty() {
            process(caller, polygons, &mut self.results, &method);
            return &self.results;
        }

        // Claim disjoint slices under the lock, then do all geometry outside it
        let chunk = polygons.len().div_ceil(count).div_ceil(32).min(128);
        let queue = Mutex::new(polygons.chunks(chunk).zip(self.results.chunks_mut(chunk)));
        let run = |worker: &mut Triangulator| loop {
            let next = queue.lock().unwrap().next();
            let Some((inputs, outputs)) = next else { break };
            process(worker, inputs, outputs, &method);
        };
        thread::scope(|scope| {
            for worker in others {
                if thread::Builder::new().spawn_scoped(scope, move || run(worker)).is_err() {
                    break; // The caller and any started threads can finish the batch
                }
            }
            run(caller);
        });
        &self.results
    }
}

fn process(
    worker: &mut Triangulator,
    polygons: &[Polygon<'_>],
    results: &mut [Option<Mesh>],
    method: &impl Fn(&mut Triangulator, Polygon<'_>, &mut Mesh) -> bool,
) {
    for (p, slot) in polygons.iter().zip(results) {
        let mesh = slot.get_or_insert_with(Mesh::default);
        if !method(worker, *p, mesh) {
            *slot = None;
        }
    }
}
