use serde::Serialize;
use serde_json::Value;

use crate::features::catalog::{self, Relationship};

#[derive(Serialize)]
pub struct RoundView {
    pub game: &'static str,
    pub id: String,
    pub starts_at: i64,
    pub ends_at: i64,
    pub next_refresh_at: Option<i64>,
    pub scores: Vec<Score>,
    pub data: Value,
}

#[derive(Serialize)]
pub struct Score {
    pub id: String,
    pub number: u32,
    pub score: u32,
    pub sequence: u32,
}

mod teams;
mod turns;

include!(concat!(env!("OUT_DIR"), "/party.rs"));

#[derive(Serialize)]
pub(super) struct CompletedRound {
    pub game: &'static str,
    pub game_version: &'static str,
    pub id: String,
    pub ends_at: i64,
    pub outcome: CompletedOutcome,
}

#[derive(Serialize)]
#[serde(tag = "relationship", rename_all = "kebab-case")]
pub(super) enum CompletedOutcome {
    Competitive {
        scores: Vec<CompletedScore>,
    },
    Cooperative {
        players: Vec<CompletedParticipant>,
        progress: u32,
        goal: u32,
    },
    Team {
        teams: [CompletedTeam; 2],
        winner: Option<u32>,
    },
}

#[derive(Serialize)]
pub(super) struct CompletedParticipant {
    pub id: String,
    pub number: u32,
}

impl From<Score> for CompletedParticipant {
    fn from(score: Score) -> Self {
        Self {
            id: score.id,
            number: score.number,
        }
    }
}

#[derive(Serialize)]
pub(super) struct CompletedTeam {
    pub number: u32,
    pub players: Vec<CompletedParticipant>,
    pub score: u32,
}

#[derive(Serialize)]
pub(super) struct CompletedScore {
    pub id: String,
    pub number: u32,
    pub score: u32,
    pub rank: u32,
}

pub(super) fn rank_scores<T>(
    entries: &mut [T],
    score: impl Fn(&T) -> u32,
    number: impl Fn(&T) -> u32,
    set_rank: impl Fn(&mut T, u32),
) {
    entries.sort_by_key(|entry| (std::cmp::Reverse(score(entry)), number(entry)));
    let mut previous = None;
    let mut rank = 0;
    for (index, entry) in entries.iter_mut().enumerate() {
        let value = score(entry);
        if previous != Some(value) {
            rank = index as u32 + 1;
            previous = Some(value);
        }
        set_rank(entry, rank);
    }
}

fn completed_scores(scores: Vec<Score>) -> Vec<CompletedScore> {
    let mut entries: Vec<_> = scores
        .into_iter()
        .map(|score| CompletedScore {
            id: score.id,
            number: score.number,
            score: score.score,
            rank: 0,
        })
        .collect();
    rank_scores(
        &mut entries,
        |entry| entry.score,
        |entry| entry.number,
        |entry, rank| entry.rank = rank,
    );
    entries
}

pub(super) fn team_participants(roster: &[(String, u32)]) -> [Vec<CompletedParticipant>; 2] {
    let teams = teams::TeamRoster::new(roster.to_vec());
    std::array::from_fn(|index| teams.order(index).scores(0).into_iter().map(Into::into).collect())
}

pub(super) fn realtime_party(game: &str) -> bool {
    catalog::find(game).is_some_and(|game| game.party_timing() == Some(catalog::Timing::Realtime))
}

impl PartyRound {
    pub(super) fn relationship(game: &str) -> Option<Relationship> {
        catalog::find(game)?.party_relationship()
    }

    pub(super) fn completed_result(&self, cutoff: i64) -> Option<CompletedRound> {
        if self.active(cutoff) {
            return None;
        }
        let view = self.view(cutoff, None);
        if cutoff < view.ends_at {
            return None;
        }
        let final_view = self.view(view.ends_at, None);
        Some(CompletedRound {
            game: final_view.game,
            game_version: self.version(),
            id: final_view.id,
            ends_at: final_view.ends_at,
            outcome: self.completed_outcome(final_view.scores),
        })
    }
}

pub(super) fn valid_roster(players: &[(String, u32)]) -> bool {
    players.iter().enumerate().all(|(index, (id, number))| {
        !id.is_empty()
            && (1..=8).contains(number)
            && !players[..index]
                .iter()
                .any(|(previous_id, previous_number)| previous_id == id || previous_number == number)
    })
}

#[cfg(test)]
mod contract_tests {
    use super::*;

    fn roster(count: usize) -> Vec<(String, u32)> {
        (1..=count)
            .map(|number| (format!("player-{number}"), number as u32))
            .collect()
    }

    #[test]
    fn competition_ranks_share_ties_and_keep_stable_player_order() {
        let mut scores = vec![(3, 20, 0), (4, 0, 0), (1, 20, 0), (2, 10, 0)];
        rank_scores(
            &mut scores,
            |entry| entry.1,
            |entry| entry.0,
            |entry, rank| entry.2 = rank,
        );
        assert_eq!(scores, vec![(1, 20, 1), (3, 20, 1), (2, 10, 3), (4, 0, 4)]);
    }

    #[test]
    fn every_party_cartridge_enforces_roster_and_authoritative_round_boundaries() {
        let now = 1_000_000;
        for game in catalog::games() {
            let id = game.id.as_str();
            let party = game.supports_party();
            assert_eq!(PartyRound::duration(id).is_some(), party, "{id}");
            if !party {
                assert!(PartyRound::new(id, "round".into(), now, roster(1), 42).is_none());
                continue;
            }
            let duration = PartyRound::duration(id).unwrap();
            let (min, max) = game.party_player_range();
            let (min, max) = (usize::from(min), usize::from(max));
            for count in 0..=9 {
                let players = roster(count);
                let expected = (min..=max).contains(&count);
                assert_eq!(PartyRound::eligible(count).contains(&id), expected, "{id}/{count}");
                assert_eq!(PartyRound::relationship(id), game.party_relationship());
                let round = PartyRound::new(id, "round".into(), now, players.clone(), 42);
                assert_eq!(round.is_some(), expected, "{id}/{count}");
                let resumable = PartyRound::new_resumable(
                    id,
                    "round".into(),
                    now,
                    now + super::super::resumable::RESUMABLE_DURATION_MS,
                    players.clone(),
                    42,
                );
                if game.party_timing() == Some(catalog::Timing::TurnBased) {
                    assert_eq!(resumable.is_some(), expected, "{id}/{count} resumable eligibility");
                    if let Some(resumable) = &resumable {
                        assert!(resumable.starts_at() > now && resumable.starts_at() < resumable.ends_at());
                        assert_eq!(
                            resumable.ends_at(),
                            now + super::super::resumable::RESUMABLE_DURATION_MS,
                            "{id} resumable duration"
                        );
                        assert_eq!(resumable.resumable_progress(now), Some(false), "{id} fresh resumable");
                        assert_eq!(
                            resumable.resumable_progress(now + 1),
                            None,
                            "{id} invalid resumable start"
                        );
                    }
                } else {
                    assert!(resumable.is_none(), "{id}/{count} resumable requires turn-based timing");
                }
                let Some(mut round) = round else {
                    continue;
                };
                if game.party_timing() != Some(catalog::Timing::TurnBased) {
                    assert_eq!(round.resumable_progress(now), None, "{id} resumable progress dispatch");
                }
                let start = round.view(now, None);
                assert_eq!(round.game(), id);
                assert_eq!(round.version(), game.version());
                assert_eq!(start.game, id);
                assert_eq!(start.id, "round");
                assert!(start.starts_at >= now && start.starts_at < start.ends_at);
                assert_eq!(start.ends_at, now + duration, "{id} declared duration");
                assert!(round.active(now));
                assert!(!round.active(start.ends_at));
                assert!(!round.input("stale-round", &players[0].0, 1, 0, start.starts_at));
                assert!(!round.input("round", "not-admitted", 1, 0, start.starts_at));
                assert!(!round.input("round", &players[0].0, 1, 0, start.ends_at));
                let encoded = serde_json::to_value(&round).unwrap();
                assert_eq!(encoded["game"], format!("{id}@{}", game.version()));
                let mut incompatible = encoded.clone();
                let other_version = if game.version() == "0.0.0" { "0.0.1" } else { "0.0.0" };
                incompatible["game"] = serde_json::json!(format!("{id}@{other_version}"));
                assert!(serde_json::from_value::<PartyRound>(incompatible).is_err());
                let mut unversioned = encoded.clone();
                unversioned["game"] = serde_json::json!(id);
                assert!(serde_json::from_value::<PartyRound>(unversioned).is_err());
                let mut obsolete = encoded.clone();
                obsolete["obsolete"] = serde_json::json!(true);
                assert!(serde_json::from_value::<PartyRound>(obsolete).is_err());
                let mut obsolete_state = encoded.clone();
                obsolete_state["state"]["obsolete"] = serde_json::json!(true);
                assert!(serde_json::from_value::<PartyRound>(obsolete_state).is_err(), "{id}");
                let restored: PartyRound = serde_json::from_value(encoded.clone()).unwrap();
                assert_eq!(serde_json::to_value(&restored).unwrap(), encoded);
                for at in [now, start.starts_at, start.ends_at] {
                    for viewer in std::iter::once(None).chain(players.iter().map(|(id, _)| Some(id.as_str()))) {
                        let view = round.view(at, viewer);
                        assert_eq!(view.game, id);
                        assert_eq!(view.id, "round");
                        assert_eq!(view.ends_at, start.ends_at);
                        if let Some(next) = view.next_refresh_at {
                            assert!(next > at && next <= start.ends_at, "{id} refresh boundary");
                        }
                        assert_eq!(
                            serde_json::to_value(&view).unwrap(),
                            serde_json::to_value(restored.view(at, viewer)).unwrap()
                        );
                    }
                }
                assert!(round.completed_result(start.ends_at - 1).is_none());
                let final_result = round.completed_result(start.ends_at).unwrap();
                let result_json = serde_json::to_value(&final_result).unwrap();
                assert_eq!(result_json["game"], id);
                assert_eq!(result_json["game_version"], game.version());
                assert_eq!(result_json["id"], "round");
                assert_eq!(result_json["ends_at"], start.ends_at);
                assert!(result_json.get("data").is_none());
                assert!(result_json.get("next_refresh_at").is_none());
                let outcome = &result_json["outcome"];
                assert!(outcome.get("sequence").is_none());
                assert!(result_json.get("scores").is_none());
                assert_eq!(
                    outcome["relationship"],
                    serde_json::to_value(game.party_relationship().unwrap()).unwrap()
                );
                assert_eq!(
                    serde_json::to_value(restored.completed_result(start.ends_at + 1000).unwrap()).unwrap(),
                    result_json
                );
                let mut scores: Vec<_> = match final_result.outcome {
                    CompletedOutcome::Competitive { scores } => {
                        assert!(
                            outcome["scores"]
                                .as_array()
                                .unwrap()
                                .iter()
                                .all(|score| score.get("sequence").is_none())
                        );
                        scores.into_iter().map(|score| (score.id, score.number)).collect()
                    }
                    CompletedOutcome::Cooperative {
                        players,
                        progress,
                        goal,
                    } => {
                        assert_eq!(progress, 0);
                        assert!(goal > 0);
                        assert!(
                            outcome["players"]
                                .as_array()
                                .unwrap()
                                .iter()
                                .all(|player| player.get("score").is_none())
                        );
                        players.into_iter().map(|player| (player.id, player.number)).collect()
                    }
                    CompletedOutcome::Team { teams, winner } => {
                        assert_eq!(winner, None);
                        assert!(teams.iter().all(|team| team.score == 0));
                        teams
                            .into_iter()
                            .flat_map(|team| team.players.into_iter().map(|player| (player.id, player.number)))
                            .collect()
                    }
                };
                scores.sort_by_key(|(_, number)| *number);
                assert_eq!(scores, players, "{id} final authoritative roster");
            }
            let mut invalid = roster(max);
            invalid[0].0.clear();
            assert!(PartyRound::new(id, "round".into(), now, invalid, 42).is_none());
            let mut invalid = roster(max);
            invalid[0].1 = 0;
            assert!(PartyRound::new(id, "round".into(), now, invalid, 42).is_none());
            let mut invalid = roster(max);
            invalid[1].0 = invalid[0].0.clone();
            assert!(PartyRound::new(id, "round".into(), now, invalid, 42).is_none());
            let mut invalid = roster(max);
            invalid[1].1 = invalid[0].1;
            assert!(PartyRound::new(id, "round".into(), now, invalid, 42).is_none());
        }
    }
}
