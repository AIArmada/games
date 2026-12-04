#[path = "rules.rs"]
mod rules;

use serde::{Deserialize, Serialize};

const COUNTDOWN_MS: i64 = 3_000;
pub const TOTAL_DURATION_MS: i64 = COUNTDOWN_MS + rules::DURATION_MS as i64;
const MAX_SEQUENCE: u32 = 1_000;

#[derive(Serialize, Deserialize)]
pub struct PartyRound {
    id: String,
    starts_at: i64,
    ends_at: i64,
    players: Vec<Participant>,
}

#[derive(Serialize, Deserialize)]
struct Participant {
    id: String,
    number: u32,
    sequence: u32,
    round: rules::Round,
}

#[derive(Serialize)]
pub struct RoundView {
    id: String,
    starts_at: i64,
    ends_at: i64,
    scores: Vec<Score>,
}

#[derive(Serialize)]
struct Score {
    id: String,
    number: u32,
    score: u32,
    sequence: u32,
}

impl PartyRound {
    pub fn new(id: String, now: i64, players: Vec<(String, u32)>) -> Self {
        let starts_at = now + COUNTDOWN_MS;

        Self {
            id,
            starts_at,
            ends_at: starts_at + i64::from(rules::DURATION_MS),
            players: players
                .into_iter()
                .map(|(id, number)| Participant {
                    id,
                    number,
                    sequence: 0,
                    round: rules::Round::default(),
                })
                .collect(),
        }
    }

    pub fn active(&self, now: i64) -> bool {
        now < self.ends_at
    }

    pub fn tap(&mut self, id: &str, player_id: &str, sequence: u32, now: i64) -> bool {
        if id != self.id || now < self.starts_at || now >= self.ends_at || sequence > MAX_SEQUENCE {
            return false;
        }

        let Some(player) = self.players.iter_mut().find(|player| player.id == player_id) else {
            return false;
        };

        if sequence <= player.sequence {
            return false;
        }

        player.sequence = sequence;
        player.round.tap((now - self.starts_at) as u32);
        true
    }

    pub fn view(&self) -> RoundView {
        let mut scores: Vec<_> = self
            .players
            .iter()
            .map(|player| Score {
                id: player.id.clone(),
                number: player.number,
                score: player.round.score(),
                sequence: player.sequence,
            })
            .collect();
        scores.sort_by_key(|score| (std::cmp::Reverse(score.score), score.number));

        RoundView {
            id: self.id.clone(),
            starts_at: self.starts_at,
            ends_at: self.ends_at,
            scores,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn server_time_and_round_identity_control_scores() {
        let mut round = PartyRound::new("round".into(), 1_000, vec![("a".into(), 1), ("b".into(), 2)]);
        assert!(round.active(13_999));
        assert!(!round.active(14_000));
        assert!(!round.tap("round", "a", 1, 3_999));
        assert!(!round.tap("old", "a", 1, 4_000));
        assert!(!round.tap("round", "other", 1, 4_000));
        assert!(round.tap("round", "a", 1, 4_000));
        assert!(!round.tap("round", "a", 1, 4_100));
        assert!(round.tap("round", "a", 2, 4_010));
        assert!(round.tap("round", "b", 1, 4_020));
        assert!(round.tap("round", "a", 3, 4_035));
        assert!(!round.tap("round", "a", 1_001, 4_100));
        assert!(!round.tap("round", "a", 4, 14_000));
        let view = round.view();
        assert_eq!(view.scores[0].id, "a");
        assert_eq!(view.scores[0].score, 2);
        assert_eq!(view.scores[1].score, 1);
    }
}
