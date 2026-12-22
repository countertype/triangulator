//! Unfinished boundaries, ordered left to right. Both sweeps use inclusive
//! endpoints and split at the most recently inserted vertex. Small planar
//! chains use consecutive slots instead of storing links.

#[derive(Clone, Copy, Default)]
pub(crate) struct Region {
    pub lo: u32,
    pub hi: u32,
    pub last: u32,
}

#[derive(Clone, Copy, Default)]
pub(crate) struct Node<T> {
    pub vertex: T,
    pub prev: u32,
    pub next: u32,
}

impl Region {
    pub fn single(slot: u32) -> Self {
        Self { lo: slot, hi: slot, last: slot }
    }

    // Transfer the suffix to a new chain. Only the pivot belongs to both.
    pub fn split_at<T: Copy>(&mut self, nodes: &mut [Node<T>], slot: u32) -> Self {
        let pivot = nodes[self.last as usize];
        nodes[slot as usize].vertex = pivot.vertex;
        let mut child = Self::single(slot);
        if self.last != self.hi {
            nodes[child.lo as usize].next = pivot.next;
            nodes[pivot.next as usize].prev = child.lo;
            child.hi = self.hi;
            self.hi = self.last;
        }
        child
    }

    // Both chains have just received the meeting point. Keep the left copy.
    pub fn join<T>(&mut self, nodes: &mut [Node<T>], other: Self) {
        debug_assert_ne!(other.lo, other.hi);
        let next = nodes[other.lo as usize].next;
        nodes[self.hi as usize].next = next;
        nodes[next as usize].prev = self.hi;
        self.last = self.hi;
        self.hi = other.hi;
    }

    // Only links pointing into the chain are live. The caller has already
    // walked inward from the old endpoint to the last surviving node.
    #[inline(always)]
    pub fn link<T>(&mut self, nodes: &mut [Node<T>], at: u32, right: bool, slot: u32, vertex: T) {
        nodes[slot as usize] = Node { vertex, prev: at, next: at };
        self.last = slot;
        if right {
            nodes[at as usize].next = slot;
            self.hi = slot;
        } else {
            nodes[at as usize].prev = slot;
            self.lo = slot;
        }
    }
}
