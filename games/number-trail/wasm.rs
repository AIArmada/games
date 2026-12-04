mod rules;

use std::cell::RefCell;

use rules::{Round, TILE_COUNT};

thread_local! {
    static ROUND: RefCell<Round> = RefCell::new(Round::new(0));
}

#[unsafe(no_mangle)]
pub extern "C" fn reset(seed: u32) {
    ROUND.with(|round| *round.borrow_mut() = Round::new(seed));
}

#[unsafe(no_mangle)]
pub extern "C" fn count() -> u32 {
    TILE_COUNT as u32
}

#[unsafe(no_mangle)]
pub extern "C" fn number_at(index: u32) -> u32 {
    ROUND.with(|round| round.borrow().number_at(index as usize))
}

#[unsafe(no_mangle)]
pub extern "C" fn select(index: u32) -> u32 {
    ROUND.with(|round| round.borrow_mut().select(index as usize))
}

#[unsafe(no_mangle)]
pub extern "C" fn next_number() -> u32 {
    ROUND.with(|round| round.borrow().next_number())
}

#[unsafe(no_mangle)]
pub extern "C" fn mistakes() -> u32 {
    ROUND.with(|round| round.borrow().mistakes())
}

#[unsafe(no_mangle)]
pub extern "C" fn finished() -> u32 {
    ROUND.with(|round| u32::from(round.borrow().finished()))
}
