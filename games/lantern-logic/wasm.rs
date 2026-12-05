mod rules;

use std::cell::RefCell;

use rules::{COUNT, Round};

thread_local! {
    static ROUND: RefCell<Round> = RefCell::new(Round::new(0));
}

#[unsafe(no_mangle)]
pub extern "C" fn reset(seed: u32) {
    ROUND.with(|round| *round.borrow_mut() = Round::new(seed));
}

#[unsafe(no_mangle)]
pub extern "C" fn count() -> u32 {
    COUNT as u32
}

#[unsafe(no_mangle)]
pub extern "C" fn lit(index: u32) -> u32 {
    ROUND.with(|round| u32::from(round.borrow().lit(index as usize)))
}

#[unsafe(no_mangle)]
pub extern "C" fn toggle(index: u32) -> u32 {
    ROUND.with(|round| u32::from(round.borrow_mut().toggle(index as usize)))
}

#[unsafe(no_mangle)]
pub extern "C" fn moves() -> u32 {
    ROUND.with(|round| round.borrow().moves())
}

#[unsafe(no_mangle)]
pub extern "C" fn finished() -> u32 {
    ROUND.with(|round| u32::from(round.borrow().finished()))
}
