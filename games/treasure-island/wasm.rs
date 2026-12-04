mod rules;

use rules::{DURATION, OBSTACLES, Round, TARGETS};
use std::cell::RefCell;

thread_local! {
    static ROUND: RefCell<Round> = RefCell::new(Round::default());
}

#[unsafe(no_mangle)]
pub extern "C" fn reset() {
    ROUND.with(|round| *round.borrow_mut() = Round::default());
}

#[unsafe(no_mangle)]
pub extern "C" fn advance(x: f32, z: f32, dt: f32) {
    ROUND.with(|round| round.borrow_mut().advance(x, z, dt));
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
    ROUND.with(|round| round.borrow().collected)
}

#[unsafe(no_mangle)]
pub extern "C" fn count() -> u32 {
    ROUND.with(|round| round.borrow().collected.count_ones())
}

#[unsafe(no_mangle)]
pub extern "C" fn seconds_left() -> u32 {
    ROUND.with(|round| (DURATION - round.borrow().elapsed).ceil() as u32)
}

#[unsafe(no_mangle)]
pub extern "C" fn won() -> u32 {
    ROUND.with(|round| u32::from(round.borrow().won()))
}

#[unsafe(no_mangle)]
pub extern "C" fn finished() -> u32 {
    ROUND.with(|round| u32::from(round.borrow().finished()))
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

#[unsafe(no_mangle)]
pub extern "C" fn obstacle_count() -> u32 {
    OBSTACLES.len() as u32
}

#[unsafe(no_mangle)]
pub extern "C" fn obstacle_x(index: u32) -> f32 {
    OBSTACLES.get(index as usize).map_or(f32::NAN, |obstacle| obstacle.0)
}

#[unsafe(no_mangle)]
pub extern "C" fn obstacle_z(index: u32) -> f32 {
    OBSTACLES.get(index as usize).map_or(f32::NAN, |obstacle| obstacle.1)
}

#[unsafe(no_mangle)]
pub extern "C" fn obstacle_radius(index: u32) -> f32 {
    OBSTACLES.get(index as usize).map_or(f32::NAN, |obstacle| obstacle.2)
}
