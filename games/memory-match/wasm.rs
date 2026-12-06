mod rules;

use std::cell::RefCell;

use rules::{CARD_COUNT, PAIR_COUNT, Mode, Round};

thread_local! {
    static ROUND: RefCell<Round> = RefCell::new(Round::new(0, Mode::Solo));
}

#[unsafe(no_mangle)]
pub extern "C" fn reset(seed: u32, players: u32) -> u32 {
    let mode = match players {
        1 => Mode::Solo,
        2 => Mode::LocalTurns,
        _ => return 0,
    };
    ROUND.with(|round| *round.borrow_mut() = Round::new(seed, mode));
    1
}

#[unsafe(no_mangle)]
pub extern "C" fn turn() -> u32 {
    ROUND.with(|round| round.borrow().turn() as u32)
}

#[unsafe(no_mangle)]
pub extern "C" fn score(player: u32) -> u32 {
    ROUND.with(|round| round.borrow().score(player as usize))
}

#[unsafe(no_mangle)]
pub extern "C" fn card_count() -> u32 {
    CARD_COUNT as u32
}

#[unsafe(no_mangle)]
pub extern "C" fn pair_count() -> u32 {
    PAIR_COUNT
}

#[unsafe(no_mangle)]
pub extern "C" fn reveal(index: u32) -> u32 {
    ROUND.with(|round| round.borrow_mut().reveal(index as usize))
}

#[unsafe(no_mangle)]
pub extern "C" fn clear_mismatch() {
    ROUND.with(|round| round.borrow_mut().clear_mismatch());
}

#[unsafe(no_mangle)]
pub extern "C" fn visible(index: u32) -> u32 {
    ROUND.with(|round| round.borrow().visible(index as usize))
}

#[unsafe(no_mangle)]
pub extern "C" fn matched(index: u32) -> u32 {
    ROUND.with(|round| u32::from(round.borrow().is_matched(index as usize)))
}

#[unsafe(no_mangle)]
pub extern "C" fn attempts() -> u32 {
    ROUND.with(|round| round.borrow().attempts())
}

#[unsafe(no_mangle)]
pub extern "C" fn pairs() -> u32 {
    ROUND.with(|round| round.borrow().pairs())
}

#[unsafe(no_mangle)]
pub extern "C" fn has_mismatch() -> u32 {
    ROUND.with(|round| u32::from(round.borrow().has_mismatch()))
}

#[unsafe(no_mangle)]
pub extern "C" fn finished() -> u32 {
    ROUND.with(|round| u32::from(round.borrow().is_finished()))
}
