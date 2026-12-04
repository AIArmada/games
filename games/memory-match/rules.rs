pub const CARD_COUNT: usize = 12;
pub const PAIR_COUNT: u32 = 6;

pub struct Round {
    cards: [u32; CARD_COUNT],
    matched: u16,
    first: Option<usize>,
    second: Option<usize>,
    attempts: u32,
    pairs: u32,
}

impl Round {
    pub fn new(seed: u32) -> Self {
        let mut cards = [0; CARD_COUNT];
        for (index, card) in cards.iter_mut().enumerate() {
            *card = (index / 2) as u32 + 1;
        }

        let mut random = seed;
        for index in (1..CARD_COUNT).rev() {
            random = random.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            cards.swap(index, random as usize % (index + 1));
        }

        Self {
            cards,
            matched: 0,
            first: None,
            second: None,
            attempts: 0,
            pairs: 0,
        }
    }

    pub fn reveal(&mut self, index: usize) -> u32 {
        if index >= CARD_COUNT || self.is_matched(index) || self.first == Some(index) || self.second.is_some() {
            return 0;
        }

        if let Some(first) = self.first {
            self.attempts += 1;
            if self.cards[first] == self.cards[index] {
                self.matched |= (1 << first) | (1 << index);
                self.pairs += 1;
                self.first = None;
            } else {
                self.second = Some(index);
            }
        } else {
            self.first = Some(index);
        }

        self.cards[index]
    }

    pub fn clear_mismatch(&mut self) {
        if self.second.take().is_some() {
            self.first = None;
        }
    }

    pub fn visible(&self, index: usize) -> u32 {
        if index < CARD_COUNT && (self.is_matched(index) || self.first == Some(index) || self.second == Some(index)) {
            self.cards[index]
        } else {
            0
        }
    }

    pub fn is_matched(&self, index: usize) -> bool {
        index < CARD_COUNT && self.matched & (1 << index) != 0
    }

    pub fn attempts(&self) -> u32 {
        self.attempts
    }

    pub fn pairs(&self) -> u32 {
        self.pairs
    }

    pub fn has_mismatch(&self) -> bool {
        self.second.is_some()
    }

    pub fn is_finished(&self) -> bool {
        self.pairs == PAIR_COUNT
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn seeded_board_contains_exactly_two_of_every_card() {
        for seed in 0..100 {
            let round = Round::new(seed);
            for value in 1..=PAIR_COUNT {
                assert_eq!(round.cards.iter().filter(|card| **card == value).count(), 2);
            }
            assert_eq!(round.cards, Round::new(seed).cards);
        }
        assert_ne!(Round::new(1).cards, Round::new(2).cards);
    }

    #[test]
    fn mismatch_blocks_further_reveals_until_cleared() {
        let mut round = Round::new(42);
        let other = (1..CARD_COUNT)
            .find(|index| round.cards[*index] != round.cards[0])
            .unwrap();
        assert_eq!(round.visible(0), 0);
        assert_ne!(round.reveal(0), 0);
        assert_eq!(round.reveal(0), 0);
        assert_eq!(round.attempts(), 0);
        assert_ne!(round.reveal(other), 0);
        assert!(round.has_mismatch());
        assert_eq!(round.reveal(CARD_COUNT), 0);
        assert_eq!(round.reveal((other + 1) % CARD_COUNT), 0);
        assert_eq!(round.attempts(), 1);
        round.clear_mismatch();
        assert_eq!(round.visible(0), 0);
        assert_eq!(round.visible(other), 0);
        assert!(!round.has_mismatch());
        assert!(!round.is_finished());
    }

    #[test]
    fn matching_all_pairs_finishes_without_double_scoring() {
        let mut round = Round::new(42);
        for value in 1..=PAIR_COUNT {
            let positions: Vec<_> = (0..CARD_COUNT).filter(|index| round.cards[*index] == value).collect();
            round.reveal(positions[0]);
            round.reveal(positions[1]);
            assert!(round.is_matched(positions[0]));
            assert_eq!(round.visible(positions[1]), value);
            assert_eq!(round.reveal(positions[0]), 0);
            assert_eq!(round.pairs(), value);
        }
        assert!(round.is_finished());
        assert_eq!(round.attempts(), PAIR_COUNT);
    }
}
