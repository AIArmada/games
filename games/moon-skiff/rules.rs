#[derive(Clone, Copy)]
pub struct Position {
    pub ship: u32,
    pub stars: u32,
}

pub struct Course {
    start: Position,
    pub rocks: u32,
    pub par: u32,
}

const fn mask(cells: &[u32]) -> u32 {
    let mut bits = 0;
    let mut i = 0;
    while i < cells.len() {
        bits |= 1 << cells[i];
        i += 1;
    }
    bits
}

const fn course(ship: u32, stars: [u32; 3], rocks: &[u32], par: u32) -> Course {
    Course {
        start: Position {
            ship,
            stars: mask(&stars),
        },
        rocks: mask(rocks),
        par,
    }
}

pub const COURSES: [Course; 5] = [
    course(20, [10, 2, 14], &[11, 17], 3),
    course(22, [5, 1, 8], &[0, 11, 12], 5),
    course(3, [22, 17, 11], &[1, 23, 9, 24], 7),
    course(2, [19, 6, 1], &[17, 3, 12, 24, 8], 9),
    course(20, [22, 4, 14], &[13, 24, 3, 10, 17, 21], 11),
];

impl Position {
    fn glide(mut self, direction: u32, rocks: u32) -> Self {
        loop {
            let next = match direction {
                0 if self.ship >= 5 => self.ship - 5,
                1 if self.ship % 5 < 4 => self.ship + 1,
                2 if self.ship < 20 => self.ship + 5,
                3 if !self.ship.is_multiple_of(5) => self.ship - 1,
                _ => break,
            };
            if rocks & (1 << next) != 0 {
                break;
            }
            self.ship = next;
            self.stars &= !(1 << next);
        }
        self
    }
}

pub struct Voyage {
    pub index: usize,
    pub position: Position,
    pub moves: u32,
    previous: Option<Position>,
}

impl Voyage {
    pub fn new(index: usize) -> Self {
        Self {
            index,
            position: COURSES[index].start,
            moves: 0,
            previous: None,
        }
    }
    pub fn launch(&mut self, direction: u32) {
        if self.position.stars == 0 {
            return;
        }
        let next = self.position.glide(direction, COURSES[self.index].rocks);
        if next.ship != self.position.ship {
            self.previous = Some(self.position);
            self.position = next;
            self.moves = self.moves.saturating_add(1);
        }
    }
    pub fn can_undo(&self) -> bool {
        self.previous.is_some()
    }
    pub fn undo(&mut self) {
        if let Some(previous) = self.previous.take() {
            self.position = previous;
            self.moves -= 1;
        }
    }
    pub fn advance(&mut self) {
        if self.position.stars == 0 && self.index + 1 < COURSES.len() {
            *self = Self::new(self.index + 1);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::{HashSet, VecDeque};
    #[test]
    fn targets_are_shortest_routes() {
        for board in COURSES {
            let mut queue = VecDeque::from([(board.start, 0)]);
            let mut seen = HashSet::new();
            loop {
                let (position, moves) = queue.pop_front().expect("unreachable stars");
                if position.stars == 0 {
                    assert_eq!(moves, board.par);
                    break;
                }
                if seen.insert((position.ship, position.stars)) {
                    for direction in 0..4 {
                        queue.push_back((position.glide(direction, board.rocks), moves + 1));
                    }
                }
            }
        }
    }
    #[test]
    fn blocked_and_invalid_moves_keep_undo_and_progress() {
        let mut game = Voyage::new(0);
        game.advance();
        assert_eq!(game.index, 0);
        game.launch(0);
        game.launch(3);
        game.launch(u32::MAX);
        assert_eq!(game.moves, 1);
        assert_eq!(game.position.ship, 0);
        assert!(game.can_undo());
        game.undo();
        game.undo();
        assert_eq!(game.position.ship, 20);
        assert_eq!(game.position.stars, COURSES[0].start.stars);
        assert_eq!(game.moves, 0);
        for d in [0, 1, 2, 3] {
            game.launch(d);
        }
        assert_eq!(game.moves, COURSES[0].par);
        game.advance();
        assert_eq!(game.index, 1);
        assert!(!game.can_undo());
    }
}
