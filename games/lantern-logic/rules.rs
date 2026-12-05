pub const COUNT: usize = 16;

pub struct Round {
    lights: u16,
    moves: u32,
}

fn mask(index: usize) -> u16 {
    if index >= COUNT {
        return 0;
    }
    let mut result = 1 << index;
    if !index.is_multiple_of(4) {
        result |= 1 << (index - 1);
    }
    if index % 4 < 3 {
        result |= 1 << (index + 1);
    }
    if index >= 4 {
        result |= 1 << (index - 4);
    }
    if index < 12 {
        result |= 1 << (index + 4);
    }
    result
}

fn scramble(seed: u32) -> u16 {
    let mut random = seed;
    let mut lights = 0;
    for _ in 0..8 {
        random = random.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        lights ^= mask((random >> 16) as usize % COUNT);
    }
    if lights == 0 { mask(5) } else { lights }
}

impl Round {
    pub fn new(seed: u32) -> Self {
        Self {
            lights: scramble(seed),
            moves: 0,
        }
    }

    pub fn lit(&self, index: usize) -> bool {
        index < COUNT && self.lights & (1 << index) != 0
    }

    pub fn toggle(&mut self, index: usize) -> bool {
        if index >= COUNT || self.finished() {
            return false;
        }
        self.lights ^= mask(index);
        self.moves = self.moves.saturating_add(1);
        true
    }

    pub fn moves(&self) -> u32 {
        self.moves
    }

    pub fn finished(&self) -> bool {
        self.lights == 0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn masks_do_not_wrap_and_toggle_is_reversible() {
        assert_eq!(mask(0), 0b0000_0000_0001_0011);
        assert_eq!(mask(3), 0b0000_0000_1000_1100);
        assert_eq!(mask(5), 0b0000_0010_0111_0010);
        assert_eq!(mask(16), 0);
        let mut round = Round::new(42);
        let before = round.lights;
        assert!(!round.toggle(16));
        assert_eq!(round.moves(), 0);
        assert!(round.toggle(0));
        assert!(round.toggle(0));
        assert_eq!(round.lights, before);
        assert_eq!(round.moves(), 2);
    }

    #[test]
    fn seeded_boards_are_nonempty_and_solvable() {
        for seed in 0..128 {
            let mut round = Round::new(seed);
            let initial = round.lights;
            assert_ne!(initial, 0);
            assert_eq!(initial, Round::new(seed).lights);
            assert!(!round.lit(COUNT));
            let mut random = seed;
            let mut steps = Vec::new();
            let mut generated = 0;
            for _ in 0..8 {
                random = random.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                let index = (random >> 16) as usize % COUNT;
                generated ^= mask(index);
                steps.push(index);
            }
            if generated == 0 {
                steps = vec![5];
            }
            for index in steps {
                if !round.finished() {
                    assert!(round.toggle(index));
                }
            }
            assert!(round.finished());
            let moves = round.moves();
            assert!(!round.toggle(0));
            assert_eq!(round.moves(), moves);
        }
    }
}
