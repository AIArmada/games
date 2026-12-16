use serde::{Deserialize, Serialize};

use super::{RoundView, Score, valid_roster};

const COUNTDOWN_MS: i64 = 3_000;
const TICK_MS: i64 = 50;
const TICKS: u32 = 240;
const LEASE_TICKS: u32 = 8;
const MAX_SEQUENCE: u32 = 1_000;
const NEUTRAL: u32 = 3;
pub const TOTAL_DURATION_MS: i64 = COUNTDOWN_MS + TICK_MS * TICKS as i64;

#[derive(Serialize)]
pub struct PartyRound {
    id: String,
    starts_at: i64,
    ends_at: i64,
    offset: u32,
    players: Vec<Player>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Player {
    id: String,
    number: u32,
    sequence: u32,
    tick: u32,
    position: u32,
    target: u32,
    lease_until: u32,
    score: u32,
}

impl Player {
    fn advance(&mut self, until: u32, offset: u32) {
        while self.tick < until {
            self.tick += 1;
            if self.tick > self.lease_until || self.target == NEUTRAL {
                continue;
            }
            let target = self.target * 100;
            if self.position < target {
                self.position = (self.position + 25).min(target);
            } else {
                self.position = self.position.saturating_sub(25).max(target);
            }
            if self.position == ((offset + (self.tick - 1) / 20) % 3) * 100 {
                self.score += 1;
            }
        }
    }

    fn valid(&self) -> bool {
        self.tick <= TICKS
            && self.position <= 200
            && self.position.is_multiple_of(25)
            && self.target <= NEUTRAL
            && self.score <= self.tick
            && self.sequence <= MAX_SEQUENCE
            && self.lease_until <= (self.tick + LEASE_TICKS).min(TICKS)
            && (self.target == NEUTRAL) == (self.lease_until == 0)
            && (self.sequence != 0
                || (self.position == 100 && self.target == NEUTRAL && self.score == 0 && self.lease_until == 0))
    }
}

impl<'de> Deserialize<'de> for PartyRound {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        #[derive(Deserialize)]
        #[serde(deny_unknown_fields)]
        struct Stored {
            id: String,
            starts_at: i64,
            ends_at: i64,
            offset: u32,
            players: Vec<Player>,
        }

        let state = Stored::deserialize(deserializer)?;
        let roster: Vec<_> = state.players.iter().map(|p| (p.id.clone(), p.number)).collect();
        if state.id.is_empty()
            || state.ends_at.checked_sub(state.starts_at) != Some(TICK_MS * i64::from(TICKS))
            || state.offset >= 3
            || !(2..=4).contains(&state.players.len())
            || !valid_roster(&roster)
            || !state.players.iter().all(Player::valid)
        {
            return Err(serde::de::Error::custom("invalid pulse dash state"));
        }
        Ok(Self {
            id: state.id,
            starts_at: state.starts_at,
            ends_at: state.ends_at,
            offset: state.offset,
            players: state.players,
        })
    }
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

    /// Advance every participant to the fixed tick containing `now`.
    ///
    /// The room actor calls this once per fixed step so stored state and projected views
    /// describe the same authoritative tick. It is idempotent for an unchanged tick.
    pub fn tick(&mut self, now: i64) {
        let until = self.tick_at(now);
        let offset = self.offset;
        for player in &mut self.players {
            player.advance(until, offset);
        }
    }

    pub fn new(id: String, now: i64, players: Vec<(String, u32)>, seed: u32) -> Self {
        let starts_at = now + COUNTDOWN_MS;
        Self {
            id,
            starts_at,
            ends_at: starts_at + TICK_MS * i64::from(TICKS),
            offset: seed % 3,
            players: players
                .into_iter()
                .map(|(id, number)| Player {
                    id,
                    number,
                    sequence: 0,
                    tick: 0,
                    position: 100,
                    target: NEUTRAL,
                    lease_until: 0,
                    score: 0,
                })
                .collect(),
        }
    }

    pub fn active(&self, now: i64) -> bool {
        now < self.ends_at
    }

    fn tick_at(&self, now: i64) -> u32 {
        (now.saturating_sub(self.starts_at).clamp(0, TICK_MS * i64::from(TICKS)) / TICK_MS) as u32
    }

    pub fn input(&mut self, id: &str, player_id: &str, sequence: u32, value: u32, now: i64) -> bool {
        if id != self.id
            || now < self.starts_at
            || now >= self.ends_at
            || sequence == 0
            || sequence > MAX_SEQUENCE
            || value > NEUTRAL
        {
            return false;
        }
        let tick = self.tick_at(now);
        let Some(player) = self.players.iter_mut().find(|p| p.id == player_id) else {
            return false;
        };
        if sequence <= player.sequence || tick < player.tick {
            return false;
        }
        player.advance(tick, self.offset);
        player.sequence = sequence;
        player.target = value;
        player.lease_until = if value == NEUTRAL {
            0
        } else {
            (tick + LEASE_TICKS).min(TICKS)
        };
        true
    }

    pub fn view(&self, game: &'static str, now: i64, _viewer: Option<&str>) -> RoundView {
        let tick = self.tick_at(now);
        let mut players = self.players.clone();
        for player in &mut players {
            player.advance(tick, self.offset);
        }
        let next_refresh_at = players
            .iter()
            .filter(|player| player.target != NEUTRAL && player.lease_until > tick)
            .map(|player| self.starts_at + i64::from(player.lease_until) * TICK_MS)
            .chain((now < self.ends_at).then_some(self.ends_at))
            .min();
        let mut scores: Vec<_> = players
            .iter()
            .map(|player| Score {
                id: player.id.clone(),
                number: player.number,
                score: player.score,
                sequence: player.sequence,
            })
            .collect();
        scores.sort_by_key(|score| (std::cmp::Reverse(score.score), score.number));
        RoundView {
            game,
            id: self.id.clone(),
            starts_at: self.starts_at,
            ends_at: self.ends_at,
            next_refresh_at,
            scores,
            data: serde_json::json!({
                "tick": tick,
                "tick_ms": TICK_MS,
                "lease_ticks": LEASE_TICKS,
                "ticks": TICKS,
                "offset": self.offset,
                "players": players.iter().map(|p| serde_json::json!({
                    "number": p.number,
                    "position": p.position,
                    "target": p.target,
                    "lease_until": p.lease_until
                })).collect::<Vec<_>>(),
            }),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn round() -> PartyRound {
        PartyRound::new("round".into(), 1_000, vec![("a".into(), 1), ("b".into(), 2)], 1)
    }

    #[test]
    fn continuous_scoring_is_server_timed_bounded_and_independent_of_reads() {
        let mut round = round();
        assert!(!round.input("round", "a", 1, 1, 3_999));
        assert!(!round.input("round", "unknown", 1, 1, 4_000));
        assert!(!round.input("round", "a", 1, 4, 4_000));
        assert!(round.input("round", "a", 1, 1, 4_000));
        let stored = serde_json::to_value(&round).unwrap();
        assert_eq!(round.view("pulse-dash", 4_150, None).scores[0].score, 3);
        assert_eq!(round.view("pulse-dash", 4_150, None).next_refresh_at, Some(4_400));
        assert_eq!(round.view("pulse-dash", 4_400, None).next_refresh_at, Some(16_000));
        assert_eq!(round.view("pulse-dash", 4_400, None).scores[0].score, 8);
        assert_eq!(round.view("pulse-dash", 9_000, None).scores[0].score, 8);
        assert_eq!(serde_json::to_value(&round).unwrap(), stored);
        assert!(!round.input("round", "a", 1, 1, 4_400));
        assert!(round.input("round", "a", 2, 1, 4_400));
        assert!(!round.input("round", "a", 3, 1, 4_350));
        assert!(round.input("round", "a", 3, NEUTRAL, 4_500));
        assert_eq!(round.view("pulse-dash", 16_000, None).scores[0].score, 10);
        assert!(!round.input("round", "a", 4, 1, 16_000));
        let restored: PartyRound = serde_json::from_value(serde_json::to_value(&round).unwrap()).unwrap();
        assert_eq!(
            serde_json::to_value(restored.view("pulse-dash", i64::MAX, None)).unwrap(),
            serde_json::to_value(round.view("pulse-dash", 16_000, None)).unwrap()
        );
    }

    #[test]
    fn explicit_fixed_ticks_round_trip_and_match_projection_without_input() {
        let mut round = round();
        round.tick(4_000);
        let encoded = serde_json::to_value(&round).unwrap();
        let restored: PartyRound = serde_json::from_value(encoded.clone()).unwrap();
        assert_eq!(serde_json::to_value(&restored).unwrap(), encoded);
        assert_eq!(round.view("pulse-dash", 4_000, None).scores[0].score, 0);
        let before = serde_json::to_value(&round).unwrap();
        round.tick(4_000);
        assert_eq!(serde_json::to_value(&round).unwrap(), before, "ticks are idempotent");

        assert!(round.input("round", "a", 1, 1, 4_000));
        round.tick(4_200);
        let held = serde_json::to_value(&round).unwrap();
        let restored: PartyRound = serde_json::from_value(held.clone()).unwrap();
        assert_eq!(serde_json::to_value(&restored).unwrap(), held);
        let projected = restored.view("pulse-dash", 4_200, None);
        let ticked = round.view("pulse-dash", 4_200, None);
        assert_eq!(
            serde_json::to_value(&projected).unwrap(),
            serde_json::to_value(&ticked).unwrap()
        );

        round.tick(4_500);
        let expired = serde_json::to_value(&round).unwrap();
        let restored: PartyRound = serde_json::from_value(expired.clone()).unwrap();
        assert_eq!(serde_json::to_value(&restored).unwrap(), expired);
        assert_eq!(restored.view("pulse-dash", 16_000, None).scores[0].score, 8);
    }

    #[test]
    fn delayed_renewal_keeps_steering_continuous_and_loss_has_a_fixed_bound() {
        let mut round = round();
        assert!(round.input("round", "a", 1, 1, 4_000));
        assert_eq!(round.view("pulse-dash", 4_350, None).scores[0].score, 7);
        assert!(round.input("round", "a", 2, 1, 4_350));
        let view = round.view("pulse-dash", 4_700, None);
        assert_eq!(view.data["lease_ticks"], 8);
        assert_eq!(view.scores[0].score, 14);
        assert_eq!(view.next_refresh_at, Some(4_750));
        assert_eq!(round.view("pulse-dash", 4_750, None).scores[0].score, 15);
        assert_eq!(round.view("pulse-dash", 16_000, None).scores[0].score, 15);
        assert!(round.input("round", "a", 3, 1, 4_700));
        assert!(round.input("round", "a", 4, NEUTRAL, 4_750));
        assert_eq!(round.view("pulse-dash", 16_000, None).scores[0].score, 15);
    }

    #[test]
    fn steering_moves_over_ticks_and_invalid_persisted_state_is_rejected() {
        let mut round = round();
        assert!(round.input("round", "b", 1, 0, 4_000));
        assert_eq!(round.view("pulse-dash", 4_050, None).data["players"][1]["position"], 75);
        assert_eq!(round.view("pulse-dash", 4_200, None).data["players"][1]["position"], 0);
        let state = serde_json::to_value(&round).unwrap();
        for (pointer, value) in [
            ("/offset", serde_json::json!(3)),
            ("/players/1/position", serde_json::json!(201)),
            ("/players/1/tick", serde_json::json!(241)),
            ("/players/1/lease_until", serde_json::json!(999)),
            ("/players/1/score", serde_json::json!(1)),
            ("/players/1/number", serde_json::json!(1)),
        ] {
            let mut invalid = state.clone();
            *invalid.pointer_mut(pointer).unwrap() = value;
            assert!(serde_json::from_value::<PartyRound>(invalid).is_err(), "{pointer}");
        }
    }
}
