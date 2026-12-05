mod rules;

use std::cell::RefCell;

use rules::{Checkpoint, Puzzle};

thread_local! {
    static PUZZLE: RefCell<Puzzle> = RefCell::new(Puzzle::new(1, 0));
    static CHECKPOINT: RefCell<Option<Checkpoint>> = const { RefCell::new(None) };
}

#[unsafe(no_mangle)]
pub extern "C" fn reset(seed: u32, difficulty: u32) {
    CHECKPOINT.with(|checkpoint| *checkpoint.borrow_mut() = None);
    PUZZLE.with(|round| *round.borrow_mut() = Puzzle::new(seed, difficulty));
}

#[unsafe(no_mangle)]
pub extern "C" fn value(index: u32) -> u32 {
    PUZZLE.with(|round| round.borrow().value(index as usize))
}

#[unsafe(no_mangle)]
pub extern "C" fn given(index: u32) -> u32 {
    PUZZLE.with(|round| u32::from(round.borrow().given(index as usize)))
}

#[unsafe(no_mangle)]
pub extern "C" fn notes(index: u32) -> u32 {
    PUZZLE.with(|round| round.borrow().notes(index as usize))
}

#[unsafe(no_mangle)]
pub extern "C" fn conflict(index: u32) -> u32 {
    PUZZLE.with(|round| u32::from(round.borrow().conflict(index as usize)))
}

#[unsafe(no_mangle)]
pub extern "C" fn incorrect(index: u32) -> u32 {
    PUZZLE.with(|round| u32::from(round.borrow().incorrect(index as usize)))
}

#[unsafe(no_mangle)]
pub extern "C" fn filled() -> u32 {
    PUZZLE.with(|round| round.borrow().filled())
}

#[unsafe(no_mangle)]
pub extern "C" fn finished() -> u32 {
    PUZZLE.with(|round| u32::from(round.borrow().finished()))
}

#[unsafe(no_mangle)]
pub extern "C" fn hints() -> u32 {
    PUZZLE.with(|round| round.borrow().hints())
}

#[unsafe(no_mangle)]
pub extern "C" fn can_undo() -> u32 {
    PUZZLE.with(|round| u32::from(round.borrow().can_undo()))
}

#[unsafe(no_mangle)]
pub extern "C" fn place(index: u32, value: u32) -> u32 {
    PUZZLE.with(|round| u32::from(round.borrow_mut().place(index as usize, value)))
}

#[unsafe(no_mangle)]
pub extern "C" fn pencil(index: u32, value: u32) -> u32 {
    PUZZLE.with(|round| u32::from(round.borrow_mut().pencil(index as usize, value)))
}

#[unsafe(no_mangle)]
pub extern "C" fn undo() -> u32 {
    PUZZLE.with(|round| round.borrow_mut().undo())
}

#[unsafe(no_mangle)]
pub extern "C" fn hint(index: u32) -> u32 {
    PUZZLE.with(|round| u32::from(round.borrow_mut().hint(index as usize)))
}

#[unsafe(no_mangle)]
pub extern "C" fn restore_begin(seed: u32, difficulty: u32, hints: u32) -> u32 {
    CHECKPOINT.with(|checkpoint| {
        let mut checkpoint = checkpoint.borrow_mut();
        *checkpoint = Checkpoint::new(seed, difficulty, hints);
        u32::from(checkpoint.is_some())
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn restore_cell(value: u32, notes: u32) -> u32 {
    CHECKPOINT.with(|checkpoint| {
        u32::from(
            checkpoint
                .borrow_mut()
                .as_mut()
                .is_some_and(|state| state.push(value, notes)),
        )
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn restore_commit() -> u32 {
    let puzzle = CHECKPOINT.with(|checkpoint| checkpoint.borrow_mut().take().and_then(Checkpoint::finish));
    if let Some(puzzle) = puzzle {
        PUZZLE.with(|round| *round.borrow_mut() = puzzle);
        1
    } else {
        0
    }
}
