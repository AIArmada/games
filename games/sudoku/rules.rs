const PUZZLES: [[(&str, &str); 2]; 3] = [
    [
        (
            "130405206692013008004209700060020500010578004700906012308054029040192070000030600",
            "137485296692713458854269731469321587213578964785946312378654129546192873921837645",
        ),
        (
            "300000000100238057907604320010000800090070402402085716071460080643809501089700003",
            "328597164164238957957614328716342895895176432432985716571463289643829571289751643",
        ),
    ],
    [
        (
            "030001920170900086592000000450002070200008500817094600000060000000013407080057069",
            "638741925174925386592386741459632178263178594817594632745269813926813457381457269",
        ),
        (
            "700250030000069004040000760007925400000400000038100000071690048080010602609008317",
            "796254831813769254245831769167925483952483176438176925371692548584317692629548317",
        ),
    ],
    [
        (
            "000038000280000509610000000190053002000100400430020006000786051000002008000000320",
            "549238617283671549617594283196453872872169435435827196324786951951342768768915324",
        ),
        (
            "050030290010507060006020000090703020000002189400010000700000000021090003080074000",
            "857436291219587364346129875198753426573642189462918537734261958621895743985374612",
        ),
    ],
];

const SIZE: usize = 81;
const MAX_UNDO: usize = 256;
const MAX_HINTS: u32 = 3;

#[derive(Clone, Copy)]
struct Edit {
    index: usize,
    value: u8,
    notes: u16,
}

pub struct Puzzle {
    clues: [u8; SIZE],
    solution: [u8; SIZE],
    values: [u8; SIZE],
    notes: [u16; SIZE],
    history: Vec<Vec<Edit>>,
    hints: u32,
}

pub struct Checkpoint {
    puzzle: Puzzle,
    next: usize,
}

impl Checkpoint {
    pub fn new(seed: u32, difficulty: u32, hints: u32) -> Option<Self> {
        if difficulty > 2 || hints > MAX_HINTS {
            return None;
        }
        let mut puzzle = Puzzle::new(seed, difficulty);
        puzzle.hints = hints;
        Some(Self { puzzle, next: 0 })
    }

    pub fn push(&mut self, value: u32, notes: u32) -> bool {
        let index = self.next;
        if index >= SIZE
            || value > 9
            || notes > 0x1ff
            || (value != 0 && notes != 0)
            || (self.puzzle.given(index) && self.puzzle.value(index) != value)
        {
            self.next = SIZE + 1;
            return false;
        }
        self.puzzle.values[index] = value as u8;
        self.puzzle.notes[index] = notes as u16;
        self.next += 1;
        true
    }

    pub fn finish(self) -> Option<Puzzle> {
        (self.next == SIZE).then_some(self.puzzle)
    }
}

fn random(state: &mut u32) -> u32 {
    *state ^= *state << 13;
    *state ^= *state >> 17;
    *state ^= *state << 5;
    *state
}

fn shuffle<T>(items: &mut [T], seed: &mut u32) {
    for i in (1..items.len()).rev() {
        items.swap(i, random(seed) as usize % (i + 1));
    }
}

fn axis(seed: &mut u32) -> [usize; 9] {
    let mut groups = [0, 1, 2];
    shuffle(&mut groups, seed);
    let mut order = [0; 9];
    for (i, group) in groups.into_iter().enumerate() {
        let mut offsets = [0, 1, 2];
        shuffle(&mut offsets, seed);
        for (j, offset) in offsets.into_iter().enumerate() {
            order[i * 3 + j] = group * 3 + offset;
        }
    }
    order
}

fn peers(a: usize, b: usize) -> bool {
    let (ar, ac) = (a / 9, a % 9);
    let (br, bc) = (b / 9, b % 9);
    a != b && (ar == br || ac == bc || (ar / 3 == br / 3 && ac / 3 == bc / 3))
}

impl Puzzle {
    pub fn new(seed: u32, difficulty: u32) -> Self {
        let mut state = seed.max(1);
        let (source, answer) = PUZZLES[difficulty.min(2) as usize][random(&mut state) as usize % 2];
        let rows = axis(&mut state);
        let cols = axis(&mut state);
        let mut digits = [1, 2, 3, 4, 5, 6, 7, 8, 9];
        shuffle(&mut digits, &mut state);
        let transpose = random(&mut state).is_multiple_of(2);
        let transform = |text: &str| {
            std::array::from_fn(|index| {
                let (r, c) = (rows[index / 9], cols[index % 9]);
                let offset = if transpose { c * 9 + r } else { r * 9 + c };
                let digit = text.as_bytes()[offset] - b'0';
                if digit == 0 { 0 } else { digits[digit as usize - 1] }
            })
        };
        let clues = transform(source);
        Self {
            clues,
            solution: transform(answer),
            values: clues,
            notes: [0; SIZE],
            history: Vec::new(),
            hints: MAX_HINTS,
        }
    }

    pub fn value(&self, index: usize) -> u32 {
        self.values.get(index).copied().unwrap_or(0).into()
    }

    pub fn given(&self, index: usize) -> bool {
        self.clues.get(index).is_some_and(|value| *value != 0)
    }

    pub fn notes(&self, index: usize) -> u32 {
        self.notes.get(index).copied().unwrap_or(0).into()
    }

    pub fn conflict(&self, index: usize) -> bool {
        let value = self.value(index);
        value != 0 && (0..SIZE).any(|other| peers(index, other) && self.value(other) == value)
    }

    pub fn incorrect(&self, index: usize) -> bool {
        index < SIZE && self.values[index] != 0 && self.values[index] != self.solution[index]
    }

    pub fn filled(&self) -> u32 {
        self.values.iter().filter(|value| **value != 0).count() as u32
    }

    pub fn finished(&self) -> bool {
        self.values == self.solution
    }

    pub fn hints(&self) -> u32 {
        self.hints
    }

    pub fn can_undo(&self) -> bool {
        !self.history.is_empty() && !self.finished()
    }

    fn editable(&self, index: usize) -> bool {
        index < SIZE && !self.given(index) && !self.finished()
    }

    fn edit(&self, index: usize) -> Edit {
        Edit {
            index,
            value: self.values[index],
            notes: self.notes[index],
        }
    }

    fn remember(&mut self, edits: Vec<Edit>) {
        if edits.is_empty() {
            return;
        }
        if self.history.len() == MAX_UNDO {
            self.history.remove(0);
        }
        self.history.push(edits);
    }

    pub fn place(&mut self, index: usize, value: u32) -> bool {
        if !self.editable(index) || value > 9 || (self.value(index) == value && self.notes(index) == 0) {
            return false;
        }
        let mut edits = vec![self.edit(index)];
        self.values[index] = value as u8;
        self.notes[index] = 0;
        if value > 0 {
            let bit = 1u16 << (value - 1);
            for other in 0..SIZE {
                if peers(index, other) && self.notes[other] & bit != 0 {
                    edits.push(self.edit(other));
                    self.notes[other] &= !bit;
                }
            }
        }
        self.remember(edits);
        true
    }

    pub fn pencil(&mut self, index: usize, value: u32) -> bool {
        if !self.editable(index) || self.value(index) != 0 || !(1..=9).contains(&value) {
            return false;
        }
        self.remember(vec![self.edit(index)]);
        self.notes[index] ^= 1 << (value - 1);
        true
    }

    pub fn undo(&mut self) -> u32 {
        if !self.can_undo() {
            return 0;
        }
        let transaction = self.history.pop().expect("checked history");
        let first = transaction.first().expect("nonempty transaction");
        for edit in &transaction {
            self.values[edit.index] = edit.value;
            self.notes[edit.index] = edit.notes;
        }
        first.index as u32 + 1
    }

    pub fn hint(&mut self, index: usize) -> bool {
        if !self.editable(index) || self.hints == 0 || self.values[index] == self.solution[index] {
            return false;
        }
        let value = self.solution[index];
        self.place(index, value.into());
        self.hints -= 1;
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn count_solutions(board: &mut [u8; SIZE], limit: u32) -> u32 {
        let mut best = None;
        let mut mask = 0;
        let mut smallest = 10;
        for index in 0..SIZE {
            if board[index] != 0 {
                continue;
            }
            let mut available = 0x1ffu16;
            for (other, value) in board.iter().enumerate() {
                if peers(index, other) && *value != 0 {
                    available &= !(1 << (*value - 1));
                }
            }
            let count = available.count_ones();
            if count == 0 {
                return 0;
            }
            if count < smallest {
                smallest = count;
                best = Some(index);
                mask = available;
            }
        }
        let Some(index) = best else { return 1 };
        let mut count = 0;
        for value in 1..=9 {
            if mask & (1 << (value - 1)) != 0 {
                board[index] = value;
                count += count_solutions(board, limit - count);
                board[index] = 0;
                if count >= limit {
                    break;
                }
            }
        }
        count
    }

    #[test]
    fn every_tier_has_unique_valid_seeded_puzzles() {
        for difficulty in 0..3 {
            for seed in [1, 2, 42, 0xdeadbeef, u32::MAX] {
                let puzzle = Puzzle::new(seed, difficulty);
                assert_eq!(puzzle.clues, Puzzle::new(seed, difficulty).clues);
                assert_eq!(puzzle.filled(), [42, 35, 28][difficulty as usize]);
                let mut board = puzzle.clues;
                assert_eq!(count_solutions(&mut board, 2), 1);
                for index in 0..SIZE {
                    assert!((1..=9).contains(&puzzle.solution[index]));
                    assert!(
                        (0..SIZE).all(|other| !peers(index, other) || puzzle.solution[index] != puzzle.solution[other])
                    );
                    assert!(!puzzle.given(index) || puzzle.clues[index] == puzzle.solution[index]);
                    assert!(!puzzle.conflict(index));
                    assert!(!puzzle.incorrect(index));
                }
            }
        }
        assert_ne!(Puzzle::new(1, 0).clues, Puzzle::new(42, 0).clues);
    }

    #[test]
    fn editing_notes_conflicts_hints_undo_and_completion_are_authoritative() {
        let mut puzzle = Puzzle::new(42, 0);
        let blank = (0..SIZE).find(|index| !puzzle.given(*index)).unwrap();
        let fixed = (0..SIZE)
            .find(|index| puzzle.given(*index) && peers(blank, *index))
            .unwrap();
        assert!(!puzzle.place(fixed, 0));
        assert!(!puzzle.pencil(fixed, 1));
        assert!(!puzzle.place(SIZE, 1));
        assert!(!puzzle.place(blank, 10));
        assert!(puzzle.pencil(blank, 2));
        assert!(puzzle.pencil(blank, 9));
        assert_eq!(puzzle.notes(blank), 258);
        assert!(puzzle.place(blank, puzzle.value(fixed)));
        assert!(puzzle.conflict(blank));
        assert!(puzzle.conflict(fixed));
        assert!(puzzle.incorrect(blank));
        assert_eq!(puzzle.notes(blank), 0);
        assert_eq!(puzzle.undo(), blank as u32 + 1);
        assert_eq!(puzzle.value(blank), 0);
        assert_eq!(puzzle.notes(blank), 258);
        assert!(puzzle.hint(blank));
        assert_eq!(puzzle.hints(), 2);
        assert!(!puzzle.hint(blank));
        assert_eq!(puzzle.undo(), blank as u32 + 1);
        assert_eq!(puzzle.hints(), 2);
        for index in 0..SIZE {
            if !puzzle.given(index) {
                assert!(puzzle.place(index, puzzle.solution[index].into()));
            }
        }
        assert!(puzzle.finished());
        assert!(!puzzle.place(blank, 0));
        assert!(!puzzle.hint(blank));
        assert_eq!(puzzle.undo(), 0);
        assert_eq!(puzzle.filled(), 81);
    }

    #[test]
    fn checkpoint_preserves_entries_notes_and_hint_budget_without_restoring_history() {
        let mut original = Puzzle::new(42, 1);
        let blanks: Vec<_> = (0..SIZE).filter(|index| !original.given(*index)).collect();
        assert!(original.hint(blanks[0]));
        assert!(original.pencil(blanks[1], 9));
        let mut checkpoint = Checkpoint::new(42, 1, original.hints()).unwrap();
        for index in 0..SIZE {
            assert!(checkpoint.push(original.value(index), original.notes(index)));
        }
        let mut restored = checkpoint.finish().unwrap();
        assert_eq!(restored.values, original.values);
        assert_eq!(restored.notes, original.notes);
        assert_eq!(restored.hints(), 2);
        assert!(!restored.can_undo());
        assert!(restored.pencil(blanks[1], 2));
        assert_eq!(restored.undo(), blanks[1] as u32 + 1);
        assert_eq!(restored.notes(blanks[1]), 256);
    }

    #[test]
    fn checkpoint_rejects_invalid_or_incomplete_state() {
        assert!(Checkpoint::new(1, 3, 3).is_none());
        assert!(Checkpoint::new(1, 0, 4).is_none());
        assert!(Checkpoint::new(1, 0, 3).unwrap().finish().is_none());
        let original = Puzzle::new(1, 0);
        let fixed = (0..SIZE).find(|index| original.given(*index)).unwrap();
        let mut checkpoint = Checkpoint::new(1, 0, 3).unwrap();
        for index in 0..fixed {
            assert!(checkpoint.push(original.value(index), 0));
        }
        assert!(!checkpoint.push(0, 0));
        assert!(checkpoint.finish().is_none());
        for (value, notes) in [(10, 0), (0, 512), (1, 1)] {
            let mut checkpoint = Checkpoint::new(1, 0, 3).unwrap();
            assert!(!checkpoint.push(value, notes));
            assert!(checkpoint.finish().is_none());
        }
    }

    #[test]
    fn placement_prunes_peer_notes_and_one_undo_restores_the_transaction() {
        let mut puzzle = Puzzle::new(42, 0);
        let blank = (0..SIZE).find(|index| !puzzle.given(*index)).unwrap();
        let peer = (0..SIZE)
            .find(|index| peers(blank, *index) && !puzzle.given(*index))
            .unwrap();
        let outside = (0..SIZE)
            .find(|index| *index != blank && !peers(blank, *index) && !puzzle.given(*index))
            .unwrap();
        assert!(puzzle.pencil(peer, 7));
        assert!(puzzle.pencil(outside, 7));
        assert!(puzzle.place(blank, 7));
        assert_eq!(puzzle.notes(peer), 0);
        assert_eq!(puzzle.notes(outside), 64);
        assert_eq!(puzzle.undo(), blank as u32 + 1);
        assert_eq!(puzzle.value(blank), 0);
        assert_eq!(puzzle.notes(peer), 64);
        assert_eq!(puzzle.notes(outside), 64);
    }

    #[test]
    fn hint_and_history_budgets_are_bounded() {
        let mut puzzle = Puzzle::new(2, 2);
        let blanks: Vec<_> = (0..SIZE).filter(|index| !puzzle.given(*index)).collect();
        for index in &blanks[..3] {
            assert!(puzzle.hint(*index));
        }
        assert_eq!(puzzle.hints(), 0);
        assert!(!puzzle.hint(blanks[3]));
        for _ in 0..300 {
            assert!(puzzle.pencil(blanks[3], 1));
        }
        assert_eq!(puzzle.history.len(), MAX_UNDO);
    }
}
