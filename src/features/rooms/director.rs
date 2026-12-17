use serde::{Deserialize, Serialize};

use super::rounds::{
    CompletedOutcome, CompletedParticipant, CompletedRound, PartyRound, RoundView, rank_scores, team_participants,
    valid_roster,
};
use crate::features::catalog::Relationship;

pub(super) const MIN_ROUNDS: usize = 2;
pub(super) const MAX_ROUNDS: usize = 16;
pub(super) const MAX_SELECTED_GAMES: usize = 8;
pub(super) const MAX_SELECTION_BYTES: usize = 512;
pub(super) const TOURNAMENT_PLAYER_COUNT: usize = 4;
pub(super) const TOURNAMENT_MATCH_COUNT: usize = 6;
pub(super) const TOURNAMENT_BREAK_MS: i64 = 5_000;
const TOURNAMENT_MAX_DURATION_MS: i64 = 300_000;

fn tournament_pairs() -> [[usize; 2]; TOURNAMENT_MATCH_COUNT] {
    [[0, 1], [2, 3], [0, 2], [1, 3], [0, 3], [1, 2]]
}

fn tournament_total_duration(game: &str) -> Option<i64> {
    if !PartyRound::eligible(2).contains(&game)
        || PartyRound::relationship(game) != Some(Relationship::Competitive)
        || crate::features::catalog::find(game)?.party_timing()
            != Some(crate::features::catalog::Timing::TimedRound)
    {
        return None;
    }
    let duration = PartyRound::duration(game)?;
    if duration <= 0 {
        return None;
    }
    let breaks = TOURNAMENT_BREAK_MS.checked_mul((TOURNAMENT_MATCH_COUNT - 1) as i64)?;
    let total = duration
        .checked_mul(TOURNAMENT_MATCH_COUNT as i64)?
        .checked_add(breaks)?;
    (total <= TOURNAMENT_MAX_DURATION_MS).then_some(total)
}

pub(super) fn tournament_games() -> Vec<(&'static str, i64)> {
    PartyRound::eligible(2)
        .into_iter()
        .filter_map(|game| tournament_total_duration(game).map(|duration| (game, duration)))
        .collect()
}

fn round_robin_match_points(first: u32, second: u32) -> (u32, u32) {
    if first > second {
        (3, 0)
    } else if second > first {
        (0, 3)
    } else if first > 0 {
        (1, 1)
    } else {
        (0, 0)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum PlaylistFormat {
    Series,
    RoundRobin,
}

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

#[derive(Serialize)]
pub struct Playlist {
    format: PlaylistFormat,
    rounds: Vec<ScheduledRound>,
    roster: Vec<(String, u32)>,
    cancelled_at: Option<i64>,
}

impl<'de> Deserialize<'de> for Playlist {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        #[derive(Deserialize)]
        #[serde(deny_unknown_fields)]
        struct Stored {
            format: PlaylistFormat,
            rounds: Vec<ScheduledRound>,
            roster: Vec<(String, u32)>,
            #[serde(deserialize_with = "Option::deserialize")]
            cancelled_at: Option<i64>,
        }

        let Stored {
            format,
            rounds,
            roster,
            cancelled_at,
        } = Stored::deserialize(deserializer)?;
        let playlist = Self {
            format,
            rounds,
            roster,
            cancelled_at,
        };
        if !playlist.valid() {
            return Err(serde::de::Error::custom("invalid playlist schedule or roster"));
        }
        Ok(playlist)
    }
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
    pub format: PlaylistFormat,
    pub matches: Option<Vec<[u32; 2]>>,
    pub current: usize,
    pub completed: usize,
    pub games: Vec<&'static str>,
    pub ends_at: i64,
    pub next_round_at: Option<i64>,
    pub finished: bool,
    pub cancelled: bool,
    #[serde(flatten)]
    standings: Standings,
}

#[derive(Serialize)]
#[serde(tag = "relationship", rename_all = "kebab-case")]
enum Standings {
    Competitive { scores: Vec<PlaylistScore> },
    Cooperative { goals_completed: u32 },
    Team { teams: [PlaylistTeam; 2], draws: u32 },
}

#[derive(Serialize)]
struct PlaylistTeam {
    number: u32,
    players: Vec<CompletedParticipant>,
    wins: u32,
}

#[derive(Serialize)]
pub struct PlaylistScore {
    pub id: String,
    pub number: u32,
    pub points: u32,
    pub rank: u32,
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

    pub fn tick(&mut self, round_id: &str, now: i64) {
        match self {
            Self::Single(round) if round.id() == round_id => round.tick(now),
            Self::Playlist(playlist) => {
                if let Some(scheduled) = playlist.rounds.iter_mut().find(|round| round.round.id() == round_id) {
                    scheduled.round.tick(now);
                }
            }
            Self::Single(_) => {}
        }
    }

    /// Replace one round's authoritative state from `source` while preserving every other
    /// canonical field. Returns false when the round no longer exists in both sessions.
    pub fn replace_round(&mut self, source: &Self, round_id: &str) -> bool {
        fn copy(source: &PartyRound, round_id: &str) -> Option<PartyRound> {
            (source.id() == round_id)
                .then(|| serde_json::from_value(serde_json::to_value(source).ok()?).ok())
                .flatten()
        }

        match (self, source) {
            (Self::Single(destination), Self::Single(origin)) => {
                let Some(round) = copy(origin, round_id) else {
                    return false;
                };
                if destination.starts_at() != origin.starts_at() || destination.ends_at() != origin.ends_at() {
                    return false;
                }
                *destination = round;
                true
            }
            (Self::Playlist(destination), Self::Playlist(origin)) => {
                let Some(from) = origin
                    .rounds
                    .iter()
                    .find(|round| round.round.id() == round_id)
                    .and_then(|round| copy(&round.round, round_id))
                else {
                    return false;
                };
                let Some(into) = destination.rounds.iter_mut().find(|round| round.round.id() == round_id) else {
                    return false;
                };
                if into.round.starts_at() != from.starts_at() || into.round.ends_at() != from.ends_at() {
                    return false;
                }
                into.round = from;
                true
            }
            _ => false,
        }
    }

    /// Realtime rounds whose deadline has passed. The canonical session may only be replaced
    /// after each of them has a fenced authoritative terminal checkpoint.
    pub fn pending_finalizations(&self, now: i64) -> Vec<String> {
        match self {
            Self::Single(round) => {
                if super::rounds::realtime_party(round.game()) && round.ends_at() <= now {
                    vec![round.id().to_owned()]
                } else {
                    Vec::new()
                }
            }
            Self::Playlist(playlist) => playlist
                .rounds
                .iter()
                .filter(|round| {
                    super::rounds::realtime_party(round.round.game())
                        && round.round.ends_at() <= now.min(playlist.end())
                })
                .map(|round| round.round.id().to_owned())
                .collect(),
        }
    }

    /// Every realtime round that has not ended, with its authoritative start. Used to index
    /// rounds for the cross-process actor sweep.
    pub fn realtime_schedule(&self, now: i64) -> Vec<(String, i64)> {
        match self {
            Self::Single(round) => {
                if super::rounds::realtime_party(round.game()) && round.ends_at() > now {
                    vec![(round.id().to_owned(), round.starts_at())]
                } else {
                    Vec::new()
                }
            }
            Self::Playlist(playlist) => playlist
                .rounds
                .iter()
                .filter(|round| {
                    playlist.cancelled_at.is_none()
                        && super::rounds::realtime_party(round.round.game())
                        && round.round.ends_at() > now
                })
                .map(|round| (round.round.id().to_owned(), round.starts_at))
                .collect(),
        }
    }

    pub fn round_view(&self, now: i64, viewer: Option<&str>) -> Option<RoundView> {
        match self {
            Self::Single(round) => Some(round.view(now, viewer)),
            Self::Playlist(playlist) => playlist.round_view(now, viewer),
        }
    }

    /// The view for one exact round, including a completed round in a playlist.
    pub fn round_view_by_id(&self, id: &str, now: i64) -> Option<RoundView> {
        match self {
            Self::Single(round) => (round.id() == id).then(|| round.view(now, None)),
            Self::Playlist(playlist) => playlist
                .rounds
                .iter()
                .find(|round| round.round.id() == id)
                .map(|round| round.round.view(now, None)),
        }
    }

    /// Whether the canonical session still authorizes this round's actor. A cancelled playlist,
    /// replaced session or removed round must fail the actor closed.
    pub fn allows_round(&self, id: &str) -> bool {
        match self {
            Self::Single(round) => round.id() == id,
            Self::Playlist(playlist) => playlist.rounds.iter().any(|round| {
                round.round.id() == id && playlist.cancelled_at.is_none_or(|cutoff| round.ends_at <= cutoff)
            }),
        }
    }

    pub(super) fn completed_view(&self, now: i64) -> Option<CompletedRound> {
        match self {
            Self::Single(round) => round.completed_result(now),
            Self::Playlist(playlist) => {
                let cutoff = now.min(playlist.end());
                let round = &playlist.rounds[playlist.index(cutoff)];
                if playlist.cancelled_at.is_none() {
                    round.round.completed_result(cutoff)
                } else {
                    playlist
                        .rounds
                        .iter()
                        .rev()
                        .find_map(|round| round.round.completed_result(cutoff))
                }
            }
        }
    }

    pub(super) fn completed_results(&self, now: i64) -> Vec<CompletedRound> {
        match self {
            Self::Single(round) => round.completed_result(now).into_iter().collect(),
            Self::Playlist(playlist) => playlist.completed_results(now).collect(),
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
    fn valid_round_robin(&self) -> bool {
        if self.rounds.len() != TOURNAMENT_MATCH_COUNT
            || self.roster.len() != TOURNAMENT_PLAYER_COUNT
            || !valid_roster(&self.roster)
            || self.roster.windows(2).any(|pair| pair[0].1 >= pair[1].1)
        {
            return false;
        }
        let first = &self.rounds[0];
        let last = &self.rounds[self.rounds.len() - 1];
        if !last
            .ends_at
            .checked_sub(first.starts_at)
            .is_some_and(|duration| (1..=TOURNAMENT_MAX_DURATION_MS).contains(&duration))
            || self
                .cancelled_at
                .is_some_and(|at| at < first.starts_at || at >= last.ends_at)
        {
            return false;
        }
        let game = first.round.game();
        let Some(duration) = PartyRound::duration(game) else {
            return false;
        };
        if tournament_total_duration(game).is_none() {
            return false;
        }
        let mut ids = std::collections::HashSet::new();
        for (index, scheduled) in self.rounds.iter().enumerate() {
            if scheduled.round.game() != game
                || scheduled.ends_at.checked_sub(scheduled.starts_at) != Some(duration)
                || (index > 0
                    && scheduled.starts_at.checked_sub(self.rounds[index - 1].ends_at)
                        != Some(TOURNAMENT_BREAK_MS))
            {
                return false;
            }
            let view = scheduled.round.view(i64::MAX, None);
            if view.ends_at != scheduled.ends_at
                || view.starts_at < scheduled.starts_at
                || view.starts_at >= view.ends_at
                || view.id.is_empty()
                || !ids.insert(view.id)
            {
                return false;
            }
            let pair = tournament_pairs()[index];
            let expected = vec![self.roster[pair[0]].clone(), self.roster[pair[1]].clone()];
            let mut participants: Vec<_> = view.scores.into_iter().map(|score| (score.id, score.number)).collect();
            participants.sort_by_key(|(_, number)| *number);
            if participants != expected {
                return false;
            }
        }
        true
    }

    fn valid(&self) -> bool {
        if self.format == PlaylistFormat::RoundRobin {
            return self.valid_round_robin();
        }
        if !(MIN_ROUNDS..=MAX_ROUNDS).contains(&self.rounds.len())
            || self.roster.is_empty()
            || self.roster.len() > 8
            || !valid_roster(&self.roster)
        {
            return false;
        }
        let first = &self.rounds[0];
        let last = &self.rounds[self.rounds.len() - 1];
        if !last
            .ends_at
            .checked_sub(first.starts_at)
            .is_some_and(|duration| (1..=300_000).contains(&duration))
            || self
                .cancelled_at
                .is_some_and(|at| at < first.starts_at || at >= last.ends_at)
        {
            return false;
        }
        let relationship = PartyRound::relationship(first.round.game());
        let eligible = PartyRound::eligible(self.roster.len());
        let intermission = self.rounds[1].starts_at.checked_sub(first.ends_at);
        if !matches!(intermission, Some(5_000 | 10_000 | 15_000)) {
            return false;
        }
        let mut roster = self.roster.clone();
        roster.sort_by_key(|(_, number)| *number);
        let mut ids = std::collections::HashSet::new();
        let mut games = std::collections::HashSet::new();
        for (index, scheduled) in self.rounds.iter().enumerate() {
            let game = scheduled.round.game();
            if !eligible.contains(&game)
                || PartyRound::relationship(game) != relationship
                || scheduled.ends_at.checked_sub(scheduled.starts_at) != PartyRound::duration(game)
                || (index > 0 && scheduled.starts_at.checked_sub(self.rounds[index - 1].ends_at) != intermission)
            {
                return false;
            }
            games.insert(game);
            let view = scheduled.round.view(i64::MAX, None);
            if view.ends_at != scheduled.ends_at
                || view.starts_at < scheduled.starts_at
                || view.starts_at >= view.ends_at
                || view.id.is_empty()
                || !ids.insert(view.id)
            {
                return false;
            }
            let mut participants: Vec<_> = view.scores.into_iter().map(|score| (score.id, score.number)).collect();
            participants.sort_by_key(|(_, number)| *number);
            if participants != roster {
                return false;
            }
        }
        games.len() <= MAX_SELECTED_GAMES
    }

    pub fn new(
        options: &PlaylistOptions,
        id: String,
        now: i64,
        room_expires: i64,
        roster: Vec<(String, u32)>,
        seed: u32,
    ) -> Option<Self> {
        let eligible = PartyRound::eligible(roster.len());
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

    pub fn new_tournament(
        game: &str,
        id: String,
        now: i64,
        room_expires: i64,
        roster: Vec<(String, u32)>,
        seed: u32,
    ) -> Option<Self> {
        if roster.len() != TOURNAMENT_PLAYER_COUNT || !valid_roster(&roster) {
            return None;
        }
        let total = tournament_total_duration(game)?;
        let duration = PartyRound::duration(game)?;
        let final_end = now.checked_add(total)?;
        if final_end >= room_expires {
            return None;
        }
        let mut roster = roster;
        roster.sort_by_key(|(_, number)| *number);
        let mut cursor = now;
        let mut rounds = Vec::with_capacity(TOURNAMENT_MATCH_COUNT);
        for (index, pair) in tournament_pairs().iter().enumerate() {
            let ends_at = cursor.checked_add(duration)?;
            let players = vec![roster[pair[0]].clone(), roster[pair[1]].clone()];
            let round = PartyRound::new(
                game,
                format!("{id}-{index}"),
                cursor,
                players,
                seed.wrapping_add(index as u32),
            )?;
            rounds.push(ScheduledRound {
                starts_at: cursor,
                ends_at,
                round,
            });
            cursor = ends_at.checked_add(TOURNAMENT_BREAK_MS)?;
        }
        let playlist = Self {
            format: PlaylistFormat::RoundRobin,
            rounds,
            roster,
            cancelled_at: None,
        };
        playlist.valid().then_some(playlist)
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
        let relationship = PartyRound::relationship(games.first()?)?;
        if games
            .iter()
            .any(|game| PartyRound::relationship(game) != Some(relationship))
        {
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
        let playlist = Self {
            format: PlaylistFormat::Series,
            rounds,
            roster,
            cancelled_at: None,
        };
        playlist.valid().then_some(playlist)
    }

    fn end(&self) -> i64 {
        self.cancelled_at
            .unwrap_or(self.rounds.last().expect("nonempty playlist").ends_at)
    }

    fn active(&self, now: i64) -> bool {
        self.cancelled_at.is_none() && now < self.end()
    }

    pub fn cancel(&mut self, now: i64) -> bool {
        if !self.active(now) || now < self.rounds[0].starts_at {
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

    fn completed_results(&self, now: i64) -> impl Iterator<Item = CompletedRound> + '_ {
        let cutoff = now.min(self.end());
        self.rounds
            .iter()
            .take_while(move |round| round.ends_at <= cutoff)
            .filter_map(move |round| round.round.completed_result(cutoff))
    }

    fn view(&self, now: i64) -> PlaylistView {
        let cutoff = now.min(self.end());
        let mut standings = match PartyRound::relationship(self.rounds[0].round.game()).expect("party relationship") {
            Relationship::Competitive => Standings::Competitive {
                scores: self
                    .roster
                    .iter()
                    .map(|(id, number)| PlaylistScore {
                        id: id.clone(),
                        number: *number,
                        points: 0,
                        rank: 0,
                    })
                    .collect(),
            },
            Relationship::Cooperative => Standings::Cooperative { goals_completed: 0 },
            Relationship::Team => {
                let [a, b] = team_participants(&self.roster);
                Standings::Team {
                    teams: [
                        PlaylistTeam {
                            number: 1,
                            players: a,
                            wins: 0,
                        },
                        PlaylistTeam {
                            number: 2,
                            players: b,
                            wins: 0,
                        },
                    ],
                    draws: 0,
                }
            }
            Relationship::Solo => unreachable!("party relationship"),
        };
        let mut count = 0;
        for result in self.completed_results(now) {
            match (&mut standings, result.outcome) {
                (Standings::Competitive { scores }, CompletedOutcome::Competitive { scores: round_scores }) => {
                    if self.format == PlaylistFormat::RoundRobin {
                        if let [first, second] = round_scores.as_slice() {
                            let (first_points, second_points) = round_robin_match_points(first.score, second.score);
                            for (entry, points) in [(first, first_points), (second, second_points)] {
                                if let Some(score) = scores.iter_mut().find(|score| score.id == entry.id) {
                                    score.points += points;
                                }
                            }
                        }
                    } else {
                        for score in scores {
                            if let Some(entry) = round_scores.iter().find(|entry| entry.id == score.id)
                                && entry.score > 0
                            {
                                score.points +=
                                    1 + round_scores.iter().filter(|other| other.score < entry.score).count() as u32;
                            }
                        }
                    }
                }
                (Standings::Cooperative { goals_completed }, CompletedOutcome::Cooperative { progress, goal, .. }) => {
                    *goals_completed += u32::from(progress >= goal);
                }
                (Standings::Team { teams, draws }, CompletedOutcome::Team { winner, .. }) => {
                    if let Some(winner) = winner {
                        if let Some(team) = teams.iter_mut().find(|team| team.number == winner) {
                            team.wins += 1;
                        }
                    } else {
                        *draws += 1;
                    }
                }
                _ => continue,
            }
            count += 1;
        }
        if let Standings::Competitive { scores } = &mut standings {
            rank_scores(
                scores,
                |entry| entry.points,
                |entry| entry.number,
                |entry, rank| entry.rank = rank,
            );
        }
        let matches = (self.format == PlaylistFormat::RoundRobin).then(|| {
            let mut sorted = self.roster.clone();
            sorted.sort_by_key(|(_, number)| *number);
            tournament_pairs()
                .iter()
                .map(|pair| [sorted[pair[0]].1, sorted[pair[1]].1])
                .collect()
        });
        PlaylistView {
            format: self.format,
            matches,
            current: self.index(cutoff) + 1,
            completed: count,
            games: self.rounds.iter().map(|round| round.round.game()).collect(),
            ends_at: self.end(),
            next_round_at: self.next_round(now),
            finished: !self.active(now),
            cancelled: self.cancelled_at.is_some(),
            standings,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn roster() -> Vec<(String, u32)> {
        vec![("a".into(), 1), ("b".into(), 2)]
    }

    fn scores(view: &PlaylistView) -> &[PlaylistScore] {
        let Standings::Competitive { scores } = &view.standings else {
            panic!("expected competitive standings");
        };
        scores
    }

    fn tournament_roster() -> Vec<(String, u32)> {
        vec![("d".into(), 8), ("a".into(), 2), ("c".into(), 6), ("b".into(), 3)]
    }

    fn points_by_number(view: &PlaylistView, number: u32) -> (u32, u32) {
        let entry = scores(view).iter().find(|entry| entry.number == number).unwrap();
        (entry.points, entry.rank)
    }

    fn correct_option(tournament: &Playlist, index: usize, player: &str) -> u32 {
        let scheduled = &tournament.rounds[index];
        let round_id = scheduled.round.id().to_owned();
        let at = scheduled.round.starts_at();
        let ends_at = scheduled.ends_at;
        for option in 0..4 {
            let mut trial: Playlist = serde_json::from_value(serde_json::to_value(tournament).unwrap()).unwrap();
            assert!(trial.input(&round_id, player, 1, option, at));
            let score = trial
                .round_view(ends_at, None)
                .unwrap()
                .scores
                .into_iter()
                .find(|score| score.id == player)
                .unwrap()
                .score;
            if score > 0 {
                return option;
            }
        }
        panic!("no accepted correct Brain Battle option");
    }

    fn answer_correct(tournament: &mut Playlist, index: usize, player: &str) {
        let scheduled = &tournament.rounds[index];
        let round_id = scheduled.round.id().to_owned();
        let at = scheduled.round.starts_at();
        let option = correct_option(tournament, index, player);
        assert!(tournament.input(&round_id, player, 1, option, at));
    }

    #[test]
    fn group_playlists_are_homogeneous_and_aggregate_only_completed_rounds() {
        let mut options = PlaylistOptions {
            minutes: 3,
            break_seconds: 5,
            games: "circuit-relay,fast-tap".into(),
        };
        assert!(Playlist::new(&options, "p".into(), 0, 180_000, roster(), 1).is_none());
        options.games = "circuit-relay".into();
        let mut cooperative = Playlist::new(&options, "p".into(), 0, 180_000, roster(), 1).unwrap();
        for sequence in 1..=6 {
            let target = cooperative.round_view(3_000, None).unwrap().data["target"]
                .as_u64()
                .unwrap() as u32;
            let player = if sequence % 2 == 1 { "a" } else { "b" };
            assert!(cooperative.input("p-0", player, sequence, target, 3_000));
        }
        let before = serde_json::to_value(cooperative.view(32_999)).unwrap();
        assert_eq!(before["goals_completed"], 0);
        let after = serde_json::to_value(cooperative.view(33_000)).unwrap();
        assert_eq!(after["relationship"], "cooperative");
        assert_eq!(after["goals_completed"], 1);
        assert_eq!(after["completed"], 1);
        assert!(after.get("scores").is_none());
        assert!(cooperative.cancel(40_000));
        assert_eq!(
            serde_json::to_value(cooperative.view(180_000)).unwrap()["goals_completed"],
            1
        );

        options.games = "signal-sprint".into();
        assert!(Playlist::new(&options, "p".into(), 0, 180_000, roster(), 1).is_none());
        let players = vec![("d".into(), 8), ("a".into(), 2), ("c".into(), 6), ("b".into(), 3)];
        let mut team = Playlist::new(&options, "t".into(), 0, 180_000, players, 1).unwrap();
        let target = team.round_view(3_000, None).unwrap().data["teams"][0]["target"]
            .as_u64()
            .unwrap() as u32;
        assert!(team.input("t-0", "a", 1, target, 3_000));
        let after = serde_json::to_value(team.view(33_000)).unwrap();
        assert_eq!(after["relationship"], "team");
        assert_eq!(after["teams"][0]["wins"], 1);
        assert_eq!(after["teams"][0]["players"][1]["number"], 6);
        assert_eq!(after["teams"][1]["players"][1]["number"], 8);
        assert_eq!(after["teams"][1]["wins"], 0);
        assert_eq!(after["draws"], 0);
        let draw = serde_json::to_value(team.view(71_000)).unwrap();
        assert_eq!(draw["draws"], 1);
        assert_eq!(draw["teams"][0]["wins"], 1);
        assert!(team.cancel(72_000));
        let restored: Playlist = serde_json::from_value(serde_json::to_value(&team).unwrap()).unwrap();
        assert_eq!(
            serde_json::to_value(restored.view(180_000)).unwrap(),
            serde_json::to_value(team.view(180_000)).unwrap()
        );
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

        let mut round = canonical.clone();
        round["rounds"][0]["obsolete"] = serde_json::json!(true);
        assert!(serde_json::from_value::<Playlist>(round).is_err());

        for (pointer, value) in [
            ("/rounds", serde_json::json!([])),
            ("/roster", serde_json::json!([["a", 1], ["a", 2]])),
            ("/roster", serde_json::json!([["a", 1], ["other", 2]])),
            ("/rounds/0/ends_at", serde_json::json!(13_001)),
            ("/rounds/1/starts_at", serde_json::json!(12_000)),
            ("/rounds/0/round/state/ends_at", serde_json::json!(13_001)),
            ("/rounds/1/round/state/id", serde_json::json!("p-0")),
            ("/cancelled_at", serde_json::json!(-1)),
            ("/cancelled_at", serde_json::json!(45_000)),
        ] {
            let mut invalid = canonical.clone();
            *invalid.pointer_mut(pointer).unwrap() = value;
            assert!(serde_json::from_value::<Playlist>(invalid).is_err(), "{pointer}");
        }

        let group = Playlist::build("p".into(), 18_000, 100_000, roster(), 1, &["circuit-relay"], 5_000).unwrap();
        let mut mixed = canonical;
        mixed["rounds"][1] = serde_json::to_value(&group.rounds[0]).unwrap();
        assert!(serde_json::from_value::<Playlist>(mixed).is_err());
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
        assert_eq!(scores(&playlist.view(12_999))[0].points, 0);
        let between = playlist.view(13_000);
        assert_eq!(between.completed, 1);
        assert_eq!(scores(&between)[0].id, "a");
        assert_eq!(scores(&between)[0].points, 2);
        assert_eq!(scores(&between)[1].points, 1);
        assert_eq!(scores(&between)[0].rank, 1);
        assert_eq!(scores(&between)[1].rank, 2);
        assert_eq!(playlist.round_view(13_000, None).unwrap().next_refresh_at, Some(18_000));
        assert_eq!(playlist.round_view(17_999, None).unwrap().id, "p-0");
        assert_eq!(playlist.round_view(18_000, None).unwrap().id, "p-1");
        assert!(!playlist.input("p-0", "a", 3, 0, 21_000));
        assert!(!playlist.input("p-1", "other", 1, 0, 21_000));
        assert!(playlist.input("p-1", "a", 1, 0, 21_000));
        assert_eq!(scores(&playlist.view(21_000))[0].points, 2);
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
        assert_eq!(scores(&result)[0].points, 2);
        assert!(playlist.round_view(100_000, None).is_none());
        assert!(!playlist.input("p-1", "a", 1, 0, 21_000));
        assert!(!playlist.cancel(20_000));
        let session = Session::Playlist(playlist);
        let completed = session.completed_view(100_000).unwrap();
        assert_eq!(completed.ends_at, 13_000);
        assert_eq!(completed.game, "fast-tap");
        let history = session.completed_results(100_000);
        assert_eq!(history.len(), 1);
        assert_eq!(history[0].id, completed.id);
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
    fn cancelled_realtime_playlist_recovers_only_rounds_completed_before_cancellation() {
        let mut playlist = Playlist::build("p".into(), 0, 60_000, roster(), 1, &["fast-tap"], 5_000).unwrap();
        let first = playlist.rounds[0].round.id().to_owned();
        let second = playlist.rounds[1].round.id().to_owned();
        let cutoff = playlist.rounds[1].starts_at + 100;
        assert!(playlist.cancel(cutoff));
        let session = Session::Playlist(playlist);
        assert_eq!(session.pending_finalizations(60_000), vec![first.clone()]);
        assert!(session.realtime_schedule(60_000).is_empty());
        assert!(session.allows_round(&first));
        assert!(!session.allows_round(&second));
    }

    #[test]
    fn round_robin_points_cover_win_positive_draw_and_zero_draw() {
        assert_eq!(round_robin_match_points(2, 1), (3, 0));
        assert_eq!(round_robin_match_points(1, 2), (0, 3));
        assert_eq!(round_robin_match_points(1, 1), (1, 1));
        assert_eq!(round_robin_match_points(3, 3), (1, 1));
        assert_eq!(round_robin_match_points(0, 0), (0, 0));
        assert_eq!(tournament_total_duration("brain-battle"), Some(187_000));
        assert!(tournament_games().contains(&("brain-battle", 187_000)));
        assert!(tournament_games().iter().all(|(game, _)| *game != "fast-tap"));
    }

    #[test]
    fn round_robin_tournament_completes_six_deterministic_matches() {
        assert!(Playlist::new_tournament("brain-battle", "t".into(), 0, 187_000, tournament_roster(), 7).is_none());
        let mut tournament =
            Playlist::new_tournament("brain-battle", "t".into(), 0, 187_001, tournament_roster(), 7).unwrap();
        let initial = tournament.view(0);
        assert_eq!(initial.format, PlaylistFormat::RoundRobin);
        assert_eq!(
            initial.matches,
            Some(vec![[2, 3], [6, 8], [2, 6], [3, 8], [2, 8], [3, 6]])
        );
        assert_eq!(initial.games, vec!["brain-battle"; TOURNAMENT_MATCH_COUNT]);
        assert_eq!(initial.ends_at, 187_000);
        for number in [2, 3, 6, 8] {
            assert_eq!(
                initial
                    .matches
                    .as_ref()
                    .unwrap()
                    .iter()
                    .flatten()
                    .filter(|value| **value == number)
                    .count(),
                3
            );
        }
        assert_eq!(
            initial
                .matches
                .as_ref()
                .unwrap()
                .iter()
                .collect::<std::collections::HashSet<_>>()
                .len(),
            TOURNAMENT_MATCH_COUNT
        );

        answer_correct(&mut tournament, 0, "a");
        answer_correct(&mut tournament, 1, "c");
        answer_correct(&mut tournament, 1, "d");
        answer_correct(&mut tournament, 3, "b");
        answer_correct(&mut tournament, 4, "d");
        answer_correct(&mut tournament, 5, "c");

        let before_first_end = tournament.view(26_000);
        assert_eq!(before_first_end.completed, 0);
        assert!(scores(&before_first_end).iter().all(|entry| entry.points == 0));

        let before_final_end = tournament.view(186_999);
        assert_eq!(before_final_end.completed, 5);
        assert_eq!(points_by_number(&before_final_end, 2), (3, 2));
        assert_eq!(points_by_number(&before_final_end, 3), (3, 2));
        assert_eq!(points_by_number(&before_final_end, 6), (1, 4));
        assert_eq!(points_by_number(&before_final_end, 8), (4, 1));

        let finished = tournament.view(187_000);
        assert!(finished.finished && !finished.cancelled);
        assert_eq!(finished.completed, TOURNAMENT_MATCH_COUNT);
        assert_eq!(
            scores(&finished)
                .iter()
                .map(|entry| (entry.number, entry.points, entry.rank))
                .collect::<Vec<_>>(),
            vec![(6, 4, 1), (8, 4, 1), (2, 3, 3), (3, 3, 3)]
        );
        assert!(!tournament.input("t-5", "c", 2, 0, 187_000));

        let restored: Playlist = serde_json::from_value(serde_json::to_value(&tournament).unwrap()).unwrap();
        assert_eq!(
            serde_json::to_value(restored.view(187_000)).unwrap(),
            serde_json::to_value(finished).unwrap()
        );
        assert_eq!(
            serde_json::to_value(&restored).unwrap(),
            serde_json::to_value(&tournament).unwrap()
        );
    }

    #[test]
    fn round_robin_cancellation_keeps_only_completed_match_points() {
        let mut tournament =
            Playlist::new_tournament("brain-battle", "t".into(), 0, 300_000, tournament_roster(), 11).unwrap();
        answer_correct(&mut tournament, 0, "a");
        answer_correct(&mut tournament, 1, "c");
        let cancel_at = tournament.rounds[1].starts_at + 4_000;
        assert!(tournament.cancel(cancel_at));
        let view = tournament.view(187_000);
        assert_eq!(view.format, PlaylistFormat::RoundRobin);
        assert!(view.cancelled && view.finished);
        assert_eq!(view.completed, 1);
        assert_eq!(view.matches.as_ref().unwrap().len(), TOURNAMENT_MATCH_COUNT);
        assert_eq!(points_by_number(&view, 2).0, 3);
        assert_eq!(points_by_number(&view, 3).0, 0);
        assert_eq!(points_by_number(&view, 6).0, 0);
        assert_eq!(points_by_number(&view, 8).0, 0);
        assert!(tournament.round_view(cancel_at, None).is_none());
        assert!(!tournament.input("t-1", "d", 1, 0, cancel_at));
        let restored: Playlist = serde_json::from_value(serde_json::to_value(&tournament).unwrap()).unwrap();
        assert_eq!(
            serde_json::to_value(restored.view(187_000)).unwrap(),
            serde_json::to_value(&view).unwrap()
        );
    }

    #[test]
    fn round_robin_tournament_rejects_wrong_games_rosters_and_deadlines() {
        for game in [
            "fast-tap",
            "pulse-dash",
            "circuit-relay",
            "signal-sprint",
            "number-trail",
            "sudoku",
        ] {
            assert!(
                Playlist::new_tournament(game, "t".into(), 0, 300_000, tournament_roster(), 1).is_none(),
                "{game}"
            );
        }
        for roster in [
            vec![("a".into(), 1), ("b".into(), 2), ("c".into(), 3)],
            vec![
                ("a".into(), 1),
                ("b".into(), 2),
                ("c".into(), 3),
                ("d".into(), 4),
                ("e".into(), 5),
            ],
            vec![("a".into(), 1), ("a".into(), 2), ("c".into(), 3), ("d".into(), 4)],
            vec![("a".into(), 1), ("b".into(), 1), ("c".into(), 3), ("d".into(), 4)],
            vec![("".into(), 1), ("b".into(), 2), ("c".into(), 3), ("d".into(), 4)],
            vec![("a".into(), 0), ("b".into(), 2), ("c".into(), 3), ("d".into(), 4)],
            vec![("a".into(), 1), ("b".into(), 2), ("c".into(), 3), ("d".into(), 9)],
        ] {
            assert!(Playlist::new_tournament("brain-battle", "t".into(), 0, 300_000, roster, 1).is_none());
        }
        assert!(
            Playlist::new_tournament(
                "brain-battle",
                "t".into(),
                i64::MAX - 1_000,
                i64::MAX,
                tournament_roster(),
                1,
            )
            .is_none()
        );
    }

    #[test]
    fn round_robin_stored_state_rejects_missing_format_and_malformed_pairs() {
        let tournament =
            Playlist::new_tournament("brain-battle", "t".into(), 0, 300_000, tournament_roster(), 3).unwrap();
        let canonical = serde_json::to_value(&tournament).unwrap();
        let restored: Playlist = serde_json::from_value(canonical.clone()).unwrap();
        assert_eq!(serde_json::to_value(restored).unwrap(), canonical);

        let mut missing = canonical.clone();
        missing.as_object_mut().unwrap().remove("format");
        assert!(serde_json::from_value::<Playlist>(missing).is_err());

        let mut unknown = canonical.clone();
        unknown["format"] = serde_json::json!("knockout");
        assert!(serde_json::from_value::<Playlist>(unknown).is_err());

        let mut duplicate_round = canonical.clone();
        duplicate_round["rounds"][1] = duplicate_round["rounds"][0].clone();
        assert!(serde_json::from_value::<Playlist>(duplicate_round).is_err());

        let mut swapped = canonical.clone();
        swapped["rounds"].as_array_mut().unwrap().swap(0, 1);
        assert!(serde_json::from_value::<Playlist>(swapped).is_err());

        let mut wrong_pair = canonical.clone();
        wrong_pair["rounds"][0]["round"]["state"]["players"][1]["id"] = serde_json::json!("c");
        wrong_pair["rounds"][0]["round"]["state"]["players"][1]["number"] = serde_json::json!(6);
        assert!(serde_json::from_value::<Playlist>(wrong_pair).is_err());

        let mut unsorted = canonical.clone();
        unsorted["roster"].as_array_mut().unwrap().swap(0, 1);
        assert!(serde_json::from_value::<Playlist>(unsorted).is_err());

        let mut duplicate_roster = canonical.clone();
        duplicate_roster["roster"][1] = duplicate_roster["roster"][0].clone();
        assert!(serde_json::from_value::<Playlist>(duplicate_roster).is_err());

        let mut wrong_break = canonical.clone();
        let starts_at = wrong_break["rounds"][1]["starts_at"].as_i64().unwrap();
        wrong_break["rounds"][1]["starts_at"] = serde_json::json!(starts_at + 1);
        assert!(serde_json::from_value::<Playlist>(wrong_break).is_err());

        let mut late_cancel = canonical.clone();
        late_cancel["cancelled_at"] = canonical["rounds"][5]["ends_at"].clone();
        assert!(serde_json::from_value::<Playlist>(late_cancel).is_err());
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
