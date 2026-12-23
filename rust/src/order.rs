//! Putting the vertices of a polygon in sweep order: by y, then by x. Several ways, for how many there
//! are and what their coordinates are like; the sweep picks one
//!
//! Each path returns the same packed ranks in input order. The upper bits are
//! the position in stable (y, x) order. Bit zero says the next position has
//! the same coordinates. Comparing packed ranks still gives the correct order

/// Each unequal pair contributes one to the sum of the ranks. Equal pairs
/// contribute zero, so equality with n choose 2 proves every rank is unique
#[inline(always)]
fn finish_counts(sum: u32, rank: &mut [u32]) {
    let n = rank.len() as u32;
    debug_assert!((1..=crate::planar::SMALL).contains(&rank.len()));
    if sum * 2 != n * (n - 1) {
        resolve_ties(rank);
    }
}

/// Place tied vertices into consecutive slots in input order. Each rank is the start of
/// a disjoint run, so no comparisons or sorting are needed here
#[inline(never)]
fn resolve_ties(rank: &mut [u32]) {
    const { assert!(crate::planar::SMALL <= u8::MAX as usize) };
    let mut last = [u8::MAX; crate::planar::SMALL];
    for v in 0..rank.len() {
        let slot = &mut last[(rank[v] >> 1) as usize];
        if *slot != u8::MAX {
            let prev = *slot as usize;
            rank[v] = rank[prev] + 2;
            rank[prev] |= 1;
        }
        *slot = v as u8;
    }
}

/// By counting over a row of one number for each vertex, the less the earlier the vertex comes. The row is
/// filled up after the n vertices, to a whole number of sixteens, with numbers greater than any
#[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
#[inline(always)]
pub(crate) fn by_counting_keys(keys: &[i32], n: usize, rank: &mut [u32]) {
    use core::arch::wasm32::{i32x4_lt, i32x4_shl, i32x4_splat, i32x4_sub, v128, v128_load, v128_store};
    let m = (n + 15) & !15;
    let (blocks, _) = keys[..m].as_chunks::<16>();
    let (ranks, _) = rank[..m].as_chunks_mut::<16>();
    // Hold sixteen counts in registers and compare them with each key in
    // turn. The compiler would instead sum across a vector for every vertex
    for (block, ranks) in blocks.iter().zip(ranks) {
        // SAFETY: each load and store covers four of the sixteen lanes
        let lanes: [v128; 4] = std::array::from_fn(|i| unsafe { v128_load(block.as_ptr().add(4 * i).cast()) });
        let mut before = [i32x4_splat(0); 4];
        for &key in &keys[..n] {
            let key = i32x4_splat(key);
            for i in 0..4 {
                before[i] = i32x4_sub(before[i], i32x4_lt(key, lanes[i]));
            }
        }
        for i in 0..4 {
            unsafe { v128_store(ranks.as_mut_ptr().add(4 * i).cast(), i32x4_shl(before[i], 1)) };
        }
    }
    let sum = rank[..n].iter().sum::<u32>() / 2;
    finish_counts(sum, &mut rank[..n]);
}

#[cfg(not(all(target_arch = "wasm32", target_feature = "simd128")))]
#[inline(always)]
pub(crate) fn by_counting_keys(keys: &[i32], n: usize, rank: &mut [u32]) {
    let m = (n + 15) & !15;
    let keys = &keys[..m];
    let mut sum = 0;
    for v in 0..n {
        let key = keys[v];
        let mut before = 0u32;
        for &u in keys {
            before += (u < key) as u32;
        }
        sum += before;
        rank[v] = before << 1;
    }
    finish_counts(sum, &mut rank[..n]);
}

/// By counting over a row of x and a row of y as 32-bit floats, filled up after the n vertices, to a whole
/// number of eights, with infinity
#[inline(always)]
pub(crate) fn by_counting_rows(xs: &[f32], ys: &[f32], n: usize, rank: &mut [u32]) {
    let m = (n + 7) & !7;
    count_rows(&xs[..m], &ys[..m], &mut rank[..n]);
}

#[inline(always)]
fn count_rows<T: Copy + PartialOrd>(xs: &[T], ys: &[T], rank: &mut [u32]) {
    let n = rank.len();
    let mut sum = 0;
    for v in 0..n {
        let (x, y) = (xs[v], ys[v]);
        let mut before = 0u32;
        for (&ux, &uy) in xs.iter().zip(ys) {
            before += ((uy < y) | ((uy == y) & (ux < x))) as u32;
        }
        sum += before;
        rank[v] = before << 1;
    }
    finish_counts(sum, rank);
}

/// The most vertices that `by_counting_points` takes
pub(crate) const POINTS: usize = 16;

/// By counting over the coordinates as they are, for up to `POINTS` vertices
#[inline(always)]
pub(crate) fn by_counting_points(pts: &[[f64; 2]], n: usize, rank: &mut [u32]) {
    // (from the x and the y as a row each, which is what lets several be compared at once)
    let (mut xs, mut ys) = ([0.0f64; POINTS], [0.0f64; POINTS]);
    for v in 0..n {
        [xs[v], ys[v]] = pts[v];
    }
    count_rows(&xs[..n], &ys[..n], &mut rank[..n]);
}

/// Rounding heights to f32 preserves their order except for ties. Keep
/// the high 24 bits of a sortable height and use the low byte for the
/// input index, so even an unstable sort keeps equal points in input order
pub(crate) fn by_prefix(pts: &[[f64; 2]], n: usize, order: &mut [u32], rank: &mut [u32]) {
    const { assert!(crate::planar::SMALL <= 256) };
    debug_assert!(n <= crate::planar::SMALL);
    for v in 0..n {
        let y = pts[v][1];
        // Normalize signed zero before dropping precision. Reverse the
        // magnitude ordering for negatives and place positives above them
        let bits = (if y == 0. { 0.0 } else { y as f32 }).to_bits();
        let key = if bits >> 31 != 0 { !bits } else { bits ^ (1 << 31) };
        order[v] = (key & !255) | v as u32;
    }
    order[..n].sort_unstable();
    refine::<true>(pts, &mut order[..n], rank);
}

/// By counting, a byte at a time, for many vertices whose coordinates are whole numbers that fit in 32 bits
/// for y and x together when counted from the corner `min` of the box around them; `wide` and `high` are
/// the size of the box. Returns false, having done nothing, if they don't fit. `keys` and `spare` are room
/// to work in
pub(crate) fn by_bytes(
    pts: &[[f64; 2]],
    n: usize,
    min: [f64; 2],
    wide: f64,
    high: f64,
    keys: &mut Vec<u64>,
    spare: &mut Vec<u64>,
    rank: &mut [u32],
) -> bool {
    // how many bits it takes to tell the x of the vertices apart, and the y
    let bits = |extent: f64| 64 - (extent as u64).leading_zeros();
    if !(wide < 4294967296.0 && high < 4294967296.0 && bits(wide) + bits(high) <= 32) {
        return false;
    }
    // A number is made for each vertex of its y above its x, above the vertex itself. Each pass leaves
    // them in order of the bytes so far, from the lowest. A polygon that is small on the page takes few
    // passes
    let shift = bits(wide);
    let width = shift + bits(high);
    let passes = ((width + 7) / 8) as usize;
    if keys.len() < n {
        keys.resize(n, 0);
        spare.resize(n, 0);
    }
    let mut src = &mut keys[..n];
    let mut dst = &mut spare[..n];
    // Build histograms while packing. Skip the upper bytes on small
    // coordinate ranges to avoid repeatedly updating the same zero bucket
    let mut counts = [[0u32; 256]; 4];
    for (v, (&[x, y], slot)) in pts[..n].iter().zip(&mut *src).enumerate() {
        let key = (((y - min[1]) as u64) << shift) | (x - min[0]) as u64;
        *slot = (key << 32) | v as u64;
        counts[0][key as u8 as usize] += 1;
        counts[1][(key >> 8) as u8 as usize] += 1;
        if passes >= 3 { counts[2][(key >> 16) as u8 as usize] += 1; }
        if passes >= 4 { counts[3][(key >> 24) as u8 as usize] += 1; }
    }
    for (pass, count) in counts[..passes].iter_mut().enumerate() {
        let mut at = 0;
        // Only the low buckets are reachable on a partial final byte
        let remaining = width - (8 * pass) as u32;
        for c in &mut count[..1usize << remaining.min(8)] {
            (*c, at) = (at, at + *c);
        }
        for &key in src.iter() {
            let slot = &mut count[(key >> (32 + 8 * pass)) as u8 as usize];
            dst[*slot as usize] = key;
            *slot += 1;
        }
        std::mem::swap(&mut src, &mut dst);
    }
    for k in 0..n {
        let v = src[k] as u32;
        let tied = k + 1 < n && src[k] >> 32 == src[k + 1] >> 32;
        rank[v as usize] = (k as u32) << 1 | tied as u32;
    }
    true
}

/// Distribute by height before sorting by the original coordinates
pub(crate) fn by_height(pts: &[[f64; 2]], n: usize, min: f64, max: f64, order: &mut [u32], rank: &mut [u32]) {
    let pts = &pts[..n];
    let order = &mut order[..n];
    // Use every rank slot as a height bin before writing the final ranks.
    let counts = &mut rank[..n];
    let last = counts.len() - 1;
    let scale = if max > min { last as f64 / (max - min) } else { 0.0 };
    let row = |y: f64| (((y - min) * scale) as usize).min(last);
    counts.fill(0);
    for &[_, y] in pts {
        counts[row(y)] += 1;
    }
    let mut at = 0;
    for c in counts.iter_mut() {
        (*c, at) = (at, at + *c);
    }
    for (v, &[_, y]) in pts.iter().enumerate() {
        let slot = &mut counts[row(y)];
        order[*slot as usize] = v as u32;
        *slot += 1;
    }
    refine::<false>(pts, order, rank);
}

// Refine the stable coarse order. A packed prefix needs comparisons
// only on ties. Height bins bound insertion work on clustered inputs.
#[inline(always)]
fn refine<const PACKED: bool>(pts: &[[f64; 2]], order: &mut [u32], rank: &mut [u32]) {
    let n = order.len();
    let mut moves = 0;
    let mut previous = 0;
    for i in 0..n {
        let key = order[i];
        let v = if PACKED { key & 255 } else { key };
        if PACKED {
            let tied = key >> 8 == previous;
            previous = key >> 8;
            order[i] = v;
            if !tied { continue; }
        }
        let [x, y] = pts[v as usize];
        let mut j = i;
        while j > 0 {
            let u = order[j - 1];
            let [ux, uy] = pts[u as usize];
            if uy < y || (uy == y && ux <= x) {
                break;
            }
            order[j] = u;
            j -= 1;
        }
        order[j] = v;
        moves += i - j;
        if !PACKED && moves > 4 * n {
            order.sort_unstable_by(|&a, &b| {
                let (pa, pb) = (pts[a as usize], pts[b as usize]);
                pa[1].partial_cmp(&pb[1]).unwrap().then(pa[0].partial_cmp(&pb[0]).unwrap()).then(a.cmp(&b))
            });
            break;
        }
    }
    finish(pts, n, order, rank);
}

/// Convert a stable permutation to the same ranks as counting and radix sort
fn finish(pts: &[[f64; 2]], n: usize, order: &[u32], rank: &mut [u32]) {
    let mut next = [f64::NAN; 2];
    for (k, &v) in order[..n].iter().enumerate().rev() {
        let point = pts[v as usize];
        rank[v as usize] = (k as u32) << 1 | (point == next) as u32;
        next = point;
    }
}
