use serde::{Deserialize, Serialize};

use super::rounds::{CompletedOutcome, PartyRound, RoundView};

pub(super) const MIN_ROUNDS: usize = 2;
pub(super) const MAX_ROUNDS: usize = 16;
pub(super) const MAX_SELECTED_GAMES: usize = 8;
pub(super) const MAX_SELECTION_BYTES: usize = 512;

pub struct PlaylistOptions {
    pub minutes: u32,
    pub break_seconds: u32,
    pub games: String,
}

impl PlaylistOptions {
    fn selected(&self, eligible: &[&'static str]) -> Option<Vec<&'static str>> {
        if ![1, 3, 5].contains(&self.minutes)
            || ![5, 10, 15].contains(&self.break_seconds)
            || self.games.len() > MAX_SELECTION_BYTES
        {
            return None;
        }
        let mut selected = Vec::new();
        for id in self.games.split(',') {
            let game = eligible.iter().copied().find(|game| *game == id)?;
            if selected.contains(&game) || selected.len() == MAX_SELECTED_GAMES {
                return None;
            }
            selected.push(game);
        }
        (!selected.is_empty()).then_some(selected)
    }
}

#[derive(Serialize, Deserialize)]
pub enum Session {
    Single(PartyRound),
    Playlist(Playlist),
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Playlist {
    rounds: Vec<ScheduledRound>,
    roster: Vec<(String, u32)>,
    #[serde(deserialize_with = "Option::deserialize")]
    cancelled_at: Option<i64>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct ScheduledRound {
    starts_at: i64,
    ends_at: i64,
    round: PartyRound,
}

#[derive(Serialize)]
pub struct PlaylistView {
    pub current: usize,
    pub completed: usize,
    pub games: Vec<&'static str>,
    pub ends_at: i64,
    pub next_round_at: Option<i64>,
    pub finished: bool,
    pub cancelled: bool,
    pub scores: Vec<PlaylistScore>,
}

#[derive(Serialize)]
pub struct PlaylistScore {
    pub id: String,
    pub number: u32,
    pub points: u32,
}

impl Session {
    pub fn active(&self, now: i64) -> bool {
        match self {
            Self::Single(round) => round.active(now),
            Self::Playlist(playlist) => playlist.active(now),
        }
    }

    pub fn playlist_active(&self, now: i64) -> bool {
        matches!(self, Self::Playlist(playlist) if playlist.active(now))
    }

    pub fn input(&mut self, id: &str, player: &str, sequence: u32, value: u32, now: i64) -> bool {
        match self {
            Self::Single(round) => round.input(id, player, sequence, value, now),
            Self::Playlist(playlist) => playlist.input(id, player, sequence, value, now),
        }
    }

    pub fn round_view(&self, now: i64, viewer: Option<&str>) -> Option<RoundView> {
        match self {
            Self::Single(round) => Some(round.view(now, viewer)),
            Self::Playlist(playlist) => playlist.round_view(now, viewer),
        }
    }

    pub fn playlist_view(&self, now: i64) -> Option<PlaylistView> {
        match self {
            Self::Single(_) => None,
            Self::Playlist(playlist) => Some(playlist.view(now)),
        }
    }
}

impl Playlist {
    pub fn new(
        options: &PlaylistOptions,
        id: String,
        now: i64,
        room_expires: i64,
        roster: Vec<(String, u32)>,
        seed: u32,
    ) -> Option<Self> {
        let eligible = PartyRound::playlist_eligible(roster.len());
        let games = options.selected(&eligible)?;
        let deadline = (now + i64::from(options.minutes) * 60_000).min(room_expires - 1);
        Self::build(
            id,
            now,
            deadline,
            roster,
            seed,
            &games,
            i64::from(options.break_seconds) * 1_000,
        )
    }

    fn build(
        id: String,
        now: i64,
        deadline: i64,
        roster: Vec<(String, u32)>,
        seed: u32,
        games: &[&str],
        intermission: i64,
    ) -> Option<Self> {
        if games.is_empty() {
            return None;
        }
        let mut cursor = now;
        let mut rounds = Vec::new();
        for index in 0..MAX_ROUNDS {
            let game = games[index % games.len()];
            let ends_at = cursor + PartyRound::duration(game)?;
            if ends_at > deadline {
                break;
            }
            let round = PartyRound::new(
                game,
                format!("{id}-{index}"),
                cursor,
                roster.clone(),
                seed.wrapping_add(index as u32),
            )?;
            rounds.push(ScheduledRound {
                starts_at: cursor,
                ends_at,
                round,
            });
            cursor = ends_at + intermission;
        }
        if rounds.len() < MIN_ROUNDS {
            return None;
        }
        Some(Self {
            rounds,
            roster,
            cancelled_at: None,
        })
    }

    fn end(&self) -> i64 {
        self.cancelled_at
            .unwrap_or(self.rounds.last().expect("nonempty playlist").ends_at)
    }

    fn active(&self, now: i64) -> bool {
        self.cancelled_at.is_none() && now < self.end()
    }

    pub fn cancel(&mut self, now: i64) -> bool {
        if !self.active(now) {
            return false;
        }
        self.cancelled_at = Some(now);
        true
    }

    fn index(&self, now: i64) -> usize {
        self.rounds
            .iter()
            .rposition(|round| round.starts_at <= now)
            .unwrap_or(0)
    }

    fn next_round(&self, now: i64) -> Option<i64> {
        self.active(now)
            .then(|| self.rounds.get(self.index(now) + 1).map(|round| round.starts_at))
            .flatten()
    }

    fn input(&mut self, id: &str, player: &str, sequence: u32, value: u32, now: i64) -> bool {
        if !self.active(now) {
            return false;
        }
        let index = self.index(now);
        self.rounds[index].round.input(id, player, sequence, value, now)
    }

    fn round_view(&self, now: i64, viewer: Option<&str>) -> Option<RoundView> {
        if self.cancelled_at.is_some() {
            return None;
        }
        let mut view = self.rounds[self.index(now)].round.view(now, viewer);
        if let Some(next) = self.next_round(now) {
            view.next_refresh_at = Some(view.next_refresh_at.map_or(next, |boundary| boundary.min(next)));
        }
        Some(view)
    }

    fn view(&self, now: i64) -> PlaylistView {
        let cutoff = now.min(self.end());
        let completed = self.rounds.iter().take_while(|round| round.ends_at <= cutoff);
        let mut scores: Vec<_> = self
            .roster
            .iter()
            .map(|(id, number)| PlaylistScore {
                id: id.clone(),
                number: *number,
                points: 0,
            })
            .collect();
        let mut count = 0;
        for round in completed {
            let Some(result) = round.round.completed_result(cutoff) else {
                continue;
            };
            let CompletedOutcome::Competitive { scores: round_scores } = result.outcome else {
                continue;
            };
            count += 1;
            for score in &mut scores {
                if let Some(entry) = round_scores.iter().find(|entry| entry.id == score.id)
                    && entry.score > 0
                {
                    score.points += 1 + round_scores.iter().filter(|other| other.score < entry.score).count() as u32;
                }
            }
        }
        scores.sort_by_key(|score| (std::cmp::Reverse(score.points), score.number));
        PlaylistView {
            current: self.index(cutoff) + 1,
            completed: count,
            games: self.rounds.iter().map(|round| round.round.game()).collect(),
            ends_at: self.end(),
            next_round_at: self.next_round(now),
            finished: !self.active(now),
            cancelled: self.cancelled_at.is_some(),
            scores,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn roster() -> Vec<(String, u32)> {
        vec![("a".into(), 1), ("b".into(), 2)]
    }

    #[test]
    fn cooperative_rounds_cannot_enter_individual_ranked_playlists() {
        assert!(PartyRound::eligible(2).contains(&"circuit-relay"));
        assert!(!PartyRound::playlist_eligible(2).contains(&"circuit-relay"));
        assert!(PartyRound::eligible(4).contains(&"signal-sprint"));
        assert!(!PartyRound::playlist_eligible(4).contains(&"signal-sprint"));
        let options = PlaylistOptions {
            minutes: 3,
            break_seconds: 5,
            games: "circuit-relay,fast-tap".into(),
        };
        assert!(Playlist::new(&options, "p".into(), 0, 180_000, roster(), 1).is_none());
    }

    #[test]
    fn stored_playlist_rejects_missing_and_obsolete_fields() {
        let playlist =
            Playlist::build("p".into(), 0, 60_000, roster(), 1, &["fast-tap", "brain-battle"], 5_000).unwrap();
        let canonical = serde_json::to_value(playlist).unwrap();
        let restored: Playlist = serde_json::from_value(canonical.clone()).unwrap();
        assert_eq!(serde_json::to_value(restored).unwrap(), canonical);

        let mut extra = canonical.clone();
        extra["obsolete"] = serde_json::json!(true);
        assert!(serde_json::from_value::<Playlist>(extra).is_err());

        let mut missing = canonical.clone();
        missing.as_object_mut().unwrap().remove("cancelled_at");
        assert!(serde_json::from_value::<Playlist>(missing).is_err());

        let mut round = canonical;
        round["rounds"][0]["obsolete"] = serde_json::json!(true);
        assert!(serde_json::from_value::<Playlist>(round).is_err());
    }

    #[test]
    fn schedule_respects_budget_and_transitions_at_server_boundaries() {
        let mut playlist =
            Playlist::build("p".into(), 0, 60_000, roster(), 1, &["fast-tap", "brain-battle"], 5_000).unwrap();
        let start = playlist.view(0);
        assert_eq!(start.games, ["fast-tap", "brain-battle"]);
        assert_eq!(start.ends_at, 45_000);
        assert_eq!(start.current, 1);
        assert_eq!(start.completed, 0);
        assert!(!playlist.input("p-0", "a", 1, 0, 2_999));
        assert!(playlist.input("p-0", "a", 1, 0, 3_000));
        assert!(playlist.input("p-0", "a", 2, 0, 3_100));
        assert!(playlist.input("p-0", "b", 1, 0, 3_100));
        assert_eq!(playlist.view(12_999).scores[0].points, 0);
        let between = playlist.view(13_000);
        assert_eq!(between.completed, 1);
        assert_eq!(between.scores[0].id, "a");
        assert_eq!(between.scores[0].points, 2);
        assert_eq!(between.scores[1].points, 1);
        assert_eq!(playlist.round_view(13_000, None).unwrap().next_refresh_at, Some(18_000));
        assert_eq!(playlist.round_view(17_999, None).unwrap().id, "p-0");
        assert_eq!(playlist.round_view(18_000, None).unwrap().id, "p-1");
        assert!(!playlist.input("p-0", "a", 3, 0, 21_000));
        assert!(!playlist.input("p-1", "other", 1, 0, 21_000));
        assert!(playlist.input("p-1", "a", 1, 0, 21_000));
        assert_eq!(playlist.view(21_000).scores[0].points, 2);
        assert!(playlist.view(45_000).finished);
        assert_eq!(playlist.view(45_000).completed, 2);
        assert!(!playlist.input("p-1", "a", 2, 0, 45_000));
        assert!(!playlist.cancel(45_000));
    }

    #[test]
    fn cancellation_preserves_completed_results_and_discards_unfinished_round() {
        let mut playlist =
            Playlist::build("p".into(), 0, 60_000, roster(), 1, &["fast-tap", "brain-battle"], 5_000).unwrap();
        assert!(playlist.input("p-0", "a", 1, 0, 3_000));
        assert!(playlist.cancel(18_500));
        let result = playlist.view(100_000);
        assert!(result.cancelled && result.finished);
        assert_eq!(result.completed, 1);
        assert_eq!(result.ends_at, 18_500);
        assert_eq!(result.scores[0].points, 2);
        assert!(playlist.round_view(100_000, None).is_none());
        assert!(!playlist.input("p-1", "a", 1, 0, 21_000));
        assert!(!playlist.cancel(20_000));
        assert!(Playlist::build("p".into(), 0, 20_000, roster(), 1, &["fast-tap", "brain-battle"], 5_000).is_none());
        let options = PlaylistOptions {
            minutes: 5,
            break_seconds: 10,
            games: "fast-tap,brain-battle".into(),
        };
        assert!(Playlist::new(&options, "p".into(), 0, 300_000, vec![], 1).is_none());
        let extended = Playlist::new(&options, "p".into(), 0, 300_000, roster(), 1).unwrap();
        assert!(extended.rounds.len() > 8 && extended.rounds.len() <= MAX_ROUNDS);
        assert!(extended.end() < 300_000);
        assert_eq!(extended.rounds[1].starts_at, extended.rounds[0].ends_at + 10_000);
        assert_eq!(extended.view(0).games[..2], ["fast-tap", "brain-battle"]);
    }

    #[test]
    fn preferences_validate_selection_order_breaks_and_time_budget() {
        let mut options = PlaylistOptions {
            minutes: 1,
            break_seconds: 15,
            games: "fast-tap".into(),
        };
        let single = Playlist::new(&options, "p".into(), 0, 120_000, roster(), 1).unwrap();
        assert_eq!(single.view(0).games, ["fast-tap", "fast-tap"]);
        assert_eq!(single.end(), 41_000);
        options.games = "brain-battle".into();
        assert!(Playlist::new(&options, "p".into(), 0, 120_000, roster(), 1).is_none());
        options.break_seconds = 5;
        let quiz = Playlist::new(&options, "p".into(), 0, 120_000, roster(), 1).unwrap();
        assert_eq!(quiz.end(), 59_000);
        for games in ["", "sudoku", "fast-tap,fast-tap", "fast-tap,"] {
            options.games = games.into();
            assert!(Playlist::new(&options, "p".into(), 0, 120_000, roster(), 1).is_none());
        }
        options.games = "fast-tap".into();
        options.minutes = 4;
        assert!(Playlist::new(&options, "p".into(), 0, 120_000, roster(), 1).is_none());
        options.minutes = 5;
        options.break_seconds = 0;
        assert!(Playlist::new(&options, "p".into(), 0, 300_000, roster(), 1).is_none());
        options.break_seconds = 5;
        let bounded = Playlist::new(&options, "p".into(), 0, 1_000_000, roster(), 1).unwrap();
        assert_eq!(bounded.rounds.len(), MAX_ROUNDS);
        assert!(bounded.end() <= 300_000);
        assert!(Playlist::new(&options, "p".into(), 0, 20_000, roster(), 1).is_none());
    }
}
