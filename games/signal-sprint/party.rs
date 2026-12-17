use serde::{Deserialize, Serialize};

use super::{CompletedOutcome, CompletedTeam, RoundView, teams::TeamRoster, valid_roster};

const COUNTDOWN_MS: i64 = 3_000;
const GOAL: u32 = 6;
const MAX_ATTEMPTS: u32 = 12;
pub const TOTAL_DURATION_MS: i64 = 33_000;

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PartyRound {
    id: String,
    starts_at: i64,
    ends_at: i64,
    seed: u32,
    progress: [u32; 2],
    teams: TeamRoster,
}

#[derive(Serialize)]
struct TeamView {
    number: usize,
    progress: u32,
    turn: u32,
    sequence: u32,
    target: u32,
}

#[derive(Serialize)]
struct RaceView {
    teams: [TeamView; 2],
    goal: u32,
    own_team: Option<usize>,
    can_act: bool,
    winner: Option<u32>,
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
            progress: [0; 2],
            teams: TeamRoster::new(players),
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
            .teams
            .scores([0, 0])
            .into_iter()
            .map(|score| (score.id, score.number))
            .collect();
        if roster.len() != 4 || !valid_roster(&roster) {
            return None;
        }
        let mut done = true;
        for team in 0..2 {
            let attempts = self.teams.order(team).sequence();
            let progress = self.progress[team];
            if attempts > MAX_ATTEMPTS || progress > GOAL || progress > attempts {
                return None;
            }
            done = done && (progress == GOAL || attempts == MAX_ATTEMPTS);
        }
        Some(done)
    }

    pub fn active(&self, now: i64) -> bool {
        now < self.ends_at
    }

    fn target(&self, team: usize) -> u32 {
        let value = self
            .seed
            .wrapping_add(self.teams.order(team).next_sequence().wrapping_mul(0x9e37_79b9));
        (value ^ (value >> 16)) % 4
    }

    fn playing(&self, team: usize, now: i64) -> bool {
        now >= self.starts_at
            && self.active(now)
            && self.progress[team] < GOAL
            && self.teams.order(team).next_sequence() <= MAX_ATTEMPTS
    }

    pub fn input(&mut self, id: &str, player: &str, sequence: u32, value: u32, now: i64) -> bool {
        let Some(team) = self.teams.team(player) else {
            return false;
        };
        if id != self.id || !self.playing(team, now) || value >= 4 {
            return false;
        }
        let correct = self.target(team) == value;
        if !self.teams.advance(player, sequence) {
            return false;
        }
        if correct {
            self.progress[team] += 1;
        }
        true
    }

    fn winner(&self) -> Option<u32> {
        match self.progress[0].cmp(&self.progress[1]) {
            std::cmp::Ordering::Greater => Some(1),
            std::cmp::Ordering::Less => Some(2),
            std::cmp::Ordering::Equal => None,
        }
    }

    pub(super) fn completed_outcome(&self) -> CompletedOutcome {
        CompletedOutcome::Team {
            teams: std::array::from_fn(|index| CompletedTeam {
                number: index as u32 + 1,
                players: self.teams.order(index).scores(0).into_iter().map(Into::into).collect(),
                score: self.progress[index],
            }),
            winner: self.winner(),
        }
    }

    pub fn view(&self, game: &'static str, now: i64, viewer: Option<&str>) -> RoundView {
        let own = viewer.and_then(|id| self.teams.team(id));
        let winner = (!self.active(now)).then(|| self.winner().unwrap_or(0));
        let teams = std::array::from_fn(|index| TeamView {
            number: index + 1,
            progress: self.progress[index],
            turn: self.teams.order(index).current_number(),
            sequence: self.teams.order(index).next_sequence(),
            target: self.target(index),
        });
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
            scores: self.teams.scores(self.progress),
            data: serde_json::to_value(RaceView {
                teams,
                goal: GOAL,
                own_team: own.map(|index| index + 1),
                can_act: own.is_some_and(|index| self.playing(index, now) && self.teams.order(index).can_act(viewer)),
                winner,
            })
            .expect("team projection"),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn team_scores_and_turns_are_independent_and_winner_is_authoritative() {
        let mut race = PartyRound::new(
            "round".into(),
            0,
            vec![("a".into(), 1), ("b".into(), 2), ("c".into(), 3), ("d".into(), 4)],
            42,
        );
        let target = race.target(0);
        assert_eq!(target, race.target(1));
        assert!(!race.input("round", "c", 1, target, 3_000));
        assert!(!race.input("round", "a", 1, target, 2_999));
        assert!(race.input("round", "a", 1, target, 3_000));
        assert!(race.input("round", "b", 1, target, 3_000));
        assert!(!race.input("round", "a", 2, race.target(0), 3_100));
        assert!(race.input("round", "c", 2, race.target(0), 3_100));
        assert_eq!(race.progress, [2, 1]);
        assert!(!race.input("round", "c", 2, race.target(0), 3_200));
        assert!(!race.input("round", "d", 2, race.target(1), TOTAL_DURATION_MS));
        let host = race.view("signal-sprint", TOTAL_DURATION_MS, None);
        assert_eq!(host.data["winner"], 1);
        let CompletedOutcome::Team { teams, winner } = race.completed_outcome() else {
            panic!("expected team outcome");
        };
        assert_eq!(winner, Some(1));
        assert_eq!(teams[0].score, 2);
        assert_eq!(teams[1].score, 1);
        assert_eq!(
            teams[0].players.iter().map(|player| player.number).collect::<Vec<_>>(),
            [1, 3]
        );
        assert_eq!(
            teams[1].players.iter().map(|player| player.number).collect::<Vec<_>>(),
            [2, 4]
        );
        assert_eq!(host.data["own_team"], serde_json::Value::Null);
        assert_eq!(host.data["can_act"], false);
        let stored = serde_json::to_value(&race).unwrap();
        let restored: PartyRound = serde_json::from_value(stored).unwrap();
        assert_eq!(restored.view("signal-sprint", TOTAL_DURATION_MS, None).data, host.data);
    }
}
