pub const ROUND_LENGTH: usize = 10;
const OPTION_COUNT: u32 = 4;
pub const ANSWERS: [u32; 12] = [1, 1, 1, 3, 2, 2, 0, 1, 2, 1, 2, 0];

pub struct Round {
    order: [usize; ANSWERS.len()],
    position: usize,
    score: u32,
    answered: bool,
}

impl Round {
    pub fn new(seed: u32) -> Self {
        let mut order = std::array::from_fn(|index| index);
        let mut random = seed;
        for index in (1..order.len()).rev() {
            random = random.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            order.swap(index, random as usize % (index + 1));
        }

        Self {
            order,
            position: 0,
            score: 0,
            answered: false,
        }
    }

    pub fn question(&self) -> u32 {
        if self.finished() {
            return u32::MAX;
        }
        self.order[self.position] as u32
    }

    pub fn answer(&mut self, option: u32) -> u32 {
        if self.finished() || self.answered || option >= OPTION_COUNT {
            return 0;
        }

        self.answered = true;
        if ANSWERS[self.order[self.position]] == option {
            self.score += 1;
            2
        } else {
            1
        }
    }

    pub fn next(&mut self) -> bool {
        if !self.answered || self.finished() {
            return false;
        }
        self.position += 1;
        self.answered = false;
        true
    }

    pub fn score(&self) -> u32 {
        self.score
    }

    pub fn finished(&self) -> bool {
        self.position == ROUND_LENGTH
    }

    pub fn position(&self) -> u32 {
        self.position as u32
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ten_unique_questions_and_single_answer_per_question() {
        let mut round = Round::new(42);
        let mut seen = std::collections::HashSet::new();
        for position in 0..ROUND_LENGTH {
            assert_eq!(round.position(), position as u32);
            assert!(seen.insert(round.question()));
            assert!(!round.next());
            assert_eq!(round.answer(4), 0);
            let correct = ANSWERS[round.question() as usize];
            assert_eq!(round.answer(correct), 2);
            assert_eq!(round.answer(correct), 0);
            assert!(round.next());
        }
        assert!(round.finished());
        assert_eq!(round.question(), u32::MAX);
        assert_eq!(round.score(), ROUND_LENGTH as u32);
        assert!(!round.next());
        assert_eq!(round.answer(0), 0);
    }

    #[test]
    fn incorrect_answers_advance_without_points() {
        let mut round = Round::new(7);
        let wrong = (ANSWERS[round.question() as usize] + 1) % OPTION_COUNT;
        assert_eq!(round.answer(wrong), 1);
        assert_eq!(round.score(), 0);
        assert!(round.next());
        assert_eq!(round.position(), 1);
    }
}
