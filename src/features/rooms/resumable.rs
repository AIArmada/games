use serde::{Deserialize, Deserializer, Serialize};

use super::rounds::{CompletedRound, PartyRound, RoundView, valid_roster};
use crate::features::catalog::{self, Timing};

pub(super) const RESUMABLE_DURATION_MS: i64 = 900_000;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "kebab-case")]
enum Closure {
    Completed { at: i64 },
    Cancelled { at: i64 },
}

impl<'de> Deserialize<'de> for Closure {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        #[derive(Deserialize)]
        #[serde(rename_all = "kebab-case")]
        enum StoredKind {
            Completed,
            Cancelled,
        }

        #[derive(Deserialize)]
        #[serde(deny_unknown_fields)]
        struct Stored {
            kind: StoredKind,
            at: i64,
        }

        let stored = Stored::deserialize(deserializer)?;
        Ok(match stored.kind {
            StoredKind::Completed => Self::Completed { at: stored.at },
            StoredKind::Cancelled => Self::Cancelled { at: stored.at },
        })
    }
}

#[derive(Serialize)]
pub(super) struct Resumable {
    round: PartyRound,
    opened_at: i64,
    closure: Option<Closure>,
}

impl<'de> Deserialize<'de> for Resumable {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        #[derive(Deserialize)]
        #[serde(deny_unknown_fields)]
        struct Stored {
            round: PartyRound,
            opened_at: i64,
            #[serde(deserialize_with = "Option::deserialize")]
            closure: Option<Closure>,
        }

        let stored = Stored::deserialize(deserializer)?;
        let resumable = Self {
            round: stored.round,
            opened_at: stored.opened_at,
            closure: stored.closure,
        };
        if !resumable.valid() {
            return Err(serde::de::Error::custom("invalid resumable session"));
        }
        Ok(resumable)
    }
}

#[derive(Serialize)]
pub(super) struct ResumableView {
    pub id: String,
    pub game: &'static str,
    pub deadline: i64,
    pub status: &'static str,
    pub closed_at: Option<i64>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Status {
    Active,
    Completed { at: i64 },
    Cancelled { at: i64 },
    Expired,
}

impl Resumable {
    pub(super) fn new(
        game: &str,
        id: String,
        now: i64,
        room_expires: i64,
        players: Vec<(String, u32)>,
        seed: u32,
    ) -> Option<Self> {
        if id.is_empty()
            || !valid_roster(&players)
            || catalog::find(game).and_then(|manifest| manifest.party_timing()) != Some(Timing::TurnBased)
            || !PartyRound::eligible(players.len()).contains(&game)
        {
            return None;
        }
        let deadline = now.checked_add(RESUMABLE_DURATION_MS)?;
        if deadline >= room_expires {
            return None;
        }
        let round = PartyRound::new_resumable(game, id, now, deadline, players, seed)?;
        let resumable = Self {
            round,
            opened_at: now,
            closure: None,
        };
        resumable.valid().then_some(resumable)
    }

    fn deadline(&self) -> i64 {
        self.round.ends_at()
    }

    fn status(&self, now: i64) -> Status {
        match self.closure {
            Some(Closure::Completed { at }) => Status::Completed { at },
            Some(Closure::Cancelled { at }) => Status::Cancelled { at },
            None if now < self.deadline() => Status::Active,
            None => Status::Expired,
        }
    }

    pub fn active(&self, now: i64) -> bool {
        self.status(now) == Status::Active
    }

    fn valid(&self) -> bool {
        if self.round.id().is_empty() || self.opened_at <= 0 {
            return false;
        }
        if self.opened_at.checked_add(RESUMABLE_DURATION_MS) != Some(self.round.ends_at()) {
            return false;
        }
        if catalog::find(self.round.game()).and_then(|manifest| manifest.party_timing()) != Some(Timing::TurnBased) {
            return false;
        }
        let roster: Vec<_> = self
            .round
            .view(self.round.ends_at(), None)
            .scores
            .into_iter()
            .map(|score| (score.id, score.number))
            .collect();
        if !valid_roster(&roster) || !PartyRound::eligible(roster.len()).contains(&self.round.game()) {
            return false;
        }
        let Some(done) = self.round.resumable_progress(self.opened_at) else {
            return false;
        };
        match self.closure {
            None => !done,
            Some(Closure::Completed { at }) => done && at >= self.round.starts_at() && at < self.deadline(),
            Some(Closure::Cancelled { at }) => !done && at >= self.opened_at && at < self.deadline(),
        }
    }

    pub fn input(&mut self, id: &str, player: &str, sequence: u32, value: u32, now: i64) -> bool {
        if self.round.id() != id || self.status(now) != Status::Active {
            return false;
        }
        if !self.round.input(id, player, sequence, value, now) {
            return false;
        }
        if self.round.resumable_progress(self.opened_at) == Some(true) {
            self.closure = Some(Closure::Completed { at: now });
        }
        true
    }

    pub fn cancel(&mut self, id: &str, now: i64) -> bool {
        if self.round.id() != id || self.status(now) != Status::Active || now < self.opened_at {
            return false;
        }
        if self.round.resumable_progress(self.opened_at) != Some(false) {
            return false;
        }
        self.closure = Some(Closure::Cancelled { at: now });
        true
    }

    pub fn round_view(&self, now: i64, viewer: Option<&str>) -> Option<RoundView> {
        match self.status(now) {
            Status::Active => Some(self.round.view(now, viewer)),
            Status::Completed { at } => {
                let mut view = self.round.view(self.deadline(), viewer);
                view.ends_at = at;
                view.next_refresh_at = None;
                Some(view)
            }
            Status::Cancelled { .. } | Status::Expired => None,
        }
    }

    pub fn round_view_by_id(&self, id: &str, now: i64) -> Option<RoundView> {
        (self.round.id() == id).then(|| self.round_view(now, None)).flatten()
    }

    pub(super) fn completed_view(&self, now: i64) -> Option<CompletedRound> {
        let Status::Completed { at } = self.status(now) else {
            return None;
        };
        let mut completed = self.round.completed_result(self.deadline())?;
        completed.ends_at = at;
        Some(completed)
    }

    pub(super) fn completed_results(&self, now: i64) -> Vec<CompletedRound> {
        self.completed_view(now).into_iter().collect()
    }

    pub fn resumable_view(&self, now: i64) -> ResumableView {
        let (status, closed_at) = match self.status(now) {
            Status::Active => ("active", None),
            Status::Completed { at } => ("completed", Some(at)),
            Status::Cancelled { at } => ("cancelled", Some(at)),
            Status::Expired => ("expired", Some(self.deadline())),
        };
        ResumableView {
            id: self.round.id().to_owned(),
            game: self.round.game(),
            deadline: self.deadline(),
            status,
            closed_at,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::rounds::CompletedOutcome;
    use super::super::rounds::PartyRound as GeneratedRound;
    use super::*;

    const OPENED: i64 = 1_000_000;

    fn circuit_roster() -> Vec<(String, u32)> {
        vec![("a".into(), 1), ("b".into(), 2)]
    }

    fn signal_roster() -> Vec<(String, u32)> {
        vec![("a".into(), 1), ("b".into(), 2), ("c".into(), 3), ("d".into(), 4)]
    }

    fn opened() -> Resumable {
        Resumable::new(
            "circuit-relay",
            "round".into(),
            OPENED,
            OPENED + RESUMABLE_DURATION_MS + 1,
            circuit_roster(),
            42,
        )
        .unwrap()
    }

    fn signal_opened() -> Resumable {
        Resumable::new(
            "signal-sprint",
            "round".into(),
            OPENED,
            OPENED + RESUMABLE_DURATION_MS + 1,
            signal_roster(),
            42,
        )
        .unwrap()
    }

    fn target(resumable: &Resumable, now: i64) -> u32 {
        resumable.round.view(now, None).data["target"].as_u64().unwrap() as u32
    }

    fn team_target(resumable: &Resumable, team: usize, now: i64) -> u32 {
        resumable.round.view(now, None).data["teams"][team]["target"]
            .as_u64()
            .unwrap() as u32
    }

    fn restore(resumable: &Resumable) -> Resumable {
        serde_json::from_value(serde_json::to_value(resumable).unwrap()).unwrap()
    }

    fn circuit_player(sequence: u32) -> &'static str {
        if sequence % 2 == 1 { "a" } else { "b" }
    }

    fn finish_circuit(resumable: &mut Resumable, step_ms: i64) -> i64 {
        let mut at = resumable.round.starts_at();
        for sequence in 1..=6 {
            let value = target(resumable, at);
            assert!(resumable.input("round", circuit_player(sequence), sequence, value, at));
            at += step_ms;
        }
        at - step_ms
    }

    #[test]
    fn duration_boundary_is_exact_and_overflow_safe() {
        assert_eq!(RESUMABLE_DURATION_MS, 900_000);
        assert!(
            Resumable::new(
                "circuit-relay",
                "round".into(),
                OPENED,
                OPENED + RESUMABLE_DURATION_MS,
                circuit_roster(),
                1,
            )
            .is_none()
        );
        assert!(
            Resumable::new(
                "circuit-relay",
                "round".into(),
                OPENED,
                OPENED + RESUMABLE_DURATION_MS + 1,
                circuit_roster(),
                1,
            )
            .is_some()
        );
        assert!(
            Resumable::new(
                "circuit-relay",
                "round".into(),
                i64::MAX - 1_000,
                i64::MAX,
                circuit_roster(),
                1
            )
            .is_none()
        );
        assert!(
            Resumable::new(
                "circuit-relay",
                String::new(),
                OPENED,
                OPENED + RESUMABLE_DURATION_MS + 1,
                circuit_roster(),
                1,
            )
            .is_none()
        );
    }

    #[test]
    fn countdown_and_typed_eligibility_are_enforced() {
        let resumable = opened();
        assert_eq!(resumable.round.starts_at(), OPENED + 3_000);
        assert_eq!(resumable.deadline(), OPENED + RESUMABLE_DURATION_MS);
        assert_eq!(resumable.opened_at, OPENED);
        assert!(resumable.active(OPENED));
        assert!(resumable.active(resumable.deadline() - 1));
        for game in ["fast-tap", "brain-battle", "pulse-dash", "not-a-game"] {
            assert!(
                Resumable::new(
                    game,
                    "round".into(),
                    OPENED,
                    OPENED + RESUMABLE_DURATION_MS + 1,
                    circuit_roster(),
                    1,
                )
                .is_none(),
                "{game}"
            );
        }
        assert!(
            Resumable::new(
                "signal-sprint",
                "round".into(),
                OPENED,
                OPENED + RESUMABLE_DURATION_MS + 1,
                circuit_roster(),
                1,
            )
            .is_none()
        );
        for count in [1usize, 5] {
            let players: Vec<_> = (1..=count)
                .map(|number| (format!("p{number}"), number as u32))
                .collect();
            assert!(
                Resumable::new(
                    "circuit-relay",
                    "round".into(),
                    OPENED,
                    OPENED + RESUMABLE_DURATION_MS + 1,
                    players,
                    1,
                )
                .is_none(),
                "{count} players"
            );
        }
        assert!(
            Resumable::new(
                "circuit-relay",
                "round".into(),
                OPENED,
                OPENED + RESUMABLE_DURATION_MS + 1,
                vec![("a".into(), 1), ("b".into(), 1)],
                1,
            )
            .is_none()
        );
    }

    #[test]
    fn normal_round_duration_is_unchanged() {
        let round = GeneratedRound::new("circuit-relay", "round".into(), OPENED, circuit_roster(), 1).unwrap();
        assert_eq!(round.ends_at(), OPENED + 33_000);
        assert_eq!(round.starts_at(), OPENED + 3_000);
        let resumable = GeneratedRound::new_resumable(
            "circuit-relay",
            "round".into(),
            OPENED,
            OPENED + RESUMABLE_DURATION_MS,
            circuit_roster(),
            1,
        )
        .unwrap();
        assert_eq!(resumable.ends_at(), OPENED + RESUMABLE_DURATION_MS);
        assert_eq!(resumable.starts_at(), OPENED + 3_000);
        assert_eq!(GeneratedRound::duration("circuit-relay"), Some(33_000));
        for game in ["fast-tap", "brain-battle", "pulse-dash"] {
            assert!(
                GeneratedRound::new_resumable(
                    game,
                    "round".into(),
                    OPENED,
                    OPENED + RESUMABLE_DURATION_MS,
                    circuit_roster(),
                    1,
                )
                .is_none(),
                "{game}"
            );
        }
    }

    #[test]
    fn rejected_inputs_do_not_mutate_and_delayed_turns_survive_past_normal_deadline() {
        let mut resumable = opened();
        let before = serde_json::to_value(&resumable).unwrap();
        let at = OPENED + 3_000;
        assert!(!resumable.input("wrong", "a", 1, target(&resumable, at), at));
        assert!(!resumable.input("round", "b", 1, target(&resumable, at), at));
        assert!(!resumable.input("round", "a", 2, target(&resumable, at), at));
        assert!(!resumable.input("round", "a", 1, 4, at));
        assert!(!resumable.input("round", "a", 1, target(&resumable, at), OPENED + 2_999));
        assert_eq!(serde_json::to_value(&resumable).unwrap(), before);

        let delayed = OPENED + 40_000;
        assert!(resumable.input("round", "a", 1, target(&resumable, delayed), delayed));
        assert!(!resumable.input("round", "a", 1, target(&resumable, delayed), delayed));
        let view = resumable.round_view(delayed, Some("b")).unwrap();
        assert_eq!(view.data["progress"], 1);
        assert_eq!(view.data["turn"], 2);
        assert_eq!(view.data["sequence"], 2);
        assert!(view.data["can_act"].as_bool().unwrap());
    }

    #[test]
    fn deadline_expires_without_a_completed_view_or_marker() {
        let mut resumable = opened();
        resumable
            .input("round", "a", 1, target(&resumable, OPENED + 3_000), OPENED + 3_000)
            .then_some(())
            .unwrap();
        let before = serde_json::to_value(&resumable).unwrap();
        assert!(!resumable.input(
            "round",
            "b",
            2,
            target(&resumable, OPENED + RESUMABLE_DURATION_MS),
            resumable.deadline()
        ));
        assert_eq!(serde_json::to_value(&resumable).unwrap(), before);
        let view = resumable.resumable_view(resumable.deadline());
        assert_eq!(view.status, "expired");
        assert_eq!(view.closed_at, Some(resumable.deadline()));
        assert_eq!(view.deadline, resumable.deadline());
        assert!(resumable.round_view(resumable.deadline(), None).is_none());
        assert!(resumable.round_view_by_id("round", resumable.deadline()).is_none());
        assert!(resumable.completed_view(resumable.deadline()).is_none());
        assert!(resumable.completed_results(resumable.deadline()).is_empty());
        assert!(!resumable.active(resumable.deadline()));
        assert!(resumable.active(resumable.deadline() - 1));
    }

    #[test]
    fn circuit_six_correct_turns_finish_at_actual_closure() {
        let mut resumable = opened();
        let closed_at = finish_circuit(&mut resumable, 40_000);
        assert_eq!(closed_at, OPENED + 3_000 + 5 * 40_000);
        let view = resumable.resumable_view(closed_at + 100_000);
        assert_eq!(view.status, "completed");
        assert_eq!(view.closed_at, Some(closed_at));
        let projected = resumable.round_view(closed_at + 100_000, None).unwrap();
        assert_eq!(projected.ends_at, closed_at);
        assert_eq!(projected.next_refresh_at, None);
        assert_eq!(projected.data["progress"], 6);
        let completed = resumable.completed_view(closed_at + 100_000).unwrap();
        assert_eq!(completed.ends_at, closed_at);
        assert_eq!(completed.id, "round");
        assert_eq!(completed.game, "circuit-relay");
        let CompletedOutcome::Cooperative { progress, goal, .. } = completed.outcome else {
            panic!("expected cooperative outcome");
        };
        assert_eq!((progress, goal), (6, 6));
        assert_eq!(resumable.completed_results(closed_at).len(), 1);
        assert!(!resumable.input("round", "b", 7, target(&resumable, closed_at), closed_at));
        assert!(!resumable.cancel("round", closed_at + 1));
        let reopened = resumable.resumable_view(OPENED);
        assert_eq!(reopened.status, "completed");
        assert_eq!(resumable.completed_view(OPENED).unwrap().ends_at, closed_at);
    }

    #[test]
    fn circuit_twenty_four_wrong_attempts_exhaust_the_session() {
        let mut resumable = opened();
        let mut at = resumable.round.starts_at();
        for sequence in 1..=24 {
            let wrong = (target(&resumable, at) + 1) % 4;
            assert!(resumable.input("round", circuit_player(sequence), sequence, wrong, at));
            at += 1_000;
        }
        let closed_at = at - 1_000;
        assert_eq!(resumable.resumable_view(closed_at).status, "completed");
        assert_eq!(resumable.completed_view(closed_at).unwrap().ends_at, closed_at);
        let CompletedOutcome::Cooperative { progress, .. } = resumable.completed_view(closed_at).unwrap().outcome
        else {
            panic!("expected cooperative outcome");
        };
        assert_eq!(progress, 0);
        assert!(!resumable.input("round", "a", 25, target(&resumable, closed_at), closed_at));
    }

    #[test]
    fn signal_teams_finish_independently_and_only_together() {
        let mut resumable = signal_opened();
        let starts = resumable.round.starts_at();
        assert!(!resumable.input("round", "c", 1, team_target(&resumable, 0, starts), starts));
        assert!(!resumable.input("round", "d", 1, team_target(&resumable, 1, starts), starts));
        let team_zero = ["a", "c"];
        let mut at = starts;
        for sequence in 1..=6 {
            let player = team_zero[(sequence - 1) as usize % 2];
            assert!(resumable.input("round", player, sequence, team_target(&resumable, 0, at), at));
            at += 1_000;
        }
        assert_eq!(resumable.resumable_view(at).status, "active");
        assert!(resumable.completed_view(at).is_none());
        let team_one = ["b", "d"];
        for sequence in 1..=6 {
            let player = team_one[(sequence - 1) as usize % 2];
            assert!(resumable.input("round", player, sequence, team_target(&resumable, 1, at), at));
            at += 1_000;
        }
        let closed_at = at - 1_000;
        assert_eq!(resumable.resumable_view(closed_at).status, "completed");
        assert_eq!(resumable.resumable_view(closed_at).closed_at, Some(closed_at));
        let completed = resumable.completed_view(closed_at).unwrap();
        assert_eq!(completed.ends_at, closed_at);
        let CompletedOutcome::Team { teams, winner } = completed.outcome else {
            panic!("expected team outcome");
        };
        assert_eq!(winner, None);
        assert_eq!(teams.iter().map(|team| team.score).collect::<Vec<_>>(), [6, 6]);
    }

    #[test]
    fn signal_exhaustion_of_one_team_does_not_finish_the_other() {
        let mut resumable = signal_opened();
        let mut at = resumable.round.starts_at();
        let team_zero = ["a", "c"];
        for sequence in 1..=12 {
            let player = team_zero[(sequence - 1) as usize % 2];
            let wrong = (team_target(&resumable, 0, at) + 1) % 4;
            assert!(resumable.input("round", player, sequence, wrong, at));
            at += 1_000;
        }
        assert_eq!(resumable.resumable_view(at).status, "active");
        assert!(!resumable.input("round", "a", 13, team_target(&resumable, 0, at), at));
        let team_one = ["b", "d"];
        for sequence in 1..=6 {
            let player = team_one[(sequence - 1) as usize % 2];
            assert!(resumable.input("round", player, sequence, team_target(&resumable, 1, at), at));
            at += 1_000;
        }
        let closed_at = at - 1_000;
        let completed = resumable.completed_view(closed_at).unwrap();
        let CompletedOutcome::Team { teams, winner } = completed.outcome else {
            panic!("expected team outcome");
        };
        assert_eq!(winner, Some(2));
        assert_eq!(teams.iter().map(|team| team.score).collect::<Vec<_>>(), [0, 6]);
    }

    #[test]
    fn cancellation_is_exact_and_terminal_views_carry_no_award() {
        let mut resumable = opened();
        let at = OPENED + 3_000;
        assert!(resumable.input("round", "a", 1, target(&resumable, at), at));
        let before = serde_json::to_value(&resumable).unwrap();
        assert!(!resumable.cancel("other", at + 1));
        assert!(!resumable.cancel("round", OPENED - 1));
        assert!(!resumable.cancel("round", resumable.deadline()));
        assert_eq!(serde_json::to_value(&resumable).unwrap(), before);
        let cancelled_at = at + 5_000;
        assert!(resumable.cancel("round", cancelled_at));
        assert!(!resumable.cancel("round", cancelled_at + 1));
        assert!(!resumable.input("round", "b", 2, target(&resumable, cancelled_at), cancelled_at));
        let view = resumable.resumable_view(cancelled_at + 100_000);
        assert_eq!(view.status, "cancelled");
        assert_eq!(view.closed_at, Some(cancelled_at));
        assert!(resumable.round_view(cancelled_at + 100_000, None).is_none());
        assert!(resumable.completed_view(cancelled_at + 100_000).is_none());
        assert!(resumable.completed_results(cancelled_at + 100_000).is_empty());
        assert_eq!(
            serde_json::to_value(restore(&resumable)).unwrap(),
            serde_json::to_value(&resumable).unwrap()
        );
    }

    #[test]
    fn canonical_active_complete_and_cancelled_sessions_roundtrip() {
        assert_eq!(
            serde_json::to_value(restore(&opened())).unwrap(),
            serde_json::to_value(opened()).unwrap()
        );
        let mut completed = opened();
        finish_circuit(&mut completed, 1_000);
        assert_eq!(
            serde_json::to_value(restore(&completed)).unwrap(),
            serde_json::to_value(&completed).unwrap()
        );
        let mut cancelled = opened();
        assert!(cancelled.cancel("round", OPENED + 1_000));
        assert_eq!(
            serde_json::to_value(restore(&cancelled)).unwrap(),
            serde_json::to_value(&cancelled).unwrap()
        );
    }

    #[test]
    fn stored_session_rejects_malformed_identity_timing_and_closure() {
        let canonical = serde_json::to_value(opened()).unwrap();

        let mut missing = canonical.clone();
        missing.as_object_mut().unwrap().remove("closure");
        assert!(serde_json::from_value::<Resumable>(missing).is_err());

        let mut unknown = canonical.clone();
        unknown["obsolete"] = serde_json::json!(true);
        assert!(serde_json::from_value::<Resumable>(unknown).is_err());

        for (pointer, value) in [
            ("/opened_at", serde_json::json!(OPENED + 1)),
            (
                "/round/state/ends_at",
                serde_json::json!(OPENED + RESUMABLE_DURATION_MS + 1),
            ),
            ("/round/state/starts_at", serde_json::json!(OPENED + 3_001)),
            ("/round/state/progress", serde_json::json!(3)),
            ("/round/state/progress", serde_json::json!(7)),
            ("/round/state/turns/sequence", serde_json::json!(25)),
            ("/round/state/turns/sequence", serde_json::json!(u32::MAX)),
        ] {
            let mut invalid = canonical.clone();
            *invalid.pointer_mut(pointer).unwrap() = value;
            assert!(serde_json::from_value::<Resumable>(invalid).is_err(), "{pointer}");
        }

        let mut wrong_timing = canonical.clone();
        wrong_timing["round"] = serde_json::to_value(
            GeneratedRound::new("brain-battle", "round".into(), OPENED, circuit_roster(), 1).unwrap(),
        )
        .unwrap();
        assert!(serde_json::from_value::<Resumable>(wrong_timing).is_err());

        let mut mismatched_completed = canonical.clone();
        mismatched_completed["closure"] = serde_json::json!({"kind": "completed", "at": OPENED + 3_000});
        assert!(serde_json::from_value::<Resumable>(mismatched_completed).is_err());

        let mut unknown_closure = canonical.clone();
        unknown_closure["closure"] = serde_json::json!({"kind": "cancelled", "at": OPENED + 1_000, "extra": true});
        assert!(serde_json::from_value::<Resumable>(unknown_closure).is_err());

        let mut completed = opened();
        let closed_at = finish_circuit(&mut completed, 1_000);
        let completed_json = serde_json::to_value(&completed).unwrap();
        for closure in [
            serde_json::json!({"kind": "completed", "at": OPENED + 2_999}),
            serde_json::json!({"kind": "completed", "at": OPENED + RESUMABLE_DURATION_MS}),
            serde_json::json!({"kind": "cancelled", "at": closed_at}),
            serde_json::json!(null),
        ] {
            let mut invalid = completed_json.clone();
            invalid["closure"] = closure;
            assert!(serde_json::from_value::<Resumable>(invalid).is_err());
        }

        let mut cancelled_mismatch = completed_json.clone();
        cancelled_mismatch["closure"] = serde_json::json!({"kind": "cancelled", "at": OPENED - 1});
        assert!(serde_json::from_value::<Resumable>(cancelled_mismatch).is_err());
    }

    #[test]
    fn stored_session_rejects_ineligible_circuit_and_signal_rosters() {
        let canonical = serde_json::to_value(opened()).unwrap();
        for players in [
            serde_json::json!([{"id": "a", "number": 1}]),
            serde_json::json!([
                {"id": "a", "number": 1},
                {"id": "b", "number": 2},
                {"id": "c", "number": 3},
                {"id": "d", "number": 4},
                {"id": "e", "number": 5},
            ]),
            serde_json::json!([
                {"id": "a", "number": 1},
                {"id": "b", "number": 2},
                {"id": "c", "number": 3},
                {"id": "d", "number": 4},
                {"id": "e", "number": 5},
                {"id": "f", "number": 6},
                {"id": "g", "number": 7},
                {"id": "h", "number": 8},
            ]),
        ] {
            let mut invalid = canonical.clone();
            invalid["round"]["state"]["turns"]["players"] = players;
            assert!(serde_json::from_value::<Resumable>(invalid).is_err());
        }

        let signal = serde_json::to_value(signal_opened()).unwrap();
        let mut three_players = signal.clone();
        three_players["round"]["state"]["teams"]["orders"][0]["players"]
            .as_array_mut()
            .unwrap()
            .pop();
        assert!(serde_json::from_value::<Resumable>(three_players).is_err());

        let mut five_players = signal.clone();
        five_players["round"]["state"]["teams"]["orders"][0]["players"]
            .as_array_mut()
            .unwrap()
            .push(serde_json::json!({"id": "e", "number": 5}));
        assert!(serde_json::from_value::<Resumable>(five_players).is_err());

        let mut six_players = signal.clone();
        six_players["round"]["state"]["teams"]["orders"][0]["players"] =
            serde_json::json!([{"id": "a", "number": 1}, {"id": "c", "number": 3}, {"id": "e", "number": 5}]);
        six_players["round"]["state"]["teams"]["orders"][1]["players"] =
            serde_json::json!([{"id": "b", "number": 2}, {"id": "d", "number": 4}, {"id": "f", "number": 6}]);
        assert!(serde_json::from_value::<Resumable>(six_players).is_err());

        let mut eight_players = signal.clone();
        eight_players["round"]["state"]["teams"]["orders"][0]["players"] = serde_json::json!([
            {"id": "a", "number": 1},
            {"id": "c", "number": 3},
            {"id": "e", "number": 5},
            {"id": "g", "number": 7},
        ]);
        eight_players["round"]["state"]["teams"]["orders"][1]["players"] = serde_json::json!([
            {"id": "b", "number": 2},
            {"id": "d", "number": 4},
            {"id": "f", "number": 6},
            {"id": "h", "number": 8},
        ]);
        assert!(serde_json::from_value::<Resumable>(eight_players).is_err());
    }
}
