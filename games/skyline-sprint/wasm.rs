mod rules;

use rules::{DURATION, GATES, HAZARDS, LENGTH, Race, rival_distance as ai_distance, rival_lateral as ai_lateral};
use std::cell::RefCell;

thread_local! {
    static RACE: RefCell<Race> = RefCell::new(Race::default());
}

#[unsafe(no_mangle)]
pub extern "C" fn reset() {
    RACE.with(|race| *race.borrow_mut() = Race::default());
}

#[unsafe(no_mangle)]
pub extern "C" fn advance(steer: f32, brake: u32, boost: u32, dt: f32) {
    RACE.with(|race| race.borrow_mut().advance(steer, brake != 0, boost != 0, dt));
}

#[unsafe(no_mangle)]
pub extern "C" fn distance() -> f32 {
    RACE.with(|race| {
        let race = race.borrow();
        race.distance
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn lateral() -> f32 {
    RACE.with(|race| {
        let race = race.borrow();
        race.lateral
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn speed() -> f32 {
    RACE.with(|race| {
        let race = race.borrow();
        race.speed
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn energy() -> f32 {
    RACE.with(|race| {
        let race = race.borrow();
        race.energy
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn elapsed() -> f32 {
    RACE.with(|race| {
        let race = race.borrow();
        race.elapsed
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn gates() -> u32 {
    RACE.with(|race| {
        let race = race.borrow();
        race.gates
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn hits() -> u32 {
    RACE.with(|race| {
        let race = race.borrow();
        race.hits
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn boosting() -> u32 {
    RACE.with(|race| {
        let race = race.borrow();
        u32::from(race.boosting)
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn position() -> u32 {
    RACE.with(|race| {
        let race = race.borrow();
        race.position()
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn finished() -> u32 {
    RACE.with(|race| {
        let race = race.borrow();
        u32::from(race.finished())
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn completed() -> u32 {
    RACE.with(|race| {
        let race = race.borrow();
        u32::from(race.completed())
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn split_winner(
    first_distance: f32,
    first_elapsed: f32,
    second_distance: f32,
    second_elapsed: f32,
) -> u32 {
    rules::split_winner(first_distance, first_elapsed, second_distance, second_elapsed)
}

#[unsafe(no_mangle)]
pub extern "C" fn length() -> f32 {
    LENGTH
}

#[unsafe(no_mangle)]
pub extern "C" fn duration() -> f32 {
    DURATION
}

#[unsafe(no_mangle)]
pub extern "C" fn gate_count() -> u32 {
    GATES.len() as u32
}

#[unsafe(no_mangle)]
pub extern "C" fn gate_distance(index: u32) -> f32 {
    GATES.get(index as usize).map_or(f32::NAN, |item| item.0)
}

#[unsafe(no_mangle)]
pub extern "C" fn gate_lane(index: u32) -> f32 {
    GATES.get(index as usize).map_or(f32::NAN, |item| item.1)
}

#[unsafe(no_mangle)]
pub extern "C" fn hazard_count() -> u32 {
    HAZARDS.len() as u32
}

#[unsafe(no_mangle)]
pub extern "C" fn hazard_distance(index: u32) -> f32 {
    HAZARDS.get(index as usize).map_or(f32::NAN, |item| item.0)
}

#[unsafe(no_mangle)]
pub extern "C" fn hazard_lane(index: u32) -> f32 {
    HAZARDS.get(index as usize).map_or(f32::NAN, |item| item.1)
}

#[unsafe(no_mangle)]
pub extern "C" fn rival_distance(index: u32) -> f32 {
    RACE.with(|race| ai_distance(index as usize, race.borrow().elapsed))
}

#[unsafe(no_mangle)]
pub extern "C" fn rival_lateral(index: u32) -> f32 {
    RACE.with(|race| ai_lateral(index as usize, race.borrow().elapsed))
}
