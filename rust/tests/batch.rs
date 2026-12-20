use triangulator::{triangulate, BatchTriangulator, Mesh, Polygon, Rule};

#[test]
fn mixed_inputs_keep_their_positions_and_reuse_buffers() {
    let square = [0., 0., 8., 0., 8., 8., 0., 8., 2., 2., 6., 2., 6., 6., 2., 6.];
    let bow = [0., 0., 9., 2., 2., 9., 0., 2., 9., 2., 0., 9.];
    let cases = [
        Polygon::new(&[0., 0., 2., 0., 1., 2.]),
        Polygon { dim: 3, ..Polygon::new(&bow) },
        Polygon { hole_indices: &[4], ..Polygon::new(&square) },
        Polygon { hole_indices: &[4], rule: Rule::EvenOdd, ..Polygon::new(&square) },
        Polygon::new(&[0., 0.]),
        Polygon { dim: 0, ..Polygon::new(&bow) },
        Polygon::new(&[0., 0., 1., 1., f64::NAN, 1.]),
    ];
    let mut inputs: Vec<_> = cases.into_iter().cycle().take(1031).collect();
    for threads in [0, 1, 4] {
        let mut batch = BatchTriangulator::with_threads(threads);
        for n in [0, 1031, 1031, 1, 3, 0, 65] {
            inputs.rotate_left(1);
            let expected: Vec<_> = inputs[..n]
                .iter()
                .map(|p| triangulate(p.data, p.hole_indices, p.dim, p.rule).map(|(triangles, added)| Mesh { triangles, added }))
                .collect();
            assert_eq!(batch.triangulate(&inputs[..n]), expected);
        }
        let p = [Polygon::new(&square[..8])];
        let first = batch.triangulate(&p)[0].as_ref().unwrap().triangles.as_ptr();
        assert_eq!(first, batch.triangulate(&p)[0].as_ref().unwrap().triangles.as_ptr());
    }
}
