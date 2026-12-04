pub const TILE_COUNT: usize = 16;

pub struct Round {
    tiles: [u32; TILE_COUNT],
    next: u32,
    mistakes: u32,
}

impl Round {
    pub fn new(seed: u32) -> Self {
        let mut tiles = std::array::from_fn(|index| index as u32 + 1);
        let mut random = seed;
        for index in (1..TILE_COUNT).rev() {
            random = random.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            tiles.swap(index, random as usize % (index + 1));
        }
        Self {
            tiles,
            next: 1,
            mistakes: 0,
        }
    }

    pub fn number_at(&self, index: usize) -> u32 {
        self.tiles.get(index).copied().unwrap_or_default()
    }

    pub fn select(&mut self, index: usize) -> u32 {
        let value = self.number_at(index);
        if self.finished() || value < self.next {
            return 0;
        }
        if value == self.next {
            self.next += 1;
            1
        } else {
            self.mistakes = self.mistakes.saturating_add(1);
            2
        }
    }

    pub fn next_number(&self) -> u32 {
        self.next
    }

    pub fn mistakes(&self) -> u32 {
        self.mistakes
    }

    pub fn finished(&self) -> bool {
        self.next > TILE_COUNT as u32
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn position(round: &Round, value: u32) -> usize {
        (0..TILE_COUNT).find(|index| round.number_at(*index) == value).unwrap()
    }

    #[test]
    fn seeded_board_is_a_permutation() {
        let expected: [u32; TILE_COUNT] = std::array::from_fn(|index| index as u32 + 1);
        for seed in 0..100 {
            let round = Round::new(seed);
            assert_eq!(round.tiles, Round::new(seed).tiles);
            let mut sorted = round.tiles;
            sorted.sort_unstable();
            assert_eq!(sorted, expected);
        }
        assert_ne!(Round::new(1).tiles, Round::new(2).tiles);
    }

    #[test]
    fn only_the_next_number_advances_the_trail() {
        let mut round = Round::new(42);
        let wrong = position(&round, 2);
        assert_eq!(round.number_at(TILE_COUNT), 0);
        assert_eq!(round.select(TILE_COUNT), 0);
        assert_eq!(round.select(wrong), 2);
        assert_eq!(round.mistakes(), 1);
        assert_eq!(round.next_number(), 1);
        for value in 1..=TILE_COUNT as u32 {
            let index = position(&round, value);
            assert_eq!(round.select(index), 1);
            assert_eq!(round.select(index), 0);
            assert_eq!(round.next_number(), value + 1);
        }
        assert!(round.finished());
        assert_eq!(round.mistakes(), 1);
        assert_eq!(round.select(wrong), 0);
        let replay = Round::new(42);
        assert!(!replay.finished());
        assert_eq!(replay.next_number(), 1);
        assert_eq!(replay.mistakes(), 0);
    }
}
