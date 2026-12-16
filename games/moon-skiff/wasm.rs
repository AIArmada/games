mod rules;
use rules::{COURSES, Voyage};
use std::cell::RefCell;
thread_local! {
 static GAME:RefCell<Voyage>=RefCell::new(Voyage::new(0));
}
#[unsafe(no_mangle)]
pub extern "C" fn reset() {
    GAME.with_borrow_mut(|g| *g = Voyage::new(0));
}
#[unsafe(no_mangle)]
pub extern "C" fn launch(direction: u32) {
    GAME.with_borrow_mut(|g| g.launch(direction));
}
#[unsafe(no_mangle)]
pub extern "C" fn undo() {
    GAME.with_borrow_mut(Voyage::undo);
}
#[unsafe(no_mangle)]
pub extern "C" fn advance() {
    GAME.with_borrow_mut(Voyage::advance);
}
#[unsafe(no_mangle)]
pub extern "C" fn course() -> u32 {
    GAME.with_borrow(|g| g.index as u32 + 1)
}
#[unsafe(no_mangle)]
pub extern "C" fn courses() -> u32 {
    COURSES.len() as u32
}
#[unsafe(no_mangle)]
pub extern "C" fn par() -> u32 {
    GAME.with_borrow(|g| COURSES[g.index].par)
}
#[unsafe(no_mangle)]
pub extern "C" fn rocks() -> u32 {
    GAME.with_borrow(|g| COURSES[g.index].rocks)
}
#[unsafe(no_mangle)]
pub extern "C" fn stars() -> u32 {
    GAME.with_borrow(|g| g.position.stars)
}
#[unsafe(no_mangle)]
pub extern "C" fn ship() -> u32 {
    GAME.with_borrow(|g| g.position.ship)
}
#[unsafe(no_mangle)]
pub extern "C" fn moves() -> u32 {
    GAME.with_borrow(|g| g.moves)
}
#[unsafe(no_mangle)]
pub extern "C" fn can_undo() -> u32 {
    GAME.with_borrow(|g| g.can_undo() as u32)
}
#[unsafe(no_mangle)]
pub extern "C" fn restart() {
    GAME.with_borrow_mut(|g| *g = Voyage::new(g.index));
}
