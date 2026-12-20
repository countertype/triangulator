//! Single-threaded WASM interface. Each instance owns one reusable triangulator
//! and its buffers. JavaScript writes the inputs between calls and copies the
//! result before any of the buffers can move again

use std::cell::RefCell;
use triangulator::{Rule, Triangulator};

#[derive(Default)]
struct Workspace {
    engine: Triangulator,
    coordinates: Vec<f64>,
    holes: Vec<u32>,
    indices: Vec<u32>,
    added: Vec<f64>,
    // Input addresses, then output address and length pairs in elements
    layout: [u32; 6],
}

thread_local! {
    static WORK: RefCell<Option<Workspace>> = const { RefCell::new(None) };
}

/// Reserve the input buffers and return the address of the layout
#[no_mangle]
pub extern "C" fn prepare(coordinates: usize, holes: usize) -> *const u32 {
    WORK.with(|cell| {
        let Ok(mut state) = cell.try_borrow_mut() else { return std::ptr::null() };
        let w = state.get_or_insert_with(Workspace::default);
        if coordinates > w.coordinates.len() {
            w.coordinates.resize(coordinates, 0.);
        }
        if holes > w.holes.len() {
            w.holes.resize(holes, 0);
        }
        w.layout[0] = w.coordinates.as_mut_ptr() as u32;
        w.layout[1] = w.holes.as_mut_ptr() as u32;
        w.layout.as_ptr()
    })
}

/// Zero indicates a declined input. Output lengths count indices and xy coordinates
#[no_mangle]
pub extern "C" fn run(coordinates: usize, holes: usize, dim: usize, even_odd: bool) -> bool {
    WORK.with(|cell| {
        let Ok(mut state) = cell.try_borrow_mut() else { return false };
        let Some(w) = state.as_mut() else { return false };
        let Some(data) = w.coordinates.get(..coordinates) else { return false };
        let Some(starts) = w.holes.get(..holes) else { return false };
        let rule = if even_odd { Rule::EvenOdd } else { Rule::NonZero };
        if !w.engine.triangulate(data, starts, dim, rule, &mut w.indices, &mut w.added) {
            return false;
        }
        w.layout[2] = w.indices.as_ptr() as u32;
        w.layout[3] = w.indices.len() as u32;
        w.layout[4] = w.added.as_ptr() as u32;
        w.layout[5] = w.added.len() as u32;
        true
    })
}
