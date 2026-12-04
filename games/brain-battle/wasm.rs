mod rules;

use rules::{ROUND_LENGTH, Round};
use std::cell::RefCell;

thread_local! {
    static ROUND: RefCell<Round> = RefCell::new(Round::new(0));
}

#[unsafe(no_mangle)]
pub extern "C" fn reset(seed: u32) {
    ROUND.with(|round| *round.borrow_mut() = Round::new(seed));
}

#[unsafe(no_mangle)]
pub extern "C" fn question() -> u32 {
    ROUND.with(|round| round.borrow().question())
}

#[unsafe(no_mangle)]
pub extern "C" fn answer(option: u32) -> u32 {
    ROUND.with(|round| round.borrow_mut().answer(option))
}

#[unsafe(no_mangle)]
pub extern "C" fn next() -> u32 {
    ROUND.with(|round| u32::from(round.borrow_mut().next()))
}

#[unsafe(no_mangle)]
pub extern "C" fn score() -> u32 {
    ROUND.with(|round| round.borrow().score())
}

#[unsafe(no_mangle)]
pub extern "C" fn position() -> u32 {
    ROUND.with(|round| round.borrow().position())
}

#[unsafe(no_mangle)]
pub extern "C" fn finished() -> u32 {
    ROUND.with(|round| u32::from(round.borrow().finished()))
}

#[unsafe(no_mangle)]
pub extern "C" fn total() -> u32 {
    ROUND_LENGTH as u32
}
