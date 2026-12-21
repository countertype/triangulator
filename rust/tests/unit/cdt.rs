use super::{Links, BOUNDARY};

#[test]
fn a_third_face_cannot_claim_an_already_paired_edge() {
    let pts = [[0., 0.], [4., 0.], [2., 1.], [2., -1.], [3., 2.]];
    let mut links = Links::default();
    // The first two faces pair 0–1 before the third repeats 0→1
    let mut invalid = [0, 1, 2, 1, 0, 3, 0, 1, 4];
    assert!(!links.rebuild(&pts, &mut invalid));

    let mut valid = [0, 1, 2, 1, 0, 3];
    assert!(links.rebuild(&pts, &mut valid));
    // The shorter diagonal between 2 and 3 must now be the only interior edge
    for (i, &j) in links.twin.iter().enumerate() {
        if j == BOUNDARY {
            continue;
        }
        assert_eq!(links.twin[j as usize], i as u32);
        assert_eq!(valid[i], valid[super::next(j as usize)]);
        assert!(matches!(valid[i], 2 | 3));
    }
    assert_eq!(links.twin.iter().filter(|&&j| j != BOUNDARY).count(), 2);
}

#[test]
fn split_can_be_consumed_in_either_order() {
    let mut links = Links::default();
    for (a, b) in [(0, 4), (4, 0)] {
        links.begin(4, 8, true);
        let tag = links.split();
        links.attach(tag, a);
        assert!(links.stack.is_empty());
        links.attach(tag, b);
        assert_eq!(links.stack, [a]);
        assert_eq!(links.twin[a as usize], b);
        assert_eq!(links.twin[b as usize], a);
    }
}
