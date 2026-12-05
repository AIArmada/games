mod rules;

use std::cell::RefCell;

use rules::Puzzle;

thread_local! {
    static PUZZLE: RefCell<Puzzle> = RefCell::new(Puzzle::new(1, 0));
}

#[unsafe(no_mangle)]
pub extern "C" fn reset(seed: u32, difficulty: u32) {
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
