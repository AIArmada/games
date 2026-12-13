#[path = "rules.rs"]
mod rules;

use serde::{Deserialize, Serialize};

use super::{RoundView, Score};

const COUNTDOWN_MS: i64 = 3_000;
pub const TOTAL_DURATION_MS: i64 = COUNTDOWN_MS + rules::DURATION_MS as i64;
const MAX_SEQUENCE: u32 = 1_000;

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PartyRound {
    id: String,
    starts_at: i64,
    ends_at: i64,
    players: Vec<Participant>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Participant {
    id: String,
    number: u32,
    sequence: u32,
    round: rules::Round,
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

    /// Fast Tap is event-driven: taps are applied exactly once at their server receipt time, so a
    /// fixed step has no additional state to advance.
    pub fn tick(&mut self, _now: i64) {}

    pub fn new(id: String, now: i64, players: Vec<(String, u32)>, _seed: u32) -> Self {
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

    pub fn input(&mut self, id: &str, player_id: &str, sequence: u32, value: u32, now: i64) -> bool {
        if value != 0 || id != self.id || now < self.starts_at || now >= self.ends_at || sequence > MAX_SEQUENCE {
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

    pub fn view(&self, game: &'static str, now: i64, _viewer: Option<&str>) -> RoundView {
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
            game,
            id: self.id.clone(),
            starts_at: self.starts_at,
            ends_at: self.ends_at,
            scores,
            next_refresh_at: (now < self.ends_at).then_some(self.ends_at),
            data: serde_json::Value::Null,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fixed_ticks_are_no_ops_for_discrete_taps_and_state_round_trips() {
        let mut round = PartyRound::new("round".into(), 1_000, vec![("a".into(), 1)], 0);
        assert!(round.input("round", "a", 1, 0, 4_000));
        let before = serde_json::to_value(&round).unwrap();
        round.tick(5_000);
        round.tick(6_000);
        assert_eq!(serde_json::to_value(&round).unwrap(), before);
        let restored: PartyRound = serde_json::from_value(before.clone()).unwrap();
        assert_eq!(serde_json::to_value(&restored).unwrap(), before);
        assert_eq!(round.view("fast-tap", 6_000, None).scores[0].score, 1);
    }

    #[test]
    fn stored_round_rejects_obsolete_and_missing_nested_fields() {
        let round = PartyRound::new("round".into(), 1_000, vec![("a".into(), 1)], 0);
        let canonical = serde_json::to_value(&round).unwrap();
        let restored: PartyRound = serde_json::from_value(canonical.clone()).unwrap();
        assert_eq!(serde_json::to_value(restored).unwrap(), canonical);

        let mut obsolete = canonical.clone();
        obsolete["players"][0]["round"]["obsolete"] = serde_json::json!(true);
        assert!(serde_json::from_value::<PartyRound>(obsolete).is_err());

        let mut missing = canonical;
        missing["players"][0]["round"]
            .as_object_mut()
            .unwrap()
            .remove("last_tap");
        assert!(serde_json::from_value::<PartyRound>(missing).is_err());
    }

    #[test]
    fn server_time_and_round_identity_control_scores() {
        let mut round = PartyRound::new("round".into(), 1_000, vec![("a".into(), 1), ("b".into(), 2)], 0);
        assert!(round.active(13_999));
        assert!(!round.active(14_000));
        assert!(!round.input("round", "a", 1, 0, 3_999));
        assert!(!round.input("old", "a", 1, 0, 4_000));
        assert!(!round.input("round", "other", 1, 0, 4_000));
        assert!(round.input("round", "a", 1, 0, 4_000));
        assert!(!round.input("round", "a", 1, 0, 4_100));
        assert!(round.input("round", "a", 2, 0, 4_010));
        assert!(round.input("round", "b", 1, 0, 4_020));
        assert!(round.input("round", "a", 3, 0, 4_035));
        assert!(!round.input("round", "a", 1_001, 0, 4_100));
        assert!(!round.input("round", "a", 4, 0, 14_000));
        let view = round.view("fast-tap", 14_000, None);
        assert_eq!(view.scores[0].id, "a");
        assert_eq!(view.scores[0].score, 2);
        assert_eq!(view.scores[1].score, 1);
    }
}
