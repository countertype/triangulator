//! Compare complete polygon operations on the same four samples as V8.
//! Prepare each native input once and validate outside the timed loop
#[allow(dead_code)]
#[path = "../../examples/common/mod.rs"]
mod common;
#[path = "support/check.rs"]
mod verify;
use ghx_constrained_delaunay::{
    self as ghx,
    types::{Edge, Vertex},
};
use i_triangle::{
    i_overlay::i_float::int::point::IntPoint,
    int::{triangulation::IntTriangulation, triangulator::IntTriangulator},
};
use lyon_tessellation::{
    math::point, path::Path, BuffersBuilder, FillOptions, FillTessellator, FillVertex, VertexBuffers,
};
use spade::{ConstrainedDelaunayTriangulation, Point2, Triangulation};
use std::{hint::black_box, time::Instant};
use tess2_rust::{ElementType, TessOption, Tessellator, WindingRule};
use triangulator::{Mesh, Polygon, Rule, Triangulator};
type P = IntPoint<i32>;

struct Input<'a> {
    p: &'a common::Polygon,
    points: Vec<[f64; 2]>,
    ints: Vec<P>,
    holes: Vec<usize>,
    pairs: Vec<(f64, f64)>,
    rings: Vec<Vec<usize>>,
    shape: Vec<Vec<P>>,
    edges: Vec<[usize; 2]>,
    ghx_edges: Vec<Edge>,
    verts: Vec<Vertex>,
    spade: Vec<Point2<f64>>,
    poly: polyclip::Polygon,
    contours: Vec<Vec<[f64; 2]>>,
    path: Path,
}
impl<'a> Input<'a> {
    fn new(p: &'a common::Polygon) -> Self {
        assert!(p.data.iter().all(|x| x.fract() == 0. && x.abs() <= 1e7));
        let points: Vec<_> = p.data.chunks_exact(2).map(|v| [v[0], v[1]]).collect();
        let ints: Vec<_> = points.iter().map(|&[x, y]| P::new(x as i32, y as i32)).collect();
        let holes: Vec<_> = p.holes.iter().map(|&x| x as usize).collect();
        let mut rings = vec![];
        let mut shape = vec![];
        let mut edges = vec![];
        let mut ghx_edges = vec![];
        let mut start = 0;
        for end in holes.iter().copied().chain([points.len()]) {
            let mut path: Vec<_> = (start..end).collect();
            path.push(start);
            let area: i64 = path
                .windows(2)
                .map(|w| {
                    let (a, b) = (ints[w[0]], ints[w[1]]);
                    a.x as i64 * b.y as i64 - a.y as i64 * b.x as i64
                })
                .sum();
            // iTriangle and Polyclip take CCW outlines. GHX expects the reverse
            // GHX uses the reverse of the winding expected by iTriangle and Polyclip
            if (area > 0) != (start == 0) {
                path.reverse();
            }
            for w in path.windows(2) {
                edges.push([w[0], w[1]]);
                ghx_edges.push(Edge::new(w[1] as u32, w[0] as u32));
            }
            shape.push(path[..path.len() - 1].iter().map(|&i| ints[i]).collect::<Vec<_>>());
            rings.push(path);
            start = end;
        }
        let mut paths = shape.iter().map(|r| {
            polyclip::Ring::from(
                r.iter()
                    .map(|p| polyclip::Point {
                        x: p.x as i64,
                        y: p.y as i64,
                    })
                    .collect::<Vec<_>>(),
            )
        });
        let poly = polyclip::Polygon::new(paths.next().unwrap(), paths.collect());
        let pairs = points.iter().map(|&[x, y]| (x, y)).collect();
        let spade = points.iter().map(|&[x, y]| Point2::new(x, y)).collect();
        let verts = points.iter().map(|&[x, y]| Vertex::new(x, y)).collect();
        let mut builder = Path::builder();
        let mut contours = Vec::new();
        for ids in &rings {
            let ring: Vec<_> = ids[..ids.len() - 1].iter().map(|&i| points[i]).collect();
            builder.begin(point(ring[0][0] as f32, ring[0][1] as f32));
            for v in &ring[1..] {
                builder.line_to(point(v[0] as f32, v[1] as f32));
            }
            builder.end(true);
            contours.push(ring);
        }
        Self {
            contours,
            path: builder.build(),
            p,
            points,
            ints,
            holes,
            pairs,
            rings,
            shape,
            edges,
            ghx_edges,
            verts,
            spade,
            poly,
        }
    }
}

// Spade returns the convex hull. Propagate parity across the dual graph
// from the exterior, toggling only when crossing an input constraint
fn spade_faces(input: &Input, out: &mut Vec<u32>) -> Option<()> {
    let mesh = ConstrainedDelaunayTriangulation::<Point2<f64>>::bulk_load_cdt(input.spade.clone(), input.edges.clone())
        .ok()?;
    let mut seen = vec![false; mesh.num_all_faces()];
    let mut stack = vec![];
    for e in mesh.convex_hull() {
        if let Some(f) = e.rev().face().as_inner() {
            stack.push((f, e.is_constraint_edge()));
        }
    }
    while let Some((face, inside)) = stack.pop() {
        if std::mem::replace(&mut seen[face.index()], true) {
            continue;
        }
        if inside {
            out.extend(face.vertices().map(|v| v.index() as u32));
        }
        for edge in face.adjacent_edges() {
            if let Some(f) = edge.rev().face().as_inner() {
                if !seen[f.index()] {
                    stack.push((f, inside ^ edge.is_constraint_edge()));
                }
            }
        }
    }
    Some(())
}

#[derive(Clone, Copy, Debug)]
enum Method {
    Sweep,
    Earcut,
    Earcutr,
    ITriangle,
    Polyclip,
    Tess2,
    Lyon,
    Libtess,
    NativeCdt,
    EarRefine,
    EarcutrRefine,
    ITriangleCdt,
    PolyclipCdt,
    Tess2Cdt,
    Spade,
    Cdt,
    Ghx,
}

// Keep generated coordinates in their original precision. Rounding a Lyon
// vertex back to the tile grid can conceal a gap or create one
fn area_ok(n: usize, triangles: &[u32], point: impl Fn(usize) -> [f64; 2], area: f64) -> bool {
    if triangles.len() % 3 != 0 || triangles.iter().any(|&i| i as usize >= n) {
        return false;
    }
    triangles
        .chunks_exact(3)
        .map(|face| {
            let [[x, y], [u, v], [r, s]] = [0, 1, 2].map(|i| point(face[i] as usize));
            ((u - x) * (s - y) - (v - y) * (r - x)).abs()
        })
        .sum::<f64>()
        == 2. * area
}

fn main() {
    use Method::*;
    let data = common::read("tiles.bin");
    let sample = std::fs::read_to_string("target/sample.txt")
        .expect("run node benchmarks/export-sample.mjs from the repository root");
    let mut lyon = FillTessellator::new();
    let mut buffers = VertexBuffers::<[f32; 2], u32>::new();
    let options = FillOptions::default();
    let mut glu = libtess::Tessellator::<u32>::new();
    let mut glu_points = Vec::new();
    let mut tri = Triangulator::new();
    let mut ours = Mesh::default();
    let mut ear = earcut::Earcut::new();
    let mut refine = earcut::Refiner::new();
    let mut it = IntTriangulator::<i32, u32>::default();
    let mut mesh = IntTriangulation::default();
    let mut out = vec![];
    let mut run = |m: Method, d: &Input, validate: bool, cdt: bool| -> Option<bool> {
        let p = d.p;
        let polygon = Polygon {
            data: &p.data,
            hole_indices: &p.holes,
            dim: 2,
            rule: Rule::EvenOdd,
        };
        let verify = |vs: &[P], ts: &[u32]| {
            black_box((vs, ts));
            if !validate {
                return true;
            }
            if ts.iter().any(|&i| i as usize >= vs.len()) {
                return false;
            }
            if cdt {
                return verify::check(p, vs, ts).is_ok();
            }
            area_ok(vs.len(), ts, |i| [vs[i].x as f64, vs[i].y as f64], p.evenodd)
        };
        out.clear();
        match m {
            Sweep | NativeCdt => {
                let ok = if cdt {
                    tri.cdt_into(polygon, &mut ours)
                } else {
                    tri.triangulate_into(polygon, &mut ours)
                };
                return Some(ok && ours.added.is_empty() && verify(&d.ints, &ours.triangles));
            }
            Earcut | EarRefine => {
                ear.earcut(d.points.iter().copied(), &p.holes, &mut out);
                if cdt {
                    refine.refine(&mut out, &d.points)
                }
            }
            Lyon => {
                buffers.vertices.clear();
                buffers.indices.clear();
                lyon.tessellate_path(
                    &d.path,
                    &options,
                    &mut BuffersBuilder::new(&mut buffers, |v: FillVertex| v.position().to_array()),
                )
                .ok()?;
                black_box(&buffers);
                if !validate {
                    return Some(true);
                }
                return Some(area_ok(
                    buffers.vertices.len(),
                    &buffers.indices,
                    |i| buffers.vertices[i].map(f64::from),
                    p.evenodd,
                ));
            }
            Libtess => {
                glu.triangulate(&d.contours, &mut glu_points, &mut out).ok()?;
                black_box((&glu_points, &out));
                if !validate {
                    return Some(true);
                }
                return Some(area_ok(glu_points.len(), &out, |i| glu_points[i], p.evenodd));
            }
            Earcutr | EarcutrRefine => {
                let mut t = earcutr::earcut(&p.data, &d.holes, 2).ok()?;
                if cdt {
                    refine.refine(&mut t, &d.points);
                }
                black_box(&t);
                if !validate {
                    return Some(true);
                }
                out.extend(t.into_iter().map(|v| v as u32));
            }
            ITriangle | ITriangleCdt => {
                it.delaunay = cdt;
                it.earcut = true;
                it.uncheck_triangulate_shape_into(&d.shape, &mut mesh);
                return Some(verify(&mesh.points, &mesh.indices));
            }
            Polyclip | PolyclipCdt => {
                let result = if cdt {
                    polyclip::triangulate_delaunay(&d.poly)
                } else {
                    polyclip::triangulate(&d.poly)
                }
                .ok()?;
                black_box(&result);
                if !validate {
                    return Some(true);
                }
                let pts: Vec<_> = result.vertices.iter().map(|p| P::new(p.x as i32, p.y as i32)).collect();
                return Some(verify(&pts, result.triangles.as_flattened()));
            }
            Tess2 | Tess2Cdt => {
                let mut tess = Tessellator::new();
                tess.set_option(TessOption::ConstrainedDelaunayTriangulation, cdt);
                let mut first = 0;
                for end in d.holes.iter().copied().chain([d.points.len()]) {
                    tess.add_contour(2, &p.data[first * 2..end * 2]);
                    first = end;
                }
                if !tess.tessellate(WindingRule::Odd, ElementType::Polygons, 3, 2, None) {
                    return None;
                }
                black_box((tess.vertices(), tess.elements()));
                if !validate {
                    return Some(true);
                }
                for &v in tess.elements() {
                    out.push(*tess.vertex_indices().get(v as usize)?);
                }
            }
            Cdt => {
                let t = cdt::triangulate_contours(&d.pairs, &d.rings).ok()?;
                black_box(&t);
                if !validate {
                    return Some(true);
                }
                for (a, b, c) in t {
                    out.extend([a as u32, b as u32, c as u32]);
                }
            }
            Ghx => {
                let t =
                    ghx::constrained_triangulation_from_2d_vertices(&d.verts, &d.ghx_edges, Default::default()).ok()?;
                return Some(verify(&d.ints, t.triangles.as_flattened()));
            }
            Spade => spade_faces(d, &mut out)?,
        }
        Some(verify(&d.ints, &out))
    };
    for (cdt, methods) in [
        (
            false,
            &[Sweep, Earcut, Earcutr, ITriangle, Polyclip, Tess2, Lyon, Libtess][..],
        ),
        (
            true,
            &[
                NativeCdt,
                EarRefine,
                EarcutrRefine,
                ITriangleCdt,
                PolyclipCdt,
                Tess2Cdt,
                Spade,
                Cdt,
                Ghx,
            ][..],
        ),
    ] {
        println!("{methods:?}");
        for (g, line) in sample.lines().enumerate() {
            let set: Vec<_> = line
                .split_whitespace()
                .map(|x| Input::new(&data[x.parse::<usize>().unwrap()]))
                .collect();
            let mut ok = vec![true; set.len()];
            for &m in methods {
                let mut rejected = 0;
                for (i, d) in set.iter().enumerate() {
                    if std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| run(m, d, true, cdt))).ok()
                        != Some(Some(true))
                    {
                        ok[i] = false;
                        rejected += 1;
                    }
                }
                if matches!(m, Sweep | NativeCdt) {
                    assert_eq!(rejected, 0);
                }
                if rejected != 0 {
                    println!("{m:?} excluded {rejected}");
                }
            }
            let inputs: Vec<_> = set.iter().zip(ok).filter_map(|(d, ok)| ok.then_some(d)).collect();
            assert!(!inputs.is_empty());
            let mut times = vec![[0.; 9]; methods.len()];
            for round in 0..13 {
                for j in 0..methods.len() {
                    let k = (round + j) % methods.len();
                    let start = Instant::now();
                    for d in &inputs {
                        assert_eq!(run(methods[k], d, false, cdt), Some(true));
                    }
                    if round >= 4 {
                        times[k][round - 4] = start.elapsed().as_secs_f64() * 1000.;
                    }
                }
            }
            let medians: Vec<_> = times
                .into_iter()
                .map(|mut v| {
                    v.sort_by(f64::total_cmp);
                    v[4]
                })
                .collect();
            println!(
                "{} {} {medians:.3?}",
                ["convex", "other", "holes", "large"][g],
                inputs.len()
            );
        }
    }
}
