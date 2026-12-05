use serde::{Deserialize, Serialize};

use super::rounds::{PartyRound, RoundView};

const INTERMISSION: i64 = 5_000;
const MAX_ROUNDS: usize = 8;

#[derive(Serialize, Deserialize)]
pub enum Session {
    Single(PartyRound),
    Playlist(Playlist),
}

#[derive(Serialize, Deserialize)]
pub struct Playlist {
    rounds: Vec<ScheduledRound>,
    roster: Vec<(String, u32)>,
    cancelled_at: Option<i64>,
}

#[derive(Serialize, Deserialize)]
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
        minutes: u32,
        id: String,
        now: i64,
        room_expires: i64,
        roster: Vec<(String, u32)>,
        seed: u32,
    ) -> Option<Self> {
        if !(1..=3).contains(&minutes) {
            return None;
        }
        let games = PartyRound::eligible(roster.len());
        let deadline = (now + i64::from(minutes) * 60_000).min(room_expires - 1);
        Self::build(id, now, deadline, roster, seed, &games)
    }

    fn build(
        id: String,
        now: i64,
        deadline: i64,
        roster: Vec<(String, u32)>,
        seed: u32,
        games: &[&str],
    ) -> Option<Self> {
        if games.len() < 2 {
            return None;
        }
        let offset = seed as usize % games.len();
        let mut cursor = now;
        let mut rounds = Vec::new();
        for index in 0..MAX_ROUNDS {
            let game = games[(offset + index) % games.len()];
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
            cursor = ends_at + INTERMISSION;
        }
        if rounds.len() < 2 {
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
            count += 1;
            let result = round.round.view(round.ends_at, None);
            for score in &mut scores {
                if let Some(entry) = result.scores.iter().find(|entry| entry.id == score.id)
                    && entry.score > 0
                {
                    score.points += 1 + result.scores.iter().filter(|other| other.score < entry.score).count() as u32;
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
    fn schedule_respects_budget_and_transitions_at_server_boundaries() {
        let mut playlist = Playlist::build("p".into(), 0, 60_000, roster(), 1, &["brain-battle", "fast-tap"]).unwrap();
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
        let mut playlist = Playlist::build("p".into(), 0, 60_000, roster(), 1, &["brain-battle", "fast-tap"]).unwrap();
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
        assert!(Playlist::build("p".into(), 0, 20_000, roster(), 1, &["brain-battle", "fast-tap"]).is_none());
        assert!(Playlist::new(4, "p".into(), 0, 300_000, roster(), 1).is_none());
        assert!(Playlist::new(1, "p".into(), 0, 120_000, vec![], 1).is_none());
        let extended = Playlist::new(3, "p".into(), 0, 300_000, roster(), 1).unwrap();
        assert!(extended.rounds.len() <= MAX_ROUNDS);
        assert!(extended.end() <= 180_000);
    }
}
