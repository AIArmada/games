use serde::{Deserialize, Serialize};
use serde_json::json;

use super::{RoundView, Score};

const COUNTDOWN_MS: i64 = 3_000;
const QUESTION_MS: i64 = 8_000;
const QUESTIONS: usize = 3;
pub const TOTAL_DURATION_MS: i64 = COUNTDOWN_MS + QUESTION_MS * QUESTIONS as i64;

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct PackIdentity {
    id: String,
    version: u32,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ContentPack {
    id: String,
    version: u32,
    questions: Vec<Question>,
}

#[derive(Clone, Copy, Serialize, Deserialize)]
enum Region {
    #[serde(rename = "global")]
    Global,
    #[serde(rename = "MY")]
    Malaysia,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Question {
    id: String,
    region: Region,
    correct: usize,
    en: Text,
    ms: Text,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Text {
    question: String,
    options: [String; 4],
}

fn valid_id(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 64
        && value.split('-').all(|part| {
            !part.is_empty()
                && part
                    .bytes()
                    .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit())
        })
}

impl ContentPack {
    fn valid(&self) -> bool {
        let mut ids = std::collections::HashSet::new();
        valid_id(&self.id)
            && self.version > 0
            && (QUESTIONS..=256).contains(&self.questions.len())
            && self.questions.iter().all(|question| {
                valid_id(&question.id)
                    && ids.insert(&question.id)
                    && question.correct < 4
                    && [&question.en, &question.ms].into_iter().all(|text| {
                        !text.question.trim().is_empty()
                            && text.question.chars().count() <= 240
                            && text
                                .options
                                .iter()
                                .all(|option| !option.trim().is_empty() && option.chars().count() <= 100)
                            && text.options.iter().collect::<std::collections::HashSet<_>>().len() == 4
                    })
            })
    }
}

fn bank() -> &'static ContentPack {
    static BANK: std::sync::OnceLock<ContentPack> = std::sync::OnceLock::new();
    BANK.get_or_init(|| {
        let pack: ContentPack =
            serde_json::from_str(include_str!("party-questions.json")).expect("valid party questions");
        assert!(pack.valid(), "invalid party content pack");
        pack
    })
}

fn shuffle<T>(items: &mut [T], seed: &mut u32) {
    for index in (1..items.len()).rev() {
        *seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        items.swap(index, *seed as usize % (index + 1));
    }
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PartyRound {
    id: String,
    starts_at: i64,
    ends_at: i64,
    pack: PackIdentity,
    questions: Box<[Question; QUESTIONS]>,
    options: [[usize; 4]; QUESTIONS],
    players: Vec<Participant>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Participant {
    id: String,
    number: u32,
    answers: [Option<u32>; QUESTIONS],
    score: u32,
}

impl PartyRound {
    pub fn id(&self) -> &str {
        &self.id
    }

    pub fn starts_at(&self) -> i64 {
        self.starts_at
    }

    pub fn ends_at(&self) -> i64 {
        self.ends_at
    }

    pub fn new(id: String, now: i64, players: Vec<(String, u32)>, seed: u32) -> Self {
        Self::from_pack(id, now, players, seed, bank())
    }

    fn from_pack(id: String, now: i64, players: Vec<(String, u32)>, mut seed: u32, pack: &ContentPack) -> Self {
        let mut questions: Vec<_> = (0..pack.questions.len()).collect();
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
            pack: PackIdentity {
                id: pack.id.clone(),
                version: pack.version,
            },
            questions: Box::new(std::array::from_fn(|index| pack.questions[questions[index]].clone())),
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
        if self.options[position][value as usize] == self.questions[position].correct {
            player.score += 1;
        }
        true
    }

    pub fn view(&self, game: &'static str, now: i64, viewer: Option<&str>) -> RoundView {
        let position = self.position(now);
        let finished = now >= self.ends_at;
        let data = position.map_or(serde_json::Value::Null, |position| {
            let question = &self.questions[position];
            let options = self.options[position];
            let player = self.players.iter().find(|entry| Some(entry.id.as_str()) == viewer);
            json!({
                "position": position + 1,
                "total": QUESTIONS,
                "pack": &self.pack,
                "question_id": &question.id,
                "region": question.region,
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
    fn stored_round_and_content_pack_reject_obsolete_fields() {
        let round = PartyRound::new("quiz".into(), 0, vec![("a".into(), 1)], 42);
        let canonical = serde_json::to_value(&round).unwrap();
        let restored: PartyRound = serde_json::from_value(canonical.clone()).unwrap();
        assert_eq!(serde_json::to_value(restored).unwrap(), canonical);

        for path in ["/pack", "/players/0", "/questions/0", "/questions/0/en"] {
            let mut obsolete = canonical.clone();
            obsolete.pointer_mut(path).unwrap()["obsolete"] = serde_json::json!(true);
            assert!(serde_json::from_value::<PartyRound>(obsolete).is_err(), "{path}");
        }

        let mut pack: serde_json::Value = serde_json::from_str(include_str!("party-questions.json")).unwrap();
        pack["obsolete"] = serde_json::json!(true);
        assert!(serde_json::from_value::<ContentPack>(pack).is_err());
    }

    #[test]
    fn active_round_pins_question_content_and_answers_across_pack_revision_changes() {
        let mut pack: ContentPack = serde_json::from_str(include_str!("party-questions.json")).unwrap();
        let round = PartyRound::from_pack("pinned".into(), 0, vec![("a".into(), 1)], 42, &pack);
        let original = round.view("brain-battle", 3_000, Some("a")).data;
        let correct = round.options[0]
            .iter()
            .position(|option| *option == round.questions[0].correct)
            .unwrap() as u32;
        let serialized = serde_json::to_string(&round).unwrap();
        pack.version += 1;
        pack.questions.reverse();
        for question in &mut pack.questions {
            question.correct = (question.correct + 1) % 4;
            question.en.question.push('?');
        }
        assert!(pack.valid());
        let mut restored: PartyRound = serde_json::from_str(&serialized).unwrap();
        assert_eq!(restored.view("brain-battle", 3_000, Some("a")).data, original);
        assert_eq!(original["pack"]["version"], 1);
        assert!(original.get("correct").is_none());
        assert!(original.get("questions").is_none());
        assert!(restored.input("pinned", "a", 1, correct, 3_000));
        assert_eq!(
            restored.view("brain-battle", TOTAL_DURATION_MS, None).scores[0].score,
            1
        );
        let next = PartyRound::from_pack("next".into(), 0, vec![("a".into(), 1)], 42, &pack);
        assert_eq!(next.view("brain-battle", 3_000, None).data["pack"]["version"], 2);
    }

    #[test]
    fn invalid_pack_identifiers_translations_and_answers_are_rejected() {
        let mut pack: ContentPack = serde_json::from_str(include_str!("party-questions.json")).unwrap();
        pack.version = 0;
        assert!(!pack.valid());
        pack.version = 1;
        pack.questions[0].id = pack.questions[1].id.clone();
        assert!(!pack.valid());
        pack.questions[0].id = "spider-legs".into();
        pack.questions[0].correct = 4;
        assert!(!pack.valid());
        pack.questions[0].correct = 1;
        pack.questions[0].ms.options[0] = String::new();
        assert!(!pack.valid());
    }

    #[test]
    fn timed_answers_are_private_and_authoritative() {
        assert!(bank().valid());
        let mut round = PartyRound::new("quiz".into(), 0, vec![("a".into(), 1), ("b".into(), 2)], 42);
        assert_eq!(
            round
                .questions
                .iter()
                .map(|question| &question.id)
                .collect::<std::collections::HashSet<_>>()
                .len(),
            QUESTIONS
        );
        let correct = round.options[0]
            .iter()
            .position(|option| *option == round.questions[0].correct)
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
