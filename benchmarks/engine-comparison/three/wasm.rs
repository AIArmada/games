#[path = "../rules.rs"]
mod rules;

use rules::{Challenge, TARGETS};
use std::cell::RefCell;

thread_local! {
    static ROUND: RefCell<Challenge> = RefCell::new(Challenge::default());
}

#[unsafe(no_mangle)]
pub extern "C" fn reset() {
    ROUND.with(|round| *round.borrow_mut() = Challenge::default());
}

#[unsafe(no_mangle)]
pub extern "C" fn advance(x: f32, z: f32, seconds: f32) {
    ROUND.with(|round| round.borrow_mut().advance(x, z, seconds));
}

#[unsafe(no_mangle)]
pub extern "C" fn x() -> f32 {
    ROUND.with(|round| round.borrow().x)
}

#[unsafe(no_mangle)]
pub extern "C" fn z() -> f32 {
    ROUND.with(|round| round.borrow().z)
}

#[unsafe(no_mangle)]
pub extern "C" fn collected() -> u32 {
    ROUND.with(|round| u32::from(round.borrow().collected))
}

#[unsafe(no_mangle)]
pub extern "C" fn count() -> u32 {
    ROUND.with(|round| round.borrow().count())
}

#[unsafe(no_mangle)]
pub extern "C" fn target_count() -> u32 {
    TARGETS.len() as u32
}

#[unsafe(no_mangle)]
pub extern "C" fn target_x(index: u32) -> f32 {
    TARGETS.get(index as usize).map_or(f32::NAN, |target| target.0)
}

#[unsafe(no_mangle)]
pub extern "C" fn target_z(index: u32) -> f32 {
    TARGETS.get(index as usize).map_or(f32::NAN, |target| target.1)
}
