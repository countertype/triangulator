use crate::{order, planar::SMALL};

/// Check each sorter against an independent stable permutation. Exercise
/// partial SIMD blocks, nonadjacent duplicates and runs filling the whole row
#[test]
fn packed_ranks() {
    let mut seed = 1u32;
    let mut random = || {
        seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
        seed
    };
    let (mut keys, mut spare) = (vec![], vec![]);
    for n in (1..=SMALL).chain([129, 257, 1024, 3]) {
        for range in [1, 2, 17, 32767] {
            let pts: Vec<_> = (0..n).map(|_| [(random() % range) as f64, (random() % range) as f64]).collect();
            let mut indices: Vec<_> = (0..n).collect();
            indices.sort_by_key(|&v| (pts[v][1] as i32, pts[v][0] as i32));
            let mut want = vec![0; n];
            for (i, &v) in indices.iter().enumerate() {
                let same = i + 1 < n && pts[v] == pts[indices[i + 1]];
                want[v] = 2 * i as u32 + same as u32;
            }
            let mut rank = vec![u32::MAX; n];
            let mut perm = vec![0; n];
            order::by_height(&pts, n, 0., (range - 1) as f64, &mut perm, &mut rank);
            assert_eq!(rank, want);
            rank.fill(u32::MAX);
            let extent = (range - 1) as f64;
            assert!(order::by_bytes(&pts, n, [0.; 2], extent, extent, &mut keys, &mut spare, &mut rank));
            assert_eq!(rank, want);
            if n > SMALL {
                continue;
            }

            let mut packed = vec![i32::MAX; n + 16];
            let mut xs = vec![f32::INFINITY; n + 8];
            let mut ys = xs.clone();
            for (v, &[x, y]) in pts.iter().enumerate() {
                packed[v] = ((y as i32) << 16) | x as i32;
                xs[v] = x as f32 * 0.5;
                ys[v] = y as f32 * 0.5;
            }
            rank.fill(u32::MAX);
            order::by_counting_keys(&packed, n, &mut rank);
            assert_eq!(rank, want);
            rank.fill(u32::MAX);
            order::by_counting_rows(&xs, &ys, n, &mut rank);
            assert_eq!(rank, want);
            rank.fill(u32::MAX);
            if n <= order::POINTS {
                order::by_counting_points(&pts, n, &mut rank);
            } else {
                order::by_prefix(&pts, n, &mut perm, &mut rank);
            }
            assert_eq!(rank, want);
        }
    }
}

#[test]
fn crowded_height_bins() {
    // Descending x forces the move limit. Include ties and extreme finite heights
    let n = 513;
    let (mut perm, mut rank) = (vec![0; n], vec![0; n]);
    for height in [0., f64::from_bits(1), 0.125, f64::MAX] {
        let mut pts: Vec<_> = (0..n).rev().map(|i| [(i / 2) as f64, 0.5 * height]).collect();
        pts[0][1] = -height;
        pts[1][1] = height;
        let mut expected: Vec<u32> = (0..n as u32).collect();
        expected.sort_by(|&a, &b| {
            let [x, y] = pts[a as usize];
            let [u, v] = pts[b as usize];
            [y, x].partial_cmp(&[v, u]).unwrap()
        });
        order::by_height(&pts, n, -height, height, &mut perm, &mut rank);
        assert_eq!(perm, expected);
    }
}

#[test]
fn height_prefixes_preserve_full_precision_order() {
    let tiny = f64::from_bits(1);
    let heights = [
        -0., 0., tiny, -tiny, 1., 1. + f64::EPSILON, -1., -1. - f64::EPSILON,
        1e50, -1e50, f64::MAX, -f64::MAX,
    ];
    let pts: Vec<_> = (0..SMALL).map(|i| [(i % 7) as f64, heights[i % heights.len()]]).collect();
    let mut expected: Vec<_> = (0..SMALL as u32).collect();
    expected.sort_by(|&a, &b| {
        let [x, y] = pts[a as usize];
        let [u, v] = pts[b as usize];
        [y, x].partial_cmp(&[v, u]).unwrap()
    });
    let (mut perm, mut rank) = (vec![0; SMALL], vec![0; SMALL]);
    order::by_prefix(&pts, SMALL, &mut perm, &mut rank);
    assert_eq!(perm, expected);
    for (i, &v) in perm.iter().enumerate() {
        let same = i + 1 < SMALL && pts[v as usize] == pts[perm[i + 1] as usize];
        assert_eq!(rank[v as usize], 2 * i as u32 + same as u32);
    }
}

#[test]
fn radix_pass_boundaries() {
    let (mut keys, mut spare) = (vec![], vec![]);
    // Exercise every possible width of the final byte, including a
    // duplicate in its highest bucket and a key with no significant bits
    for width in 0..=32 {
        let high = ((1u64 << width) - 1) as f64;
        let pts = [[0., high], [0., 0.], [0., high]];
        let mut rank = [0; 3];
        assert!(order::by_bytes(&pts, 3, [0.; 2], 0., high, &mut keys, &mut spare, &mut rank));
        assert_eq!(rank, if width == 0 { [1, 3, 4] } else { [3, 0, 4] });
    }
}
