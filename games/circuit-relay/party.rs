use serde::{Deserialize, Serialize};

use super::turns::TurnOrder;
use super::{CompletedOutcome, RoundView, valid_roster};

const COUNTDOWN_MS: i64 = 3_000;
const GOAL: u32 = 6;
const MAX_ATTEMPTS: u32 = 24;
pub const TOTAL_DURATION_MS: i64 = 33_000;

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PartyRound {
    id: String,
    starts_at: i64,
    ends_at: i64,
    seed: u32,
    progress: u32,
    turns: TurnOrder,
}

#[derive(Serialize)]
struct RelayView {
    progress: u32,
    goal: u32,
    turn: u32,
    sequence: u32,
    target: u32,
    can_act: bool,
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
        Self::build(id, now, now + TOTAL_DURATION_MS, players, seed)
    }

    pub fn new_resumable(id: String, opened_at: i64, deadline: i64, players: Vec<(String, u32)>, seed: u32) -> Self {
        Self::build(id, opened_at, deadline, players, seed)
    }

    fn build(id: String, opened_at: i64, ends_at: i64, players: Vec<(String, u32)>, seed: u32) -> Self {
        Self {
            id,
            starts_at: opened_at + COUNTDOWN_MS,
            ends_at,
            seed,
            progress: 0,
            turns: TurnOrder::new(players),
        }
    }

    pub fn resumable_progress(&self, opened_at: i64) -> Option<bool> {
        if opened_at <= 0 || self.id.is_empty() || self.starts_at != opened_at.checked_add(COUNTDOWN_MS)? {
            return None;
        }
        if self.starts_at <= opened_at || self.ends_at <= self.starts_at {
            return None;
        }
        let roster: Vec<_> = self
            .turns
            .scores(0)
            .into_iter()
            .map(|score| (score.id, score.number))
            .collect();
        if !(2..=4).contains(&roster.len()) || !valid_roster(&roster) {
            return None;
        }
        let attempts = self.turns.sequence();
        if attempts > MAX_ATTEMPTS || self.progress > GOAL || self.progress > attempts {
            return None;
        }
        Some(self.progress == GOAL || attempts == MAX_ATTEMPTS)
    }

    pub fn active(&self, now: i64) -> bool {
        now < self.ends_at
    }

    fn target(&self) -> u32 {
        let value = self
            .seed
            .wrapping_add(self.turns.next_sequence().wrapping_mul(0x9e37_79b9));
        (value ^ (value >> 16)) % 4
    }

    fn playing(&self, now: i64) -> bool {
        now >= self.starts_at && self.active(now) && self.progress < GOAL && self.turns.next_sequence() <= MAX_ATTEMPTS
    }

    pub fn input(&mut self, id: &str, player: &str, sequence: u32, value: u32, now: i64) -> bool {
        if id != self.id || !self.playing(now) || value >= 4 {
            return false;
        }
        let correct = value == self.target();
        if !self.turns.advance(player, sequence) {
            return false;
        }
        if correct {
            self.progress += 1;
        }
        true
    }

    pub(super) fn completed_outcome(&self) -> CompletedOutcome {
        CompletedOutcome::Cooperative {
            players: self.turns.scores(0).into_iter().map(Into::into).collect(),
            progress: self.progress,
            goal: GOAL,
        }
    }

    pub fn view(&self, game: &'static str, now: i64, viewer: Option<&str>) -> RoundView {
        let data = RelayView {
            progress: self.progress,
            goal: GOAL,
            turn: self.turns.current_number(),
            sequence: self.turns.next_sequence(),
            target: self.target(),
            can_act: self.playing(now) && self.turns.can_act(viewer),
        };
        RoundView {
            game,
            id: self.id.clone(),
            starts_at: self.starts_at,
            ends_at: self.ends_at,
            next_refresh_at: if now < self.starts_at {
                Some(self.starts_at)
            } else {
                self.active(now).then_some(self.ends_at)
            },
            scores: self.turns.scores(self.progress),
            data: serde_json::to_value(data).expect("relay projection"),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cooperative_progress_requires_alternating_authorized_actions() {
        let mut round = PartyRound::new("round".into(), 0, vec![("b".into(), 2), ("a".into(), 1)], 42);
        let value = round.target();
        assert!(!round.input("round", "b", 1, value, 3_000));
        assert!(!round.input("round", "a", 2, value, 3_000));
        assert!(!round.input("round", "a", 1, value, 2_999));
        assert!(!round.input("round", "a", 1, 4, 3_000));
        assert!(round.input("round", "a", 1, value, 3_000));
        assert!(!round.input("round", "a", 1, value, 3_000));
        assert!(
            !round.view("circuit-relay", 3_000, None).data["can_act"]
                .as_bool()
                .unwrap()
        );
        assert!(
            round.view("circuit-relay", 3_000, Some("b")).data["can_act"]
                .as_bool()
                .unwrap()
        );
        let wrong = (round.target() + 1) % 4;
        assert!(round.input("round", "b", 2, wrong, 3_100));
        assert_eq!(round.progress, 1);
        for sequence in 3..=7 {
            let player = if sequence % 2 == 1 { "a" } else { "b" };
            assert!(round.input("round", player, sequence, round.target(), 4_000));
        }
        assert_eq!(round.progress, GOAL);
        let CompletedOutcome::Cooperative {
            players,
            progress,
            goal,
        } = round.completed_outcome()
        else {
            panic!("expected cooperative outcome");
        };
        assert_eq!(progress, goal);
        assert_eq!(players.iter().map(|player| player.number).collect::<Vec<_>>(), [1, 2]);
        assert!(!round.input("round", "b", 8, round.target(), 4_000));
        assert!(!round.input("round", "b", 8, round.target(), TOTAL_DURATION_MS));
        assert!(
            round
                .view("circuit-relay", TOTAL_DURATION_MS, None)
                .scores
                .iter()
                .all(|s| s.score == GOAL)
        );
    }
}
