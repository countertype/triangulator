//! Reading the polygon files that ../fixtures/export-cases.mjs writes

pub struct Polygon {
    pub data: Vec<f64>,
    pub holes: Vec<u32>,
    pub evenodd: f64,
    pub nonzero: f64,
}

pub fn read(path: &str) -> Vec<Polygon> {
    let bytes = std::fs::read(path).unwrap_or_else(|_| panic!("{path} not found: run `node ../fixtures/export-cases.mjs` first"));
    let u32_at = |at: usize| u32::from_le_bytes(bytes[at..at + 4].try_into().unwrap());
    let f64_at = |at: usize| f64::from_le_bytes(bytes[at..at + 8].try_into().unwrap());
    let mut polygons = Vec::new();
    let mut at = 0;
    while at < bytes.len() {
        let (n, h) = (u32_at(at) as usize, u32_at(at + 4) as usize);
        let (evenodd, nonzero) = (f64_at(at + 8), f64_at(at + 16));
        at += 24;
        let holes = (0..h).map(|i| u32_at(at + 4 * i)).collect();
        at += 4 * h;
        let data = (0..2 * n).map(|i| f64_at(at + 8 * i)).collect();
        at += 16 * n;
        polygons.push(Polygon { data, holes, evenodd, nonzero });
    }
    polygons
}

/// the area of the triangles, with the added vertices after the input's
pub fn area(data: &[f64], added: &[f64], triangles: &[u32]) -> f64 {
    let n = data.len() / 2;
    let point = |i: u32| {
        let i = i as usize;
        if i < n { (data[2 * i], data[2 * i + 1]) } else { (added[2 * (i - n)], added[2 * (i - n) + 1]) }
    };
    triangles
        .chunks_exact(3)
        .map(|t| {
            let ((ax, ay), (bx, by), (cx, cy)) = (point(t[0]), point(t[1]), point(t[2]));
            ((bx - ax) * (cy - ay) - (by - ay) * (cx - ax)).abs() / 2.0
        })
        .sum()
}
