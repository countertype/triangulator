// Same geometry as fixtures/index.mjs splitChain, scaled by eight so the
// integer CDT checks can verify every edge. Each hole splits the long chain
// of collinear points and immediately joins it again.
pub fn split_chain(count: usize, sign: f64) -> (Vec<f64>, Vec<u32>) {
    let n = count as f64;
    let mut data = vec![n, 0., 3. * n, 3. * n, -6. * n, 3. * n];
    let mut holes = Vec::with_capacity(count);
    for i in (1..=count).rev() {
        data.extend([n - i as f64, i as f64]);
    }
    for i in 1..=count {
        let (x, y) = (-2. * i as f64, n + i as f64);
        holes.push((data.len() / 2) as u32);
        data.extend([x, y, x - 0.125, y + 0.25, x, y + 0.5, x + 0.125, y + 0.25]);
    }
    for p in data.chunks_exact_mut(2) {
        p[0] *= 8. * sign;
        p[1] *= 8.;
    }
    (data, holes)
}
