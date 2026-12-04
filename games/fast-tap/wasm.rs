mod rules;

use std::cell::RefCell;

use rules::{DURATION_MS, Round};

thread_local! {
    static ROUND: RefCell<Round> = RefCell::new(Round::default());
}

#[unsafe(no_mangle)]
pub extern "C" fn duration_ms() -> u32 {
    DURATION_MS
}

#[unsafe(no_mangle)]
pub extern "C" fn reset() {
    ROUND.with(|round| *round.borrow_mut() = Round::default());
}

#[unsafe(no_mangle)]
pub extern "C" fn tap(elapsed_ms: u32) -> u32 {
    ROUND.with(|round| round.borrow_mut().tap(elapsed_ms))
}

#[unsafe(no_mangle)]
pub extern "C" fn score() -> u32 {
    ROUND.with(|round| round.borrow().score())
}
