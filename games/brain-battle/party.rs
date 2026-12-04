use serde::{Deserialize, Serialize};
use serde_json::json;

use super::{RoundView, Score};

const COUNTDOWN_MS: i64 = 3_000;
const QUESTION_MS: i64 = 8_000;
const QUESTIONS: usize = 3;
pub const TOTAL_DURATION_MS: i64 = COUNTDOWN_MS + QUESTION_MS * QUESTIONS as i64;

#[derive(Deserialize)]
struct Question {
    correct: usize,
    en: Text,
    ms: Text,
}

#[derive(Deserialize)]
struct Text {
    question: String,
    options: [String; 4],
}

fn bank() -> &'static [Question] {
    static BANK: std::sync::OnceLock<Vec<Question>> = std::sync::OnceLock::new();
    BANK.get_or_init(|| serde_json::from_str(include_str!("party-questions.json")).expect("valid party questions"))
}

fn shuffle<T>(items: &mut [T], seed: &mut u32) {
    for index in (1..items.len()).rev() {
        *seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        items.swap(index, *seed as usize % (index + 1));
    }
}

#[derive(Serialize, Deserialize)]
pub struct PartyRound {
    id: String,
    starts_at: i64,
    ends_at: i64,
    questions: [usize; QUESTIONS],
    options: [[usize; 4]; QUESTIONS],
    players: Vec<Participant>,
}

#[derive(Serialize, Deserialize)]
struct Participant {
    id: String,
    number: u32,
    answers: [Option<u32>; QUESTIONS],
    score: u32,
}

impl PartyRound {
    pub fn new(id: String, now: i64, players: Vec<(String, u32)>, mut seed: u32) -> Self {
        let mut questions: Vec<_> = (0..bank().len()).collect();
        shuffle(&mut questions, &mut seed);
        let options = std::array::from_fn(|_| {
            let mut order = [0, 1, 2, 3];
            shuffle(&mut order, &mut seed);
            order
        });
        Self {
            id,
            starts_at: now + COUNTDOWN_MS,
            ends_at: now + TOTAL_DURATION_MS,
            questions: questions[..QUESTIONS].try_into().expect("enough questions"),
            options,
            players: players
                .into_iter()
                .map(|(id, number)| Participant {
                    id,
                    number,
                    answers: [None; QUESTIONS],
                    score: 0,
                })
                .collect(),
        }
    }

    pub fn active(&self, now: i64) -> bool {
        now < self.ends_at
    }

    fn position(&self, now: i64) -> Option<usize> {
        if now < self.starts_at || now >= self.ends_at {
            return None;
        }
        Some(((now - self.starts_at) / QUESTION_MS) as usize)
    }

    pub fn input(&mut self, id: &str, player: &str, sequence: u32, value: u32, now: i64) -> bool {
        let Some(position) = self.position(now) else {
            return false;
        };
        if id != self.id || sequence as usize != position + 1 || value >= 4 {
            return false;
        }
        let Some(player) = self.players.iter_mut().find(|entry| entry.id == player) else {
            return false;
        };
        if player.answers[position].is_some() {
            return false;
        }
        player.answers[position] = Some(value);
        if self.options[position][value as usize] == bank()[self.questions[position]].correct {
            player.score += 1;
        }
        true
    }

    pub fn view(&self, game: &'static str, now: i64, viewer: Option<&str>) -> RoundView {
        let position = self.position(now);
        let finished = now >= self.ends_at;
        let data = position.map_or(serde_json::Value::Null, |position| {
            let question = &bank()[self.questions[position]];
            let options = self.options[position];
            let player = self.players.iter().find(|entry| Some(entry.id.as_str()) == viewer);
            json!({
                "position": position + 1,
                "total": QUESTIONS,
                "en": {"question": question.en.question, "options": options.map(|index| &question.en.options[index])},
                "ms": {"question": question.ms.question, "options": options.map(|index| &question.ms.options[index])},
                "can_answer": player.is_some(),
                "selected": player.and_then(|entry| entry.answers[position]),
            })
        });
        let mut scores: Vec<_> = if finished {
            self.players
                .iter()
                .map(|player| Score {
                    id: player.id.clone(),
                    number: player.number,
                    score: player.score,
                    sequence: 0,
                })
                .collect()
        } else {
            Vec::new()
        };
        scores.sort_by_key(|score| (std::cmp::Reverse(score.score), score.number));
        let next_refresh_at = if now < self.starts_at {
            Some(self.starts_at)
        } else {
            position.map(|position| self.starts_at + (position as i64 + 1) * QUESTION_MS)
        };
        RoundView {
            game,
            id: self.id.clone(),
            starts_at: self.starts_at,
            ends_at: self.ends_at,
            next_refresh_at,
            scores,
            data,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn timed_answers_are_private_and_authoritative() {
        assert!(bank().len() >= QUESTIONS);
        assert!(bank().iter().all(|question| question.correct < 4));
        let mut round = PartyRound::new("quiz".into(), 0, vec![("a".into(), 1), ("b".into(), 2)], 42);
        assert_eq!(
            round.questions.iter().collect::<std::collections::HashSet<_>>().len(),
            QUESTIONS
        );
        let correct = round.options[0]
            .iter()
            .position(|option| *option == bank()[round.questions[0]].correct)
            .unwrap() as u32;
        assert!(!round.input("quiz", "a", 1, correct, 2_999));
        assert!(!round.input("old", "a", 1, correct, 3_000));
        assert!(!round.input("quiz", "late", 1, correct, 3_000));
        assert!(!round.input("quiz", "a", 2, correct, 3_000));
        assert!(!round.input("quiz", "a", 1, 4, 3_000));
        assert!(round.input("quiz", "a", 1, correct, 3_000));
        assert!(!round.input("quiz", "a", 1, correct, 3_001));
        let own = round.view("brain-battle", 3_001, Some("a"));
        assert_eq!(own.data["selected"], correct);
        assert!(own.scores.is_empty());
        assert!(round.view("brain-battle", 3_001, Some("b")).data["selected"].is_null());
        assert!(round.view("brain-battle", 3_001, None).data["selected"].is_null());
        assert!(own.data.get("correct").is_none());
        assert!(!round.input("quiz", "a", 1, correct, 11_000));
        assert!(!round.input("quiz", "a", 3, correct, TOTAL_DURATION_MS));
        let result = round.view("brain-battle", TOTAL_DURATION_MS, None);
        assert_eq!(result.scores[0].score, 1);
        assert_eq!(result.scores[1].score, 0);
        assert!(result.data.is_null());
    }
}
