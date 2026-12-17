use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;

use super::director::{Playlist, PlaylistOptions, PlaylistView, Session};
use super::resumable::{Resumable, ResumableView};
use super::rounds::{CompletedRound, PartyRound, RoundView};

const MAX_PLAYERS: usize = 8;
const MAX_DISPLAYS: usize = 4;
const MAX_PENDING: usize = 8;
const PENDING_LIFETIME_MS: i64 = 300_000;

pub(super) struct SessionSnapshot {
    session: Option<Session>,
    revision: u64,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Room {
    code: String,
    instance: String,
    host: [u8; 32],
    members: Vec<Member>,
    locked: bool,
    revision: u64,
    pub expires_at: i64,
    #[serde(deserialize_with = "Option::deserialize")]
    session: Option<Session>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Member {
    id: String,
    credential: [u8; 32],
    admission: AdmissionState,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub(super) enum AdmissionKind {
    Player,
    Display,
}

impl AdmissionKind {
    fn limit(self) -> usize {
        match self {
            Self::Player => MAX_PLAYERS,
            Self::Display => MAX_DISPLAYS,
        }
    }
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
enum AdmissionState {
    Pending {
        kind: AdmissionKind,
        pair: String,
        expires_at_ms: i64,
    },
    Approved {
        number: u32,
    },
    Display,
}

impl Member {
    fn number(&self) -> Option<u32> {
        match self.admission {
            AdmissionState::Approved { number } => Some(number),
            AdmissionState::Pending { .. } | AdmissionState::Display => None,
        }
    }

    fn pending(&self, now: i64) -> Option<(&str, i64)> {
        match &self.admission {
            AdmissionState::Pending {
                pair, expires_at_ms, ..
            } if now < *expires_at_ms => Some((pair, *expires_at_ms)),
            _ => None,
        }
    }

    fn kind(&self) -> AdmissionKind {
        match self.admission {
            AdmissionState::Pending { kind, .. } => kind,
            AdmissionState::Approved { .. } => AdmissionKind::Player,
            AdmissionState::Display => AdmissionKind::Display,
        }
    }

    fn approved(&self) -> bool {
        !matches!(self.admission, AdmissionState::Pending { .. })
    }

    fn authorized(&self, now: i64) -> bool {
        self.approved() || self.pending(now).is_some()
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Role {
    Host,
    Member(usize),
}

#[derive(Serialize)]
pub struct Snapshot {
    code: String,
    pub(super) revision: u64,
    pub(super) expires_at: i64,
    pub(super) role: &'static str,
    pub(super) channel: String,
    pub(super) locked: bool,
    pub(super) players: Vec<PlayerView>,
    pending: Vec<PendingView>,
    displays: Vec<DisplayView>,
    pub(super) own_id: Option<String>,
    pair: Option<String>,
    pub(super) round: Option<RoundView>,
    pub(super) completed_round: Option<CompletedRound>,
    playlist: Option<PlaylistView>,
    pub(super) resumable: Option<ResumableView>,
    pub(super) server_now_ms: i64,
    next_admission_expiry_at: Option<i64>,
}

#[derive(Serialize)]
pub(super) struct PlayerView {
    id: String,
    number: u32,
}

#[derive(Serialize)]
struct PendingView {
    id: String,
    pair: String,
    kind: AdmissionKind,
}

#[derive(Serialize)]
struct DisplayView {
    id: String,
}

fn valid_token(token: &str) -> bool {
    token.len() == 48 && token.bytes().all(|byte| byte.is_ascii_alphanumeric())
}

fn digest(token: &str) -> [u8; 32] {
    Sha256::digest(token.as_bytes()).into()
}

impl Room {
    pub fn code(&self) -> &str {
        &self.code
    }

    pub fn instance(&self) -> &str {
        &self.instance
    }

    pub fn revision(&self) -> u64 {
        self.revision
    }

    pub fn new(code: String, instance: String, token: &str, expires_at: i64) -> Self {
        Self {
            code,
            instance,
            host: digest(token),
            members: Vec::new(),
            locked: false,
            revision: 0,
            expires_at,
            session: None,
        }
    }

    pub fn role(&self, token: &str, now: i64) -> Option<Role> {
        if now >= self.expires_at * 1_000 || !valid_token(token) {
            return None;
        }

        let credential = digest(token);
        if bool::from(self.host.ct_eq(&credential)) {
            return Some(Role::Host);
        }

        self.members
            .iter()
            .position(|player| player.authorized(now) && bool::from(player.credential.ct_eq(&credential)))
            .map(Role::Member)
    }

    pub fn channel(&self, role: Role) -> String {
        let admission = match role {
            Role::Host => "host",
            Role::Member(index) => self.members[index].id.as_str(),
        };
        format!("rooms.{}.{}.{admission}", self.code, self.instance)
    }

    pub fn member_channel(&self, id: &str) -> Option<String> {
        self.members
            .iter()
            .position(|player| player.id == id)
            .map(|index| self.channel(Role::Member(index)))
    }

    pub fn active_channels(&self) -> Vec<String> {
        let mut channels = vec![self.channel(Role::Host)];
        channels.extend(
            self.members
                .iter()
                .enumerate()
                .filter(|(_, member)| member.approved())
                .map(|(index, _)| self.channel(Role::Member(index))),
        );
        channels
    }

    pub fn all_channels(&self, now: i64) -> Vec<String> {
        let mut channels = vec![self.channel(Role::Host)];
        channels.extend(
            self.members
                .iter()
                .enumerate()
                .filter(|(_, player)| player.authorized(now))
                .map(|(index, _)| self.channel(Role::Member(index))),
        );
        channels
    }

    pub fn pair_available(&self, pair: &str, now: i64) -> bool {
        !self
            .members
            .iter()
            .any(|player| player.pending(now).is_some_and(|(current, _)| current == pair))
    }

    pub fn prune_expired_pending(&mut self, now: i64) {
        let before = self.members.len();
        self.members.retain(|player| player.authorized(now));
        if self.members.len() != before {
            self.revision += 1;
        }
    }

    pub fn join(&mut self, id: String, pair: String, token: &str, kind: AdmissionKind, now: i64) -> Result<Role, ()> {
        self.prune_expired_pending(now);
        let pending = self
            .members
            .iter()
            .filter(|player| player.pending(now).is_some())
            .count();
        if now >= self.expires_at * 1_000
            || self.locked
            || (kind == AdmissionKind::Player && self.roster_frozen(now))
            || pending >= MAX_PENDING
            || self.approved_count(kind) >= kind.limit()
            || id.is_empty()
            || self.members.iter().any(|player| player.id == id)
            || pair.len() != 6
            || !pair
                .bytes()
                .all(|byte| byte.is_ascii_uppercase() || byte.is_ascii_digit())
            || !self.pair_available(&pair, now)
            || !valid_token(token)
            || self.role(token, now).is_some()
        {
            return Err(());
        }

        self.members.push(Member {
            id,
            credential: digest(token),
            admission: AdmissionState::Pending {
                kind,
                pair,
                expires_at_ms: (now + PENDING_LIFETIME_MS).min(self.expires_at * 1_000),
            },
        });
        self.revision += 1;
        Ok(Role::Member(self.members.len() - 1))
    }

    pub fn approve(&mut self, id: &str, now: i64) -> Result<(), ()> {
        let index = self.members.iter().position(|player| player.id == id).ok_or(())?;
        if now >= self.expires_at * 1_000 {
            return Err(());
        }
        if self.members[index].approved() {
            return Ok(());
        }
        let kind = self.members[index].kind();
        if (kind == AdmissionKind::Player && self.roster_frozen(now))
            || self.members[index].pending(now).is_none()
            || self.approved_count(kind) >= kind.limit()
        {
            return Err(());
        }

        self.members[index].admission = match kind {
            AdmissionKind::Player => {
                let number = (1..=MAX_PLAYERS as u32)
                    .find(|number| !self.members.iter().any(|member| member.number() == Some(*number)))
                    .ok_or(())?;
                AdmissionState::Approved { number }
            }
            AdmissionKind::Display => AdmissionState::Display,
        };
        self.revision += 1;
        Ok(())
    }

    pub fn remove(&mut self, id: &str) -> Result<(), ()> {
        let index = self.members.iter().position(|player| player.id == id).ok_or(())?;
        self.members.remove(index);
        self.revision += 1;
        Ok(())
    }

    pub fn leave(&mut self, role: Role) -> Result<(), ()> {
        let Role::Member(index) = role else {
            return Err(());
        };
        if index >= self.members.len() {
            return Err(());
        }
        self.members.remove(index);
        self.revision += 1;
        Ok(())
    }

    pub fn set_locked(&mut self, locked: bool) {
        if self.locked != locked {
            self.locked = locked;
            self.revision += 1;
        }
    }

    fn approved_count(&self, kind: AdmissionKind) -> usize {
        self.members
            .iter()
            .filter(|member| member.approved() && member.kind() == kind)
            .count()
    }

    fn approved_players(&self) -> Vec<(String, u32)> {
        self.members
            .iter()
            .filter_map(|player| player.number().map(|number| (player.id.clone(), number)))
            .collect()
    }

    fn session_active(&self, now: i64) -> bool {
        self.session.as_ref().is_some_and(|session| session.active(now))
    }

    fn roster_frozen(&self, now: i64) -> bool {
        self.session.as_ref().is_some_and(|session| session.roster_frozen(now))
    }

    pub fn start_round(&mut self, game: &str, id: String, now: i64, seed: u32) -> Result<(), ()> {
        let duration = PartyRound::duration(game).ok_or(())?;
        if self.session_active(now) || now + duration >= self.expires_at * 1_000 {
            return Err(());
        }

        let players = self.approved_players();
        if !PartyRound::eligible(players.len()).contains(&game) {
            return Err(());
        }

        self.session = Some(Session::Single(
            PartyRound::new(game, id, now, players, seed).ok_or(())?,
        ));
        self.revision += 1;
        Ok(())
    }

    pub fn start_playlist(&mut self, options: &PlaylistOptions, id: String, now: i64, seed: u32) -> Result<(), ()> {
        if self.session_active(now) {
            return Err(());
        }
        let playlist =
            Playlist::new(options, id, now, self.expires_at * 1_000, self.approved_players(), seed).ok_or(())?;
        self.session = Some(Session::Playlist(playlist));
        self.revision += 1;
        Ok(())
    }

    pub fn start_tournament(&mut self, game: &str, id: String, now: i64, seed: u32) -> Result<(), ()> {
        if self.session_active(now) {
            return Err(());
        }
        let playlist =
            Playlist::new_tournament(game, id, now, self.expires_at * 1_000, self.approved_players(), seed).ok_or(())?;
        self.session = Some(Session::Playlist(playlist));
        self.revision += 1;
        Ok(())
    }

    pub fn stop_playlist(&mut self, now: i64) -> Result<(), ()> {
        let Some(Session::Playlist(playlist)) = self.session.as_mut() else {
            return Err(());
        };
        if !playlist.cancel(now) {
            return Err(());
        }
        self.revision += 1;
        Ok(())
    }

    pub fn start_resumable(&mut self, game: &str, id: String, now: i64, seed: u32) -> Result<(), ()> {
        if self.session_active(now) {
            return Err(());
        }
        let resumable =
            Resumable::new(game, id, now, self.expires_at * 1_000, self.approved_players(), seed).ok_or(())?;
        self.session = Some(Session::Resumable(resumable));
        self.revision += 1;
        Ok(())
    }

    pub fn stop_resumable(&mut self, id: &str, now: i64) -> Result<(), ()> {
        let Some(Session::Resumable(resumable)) = self.session.as_mut() else {
            return Err(());
        };
        if !resumable.cancel(id, now) {
            return Err(());
        }
        self.revision += 1;
        Ok(())
    }

    pub fn input(&mut self, role: Role, id: &str, sequence: u32, value: u32, now: i64) -> bool {
        let Role::Member(index) = role else {
            return false;
        };
        let player = &self.members[index];
        if player.number().is_none() {
            return false;
        }

        let accepted = self
            .session
            .as_mut()
            .is_some_and(|session| session.input(id, &player.id, sequence, value, now));
        if accepted {
            self.revision += 1;
        }
        accepted
    }

    pub(super) fn raise_revision(&mut self, revision: u64) {
        self.revision = self.revision.max(revision);
    }

    pub(super) fn session_allows(&self, round_id: &str) -> bool {
        self.session
            .as_ref()
            .is_some_and(|session| session.allows_round(round_id))
    }

    pub(super) fn round_view_by_id(&self, round_id: &str, now: i64) -> Option<RoundView> {
        self.session
            .as_ref()
            .and_then(|session| session.round_view_by_id(round_id, now))
    }

    /// Snapshot the round session and room revision for actor batch rollback. Membership and
    /// lifecycle state are untouched by inputs, so restoring both restores exactly the batch.
    pub(super) fn session_snapshot(&self) -> laravel::Result<SessionSnapshot> {
        let session = match &self.session {
            Some(session) => Some(serde_json::from_value(serde_json::to_value(session)?)?),
            None => None,
        };
        Ok(SessionSnapshot {
            session,
            revision: self.revision,
        })
    }

    pub(super) fn restore_session(&mut self, snapshot: SessionSnapshot) {
        self.session = snapshot.session;
        self.revision = snapshot.revision;
    }

    /// Advance the authoritative fixed step for the actor's round.
    pub(super) fn tick(&mut self, round_id: &str, now: i64) {
        if let Some(session) = self.session.as_mut() {
            session.tick(round_id, now);
        }
    }

    /// Merge an actor's authoritative round state into this canonical room while retaining
    /// membership, lock, expiry and playlist schedule. Returns false when the round cannot be
    /// adopted, which must fail the actor closed rather than overwrite newer state.
    pub(super) fn adopt_round(&mut self, source: &Room, round_id: &str) -> bool {
        if self.code != source.code || self.instance != source.instance {
            return false;
        }
        let (Some(destination), Some(origin)) = (self.session.as_mut(), source.session.as_ref()) else {
            return false;
        };
        if !destination.replace_round(origin, round_id) {
            return false;
        }
        self.revision = self.revision.max(source.revision);
        true
    }

    pub(super) fn realtime_round_at(&self, now: i64) -> Option<RoundView> {
        self.session
            .as_ref()
            .and_then(|session| session.round_view(now, None))
            .filter(|round| super::rounds::realtime_party(round.game))
    }

    pub(super) fn pending_finalizations(&self, now: i64) -> Vec<String> {
        self.session
            .as_ref()
            .map_or_else(Vec::new, |session| session.pending_finalizations(now))
    }

    pub(super) fn realtime_schedule(&self, now: i64) -> Vec<(String, i64)> {
        self.session
            .as_ref()
            .map_or_else(Vec::new, |session| session.realtime_schedule(now))
    }

    /// Apply an authenticated admission's discrete or steering input exactly once in arrival
    /// order. The round itself enforces the deadline, monotonic sequence and value bounds.
    pub(super) fn input_from(&mut self, admission: &str, round_id: &str, sequence: u32, value: u32, now: i64) -> bool {
        let Some(index) = self.members.iter().position(|member| member.id == admission) else {
            return false;
        };
        if self.members[index].number().is_none() || !self.members[index].approved() {
            return false;
        }
        self.input(Role::Member(index), round_id, sequence, value, now)
    }

    pub(super) fn completed_results(&self, role: Role, now: i64) -> Option<Vec<CompletedRound>> {
        if matches!(role, Role::Member(index) if !self.members[index].approved()) {
            return None;
        }
        Some(
            self.session
                .as_ref()
                .map_or_else(Vec::new, |session| session.completed_results(now)),
        )
    }

    /// The completed round a snapshot would expose, if any. Realtime results are only exposed to
    /// HTTP readers after their authoritative terminal checkpoint is recorded.
    pub(super) fn completion_round(&self, now: i64) -> Option<String> {
        let completed = self.session.as_ref()?.completed_view(now)?;
        super::rounds::realtime_party(completed.game).then_some(completed.id)
    }

    pub fn snapshot(&self, role: Role, now: i64) -> Snapshot {
        let allow = self.completion_round(now);
        self.snapshot_filtered(role, now, allow.as_deref())
    }

    pub(super) fn snapshot_filtered(&self, role: Role, now: i64, allow_completed: Option<&str>) -> Snapshot {
        let (name, own_id, pair, next_admission_expiry_at) = match role {
            Role::Host => (
                "host",
                None,
                None,
                self.members
                    .iter()
                    .filter_map(|player| player.pending(now).map(|(_, expiry)| expiry))
                    .min(),
            ),
            Role::Member(index) => {
                let player = &self.members[index];
                match &player.admission {
                    AdmissionState::Pending {
                        pair, expires_at_ms, ..
                    } => (
                        "pending",
                        Some(player.id.clone()),
                        Some(pair.clone()),
                        Some(*expires_at_ms),
                    ),
                    AdmissionState::Approved { .. } => ("player", Some(player.id.clone()), None, None),
                    AdmissionState::Display => ("display", None, None, None),
                }
            }
        };

        let players = if name == "pending" {
            Vec::new()
        } else {
            self.members
                .iter()
                .filter_map(|player| {
                    player.number().map(|number| PlayerView {
                        id: player.id.clone(),
                        number,
                    })
                })
                .collect()
        };

        let pending = if role == Role::Host {
            self.members
                .iter()
                .filter_map(|player| {
                    player.pending(now).map(|(pair, _)| PendingView {
                        id: player.id.clone(),
                        pair: pair.to_owned(),
                        kind: player.kind(),
                    })
                })
                .collect()
        } else {
            Vec::new()
        };

        let displays = if role == Role::Host {
            self.members
                .iter()
                .filter(|member| matches!(member.admission, AdmissionState::Display))
                .map(|member| DisplayView { id: member.id.clone() })
                .collect()
        } else {
            Vec::new()
        };

        Snapshot {
            code: self.code.clone(),
            revision: self.revision,
            expires_at: self.expires_at,
            role: name,
            channel: self.channel(role),
            locked: self.locked,
            players,
            pending,
            displays,
            own_id,
            pair,
            round: if name == "pending" {
                None
            } else {
                self.session.as_ref().and_then(|session| {
                    session.round_view(
                        now,
                        match role {
                            Role::Host => None,
                            Role::Member(index) => {
                                self.members[index].number().map(|_| self.members[index].id.as_str())
                            }
                        },
                    )
                })
            },
            completed_round: if name == "pending" {
                None
            } else {
                self.session
                    .as_ref()
                    .and_then(|session| session.completed_view(now))
                    .filter(|completed| {
                        !super::rounds::realtime_party(completed.game) || allow_completed == Some(completed.id.as_str())
                    })
            },
            playlist: if name == "pending" {
                None
            } else {
                self.session.as_ref().and_then(|session| session.playlist_view(now))
            },
            resumable: if name == "pending" {
                None
            } else {
                self.session.as_ref().and_then(|session| session.resumable_view(now))
            },
            server_now_ms: now,
            next_admission_expiry_at,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn token(character: char) -> String {
        character.to_string().repeat(48)
    }

    #[test]
    fn displays_are_approved_separately_and_never_participate_in_rounds() {
        let mut room = Room::new("PLAY".into(), "room-instance".into(), &token('h'), 100);
        let display = room
            .join("screen".into(), "SCREEN".into(), &token('d'), AdmissionKind::Display, 0)
            .unwrap();
        let pending = room.snapshot(display, 0);
        assert_eq!(pending.role, "pending");
        assert!(pending.round.is_none());
        assert_eq!(room.snapshot(Role::Host, 0).pending[0].kind, AdmissionKind::Display);
        room.approve("screen", 0).unwrap();
        let snapshot = room.snapshot(display, 0);
        assert_eq!(snapshot.role, "display");
        assert!(snapshot.own_id.is_none());
        assert!(snapshot.pending.is_empty());
        assert!(snapshot.displays.is_empty());
        assert!(snapshot.players.is_empty());
        assert_eq!(room.snapshot(Role::Host, 0).displays.len(), 1);
        assert!(room.active_channels().contains(&room.channel(display)));
        assert!(room.start_round("fast-tap", "round".into(), 0, 0).is_err());

        let player = room
            .join("player".into(), "PLAYER".into(), &token('p'), AdmissionKind::Player, 0)
            .unwrap();
        room.approve("player", 0).unwrap();
        room.start_round("fast-tap", "round".into(), 0, 0).unwrap();
        assert!(!room.input(display, "round", 1, 0, 3_000));
        assert!(room.input(player, "round", 1, 0, 3_000));
        let visible = room.snapshot(display, 3_000).round.unwrap();
        assert_eq!(visible.scores.len(), 1);
        assert_eq!(visible.scores[0].score, 1);
        assert!(room.snapshot(display, 3_000).completed_round.is_none());
        let terminal = visible.ends_at;
        let host_result = serde_json::to_value(room.snapshot(Role::Host, terminal).completed_round).unwrap();
        let player_result = serde_json::to_value(room.snapshot(player, terminal).completed_round).unwrap();
        let display_result = serde_json::to_value(room.snapshot(display, terminal).completed_round).unwrap();
        assert_eq!(host_result, player_result);
        assert_eq!(host_result, display_result);
        assert_eq!(host_result["outcome"]["scores"][0]["rank"], 1);
        assert_eq!(host_result["outcome"]["scores"][0]["score"], 1);
        assert!(host_result.get("data").is_none());
        let pending = room
            .join(
                "pending".into(),
                "PEND01".into(),
                &token('x'),
                AdmissionKind::Player,
                terminal,
            )
            .unwrap();
        assert!(room.snapshot(pending, terminal).completed_round.is_none());
        room.remove("screen").unwrap();
        assert!(room.role(&token('d'), 3_000).is_none());
        assert!(room.role(&token('p'), 3_000).is_some());
    }

    #[test]
    fn display_capacity_is_separate_and_pending_budget_is_shared() {
        let mut room = Room::new("PLAY".into(), "room-instance".into(), &token('H'), 100);
        for index in 0..MAX_PENDING {
            room.join(
                index.to_string(),
                format!("PAIR{index:02}"),
                &token((b'a' + index as u8) as char),
                AdmissionKind::Display,
                0,
            )
            .unwrap();
        }
        assert!(
            room.join("player".into(), "PLAYER".into(), &token('p'), AdmissionKind::Player, 0)
                .is_err()
        );
        for index in 0..MAX_DISPLAYS {
            room.approve(&index.to_string(), 0).unwrap();
        }
        assert!(room.approve(&MAX_DISPLAYS.to_string(), 0).is_err());
        assert_eq!(room.approved_count(AdmissionKind::Display), MAX_DISPLAYS);
        assert!(
            room.join("player".into(), "PLAYER".into(), &token('p'), AdmissionKind::Player, 0)
                .is_ok()
        );
        room.approve("player", 0).unwrap();
        assert_eq!(room.approved_players(), vec![("player".into(), 1)]);
        room.remove("0").unwrap();
        room.approve(&MAX_DISPLAYS.to_string(), 0).unwrap();
        assert_eq!(room.approved_count(AdmissionKind::Display), MAX_DISPLAYS);
    }

    #[test]
    fn stored_room_requires_canonical_fields_and_rejects_obsolete_state() {
        let mut room = Room::new("PLAY".into(), "room-instance".into(), &token('h'), 10_000);
        room.join("one".into(), "PAIR01".into(), &token('g'), AdmissionKind::Player, 0)
            .unwrap();
        let canonical = serde_json::to_value(&room).unwrap();
        let restored: Room = serde_json::from_value(canonical.clone()).unwrap();
        assert_eq!(serde_json::to_value(restored).unwrap(), canonical);

        let mut extra = canonical.clone();
        extra["legacy"] = serde_json::json!(true);
        assert!(serde_json::from_value::<Room>(extra).is_err());

        let mut missing = canonical.clone();
        missing.as_object_mut().unwrap().remove("session");
        assert!(serde_json::from_value::<Room>(missing).is_err());

        let mut member = canonical.clone();
        member["members"][0]["obsolete"] = serde_json::json!(true);
        assert!(serde_json::from_value::<Room>(member).is_err());

        let mut pending = canonical;
        pending["members"][0]["admission"]["Pending"]["obsolete"] = serde_json::json!(true);
        assert!(serde_json::from_value::<Room>(pending).is_err());
    }

    #[test]
    fn only_approved_players_see_roster_and_no_snapshot_contains_credentials() {
        let host = token('h');
        let guest = token('g');
        let mut room = Room::new("PLAY".into(), "room-instance".into(), &host, 10_000);
        assert_eq!(room.role("PLAY", 0), None);
        let role = room
            .join("one".into(), "PAIR01".into(), &guest, AdmissionKind::Player, 0)
            .unwrap();
        let pending = room.snapshot(role, 0);
        assert_eq!(pending.role, "pending");
        assert!(pending.players.is_empty());
        assert!(pending.pending.is_empty());
        assert_eq!(pending.pair.as_deref(), Some("PAIR01"));
        assert_eq!(room.snapshot(Role::Host, 0).pending.len(), 1);
        room.approve("one", 0).unwrap();
        let approved = room.snapshot(role, 0);
        assert_eq!(approved.role, "player");
        assert_eq!(approved.players.len(), 1);
        assert!(approved.pair.is_none());
        let json = serde_json::to_string(&room.snapshot(Role::Host, 0)).unwrap();
        assert!(!json.contains("credential"));
        assert!(!json.contains(&host));
        assert!(!json.contains(&guest));
        room.remove("one").unwrap();
        assert_eq!(room.role(&guest, 0), None);
    }

    #[test]
    fn rounds_require_approved_players_and_reject_stale_or_unauthorized_input() {
        let mut room = Room::new("PLAY".into(), "room-instance".into(), &token('h'), 100);
        let guest = token('g');
        let role = room
            .join("one".into(), "PAIR01".into(), &guest, AdmissionKind::Player, 0)
            .unwrap();
        assert!(room.start_round("fast-tap", "first".into(), 0, 0).is_err());
        assert!(!room.input(role, "first", 1, 0, 4_000));
        room.approve("one", 0).unwrap();
        room.start_round("fast-tap", "first".into(), 0, 0).unwrap();
        assert!(room.start_round("fast-tap", "second".into(), 1_000, 0).is_err());
        assert!(!room.input(Role::Host, "first", 1, 0, 3_000));
        assert!(!room.input(role, "first", 1, 0, 2_999));
        assert!(room.input(role, "first", 1, 0, 3_000));
        assert!(!room.input(role, "first", 1, 0, 3_100));
        let pending = room
            .join("two".into(), "PAIR02".into(), &token('j'), AdmissionKind::Player, 0)
            .unwrap();
        assert!(room.snapshot(pending, 4_000).round.is_none());
        room.approve("two", 0).unwrap();
        assert!(!room.input(pending, "first", 1, 0, 4_000));
        assert!(!room.input(role, "first", 2, 0, 13_000));
        room.start_round("fast-tap", "second".into(), 13_000, 0).unwrap();
        assert!(!room.input(role, "first", 2, 0, 16_000));
        assert!(room.input(role, "second", 1, 0, 16_000));
        room.remove("one").unwrap();
        assert!(room.role(&guest, 0).is_none());
        assert!(room.start_round("fast-tap", "late".into(), 90_000, 0).is_err());
    }

    #[test]
    fn locked_rooms_and_capacity_are_enforced() {
        let mut room = Room::new("PLAY".into(), "room-instance".into(), &token('H'), 10_000);
        room.set_locked(true);
        assert!(
            room.join("one".into(), "PAIR01".into(), &token('g'), AdmissionKind::Player, 0)
                .is_err()
        );
        room.set_locked(false);
        for index in 0..MAX_PENDING {
            room.join(
                index.to_string(),
                format!("PAIR{index:02}"),
                &token((b'a' + index as u8) as char),
                AdmissionKind::Player,
                0,
            )
            .unwrap();
        }
        assert!(
            room.join("extra".into(), "PAIR99".into(), &token('z'), AdmissionKind::Player, 0)
                .is_err()
        );
        for index in 0..MAX_PLAYERS {
            room.approve(&index.to_string(), 0).unwrap();
        }
        assert!(
            room.join("extra".into(), "PAIR99".into(), &token('z'), AdmissionKind::Player, 0)
                .is_err()
        );
        room.remove("0").unwrap();
        assert!(
            room.join("extra".into(), "PAIR99".into(), &token('z'), AdmissionKind::Player, 0)
                .is_ok()
        );
    }

    #[test]
    fn pending_admissions_expire_without_expiring_approved_players() {
        let mut room = Room::new("PLAY".into(), "room-instance".into(), &token('h'), 10_000);
        let pending = room
            .join("one".into(), "PAIR01".into(), &token('g'), AdmissionKind::Player, 0)
            .unwrap();
        let approved = room
            .join("two".into(), "PAIR02".into(), &token('j'), AdmissionKind::Player, 0)
            .unwrap();
        room.approve("two", PENDING_LIFETIME_MS - 1).unwrap();

        let before = PENDING_LIFETIME_MS - 1;
        assert_eq!(room.role(&token('g'), before), Some(pending));
        assert_eq!(
            room.snapshot(Role::Host, before).next_admission_expiry_at,
            Some(PENDING_LIFETIME_MS)
        );
        assert_eq!(
            room.snapshot(pending, before).next_admission_expiry_at,
            Some(PENDING_LIFETIME_MS)
        );
        assert!(room.snapshot(approved, before).next_admission_expiry_at.is_none());

        let expiry = PENDING_LIFETIME_MS;
        let channel = room.channel(pending);
        assert!(room.role(&token('g'), expiry).is_none());
        assert_eq!(room.snapshot(pending, expiry).role, "pending");
        assert!(room.snapshot(pending, expiry).players.is_empty());
        assert_eq!(room.role(&token('j'), expiry), Some(approved));
        assert!(room.approve("one", expiry).is_err());
        assert!(room.pair_available("PAIR01", expiry));
        assert!(room.snapshot(Role::Host, expiry).pending.is_empty());
        assert!(room.snapshot(Role::Host, expiry).next_admission_expiry_at.is_none());
        assert!(!room.all_channels(expiry).contains(&channel));

        room.join(
            "three".into(),
            "PAIR01".into(),
            &token('k'),
            AdmissionKind::Player,
            expiry,
        )
        .unwrap();
        assert_eq!(room.members.len(), 2);
        assert!(room.role(&token('g'), expiry).is_none());
        assert!(room.role(&token('j'), expiry).is_some());
        assert_eq!(room.snapshot(Role::Host, expiry).pending.len(), 1);
    }

    #[test]
    fn pending_deadline_never_exceeds_room_lifetime() {
        let mut room = Room::new("PLAY".into(), "room-instance".into(), &token('h'), 20);
        let role = room
            .join(
                "one".into(),
                "PAIR01".into(),
                &token('g'),
                AdmissionKind::Player,
                19_000,
            )
            .unwrap();
        assert_eq!(room.snapshot(role, 19_000).next_admission_expiry_at, Some(20_000));
        assert!(room.role(&token('g'), 20_000).is_none());
        assert!(room.role(&token('h'), 20_000).is_none());
        assert!(
            room.join(
                "two".into(),
                "PAIR02".into(),
                &token('j'),
                AdmissionKind::Player,
                20_000
            )
            .is_err()
        );
    }

    #[test]
    fn admissions_reject_duplicate_identity_pair_and_credential() {
        let host = token('h');
        let guest = token('g');
        let mut room = Room::new("PLAY".into(), "room-instance".into(), &host, 10_000);
        let role = room
            .join("one".into(), "PAIR01".into(), &guest, AdmissionKind::Player, 0)
            .unwrap();
        assert!(
            room.join("one".into(), "PAIR02".into(), &token('j'), AdmissionKind::Player, 0)
                .is_err()
        );
        assert!(
            room.join("two".into(), "PAIR01".into(), &token('j'), AdmissionKind::Player, 0)
                .is_err()
        );
        assert!(
            room.join("two".into(), "PAIR02".into(), &guest, AdmissionKind::Player, 0)
                .is_err()
        );
        assert!(
            room.join("two".into(), "PAIR02".into(), &host, AdmissionKind::Player, 0)
                .is_err()
        );
        assert!(
            room.join("two".into(), "PAIR02".into(), "bad", AdmissionKind::Player, 0)
                .is_err()
        );
        assert!(
            room.join("two".into(), "bad".into(), &token('j'), AdmissionKind::Player, 0)
                .is_err()
        );
        assert_eq!(room.snapshot(Role::Host, 0).pending.len(), 1);
        room.leave(role).unwrap();
        assert!(room.role(&guest, 0).is_none());
        assert!(room.snapshot(Role::Host, 0).pending.is_empty());
        assert!(
            room.join("two".into(), "PAIR01".into(), &token('j'), AdmissionKind::Player, 0)
                .is_ok()
        );
    }

    #[test]
    fn resumable_session_freezes_roster_hides_pending_and_ends_only_at_terminal() {
        let opened = 100_000;
        let mut room = Room::new("PLAY".into(), "room-instance".into(), &token('h'), 10_000);
        let first = room
            .join("one".into(), "PAIR01".into(), &token('a'), AdmissionKind::Player, 0)
            .unwrap();
        room.approve("one", 0).unwrap();
        room.join("two".into(), "PAIR02".into(), &token('b'), AdmissionKind::Player, 0)
            .unwrap();
        room.approve("two", 0).unwrap();
        let waiting = room
            .join(
                "waiting".into(),
                "PAIR03".into(),
                &token('w'),
                AdmissionKind::Player,
                90_000,
            )
            .unwrap();
        let screen = room
            .join(
                "screen".into(),
                "PAIR04".into(),
                &token('d'),
                AdmissionKind::Display,
                90_000,
            )
            .unwrap();
        room.approve("screen", 90_000).unwrap();

        room.start_resumable("circuit-relay", "resumable".into(), opened, 7)
            .unwrap();
        assert!(room.start_resumable("circuit-relay", "next".into(), opened, 7).is_err());
        assert!(room.start_round("circuit-relay", "next".into(), opened, 7).is_err());

        let pending = room.snapshot(waiting, opened);
        assert_eq!(pending.role, "pending");
        assert!(pending.resumable.is_none());
        assert!(pending.round.is_none());
        assert!(pending.completed_round.is_none());
        let host = room.snapshot(Role::Host, opened).resumable.unwrap();
        assert_eq!(host.id, "resumable");
        assert_eq!(host.game, "circuit-relay");
        assert_eq!(host.deadline, opened + 900_000);
        assert_eq!(host.status, "active");
        assert_eq!(host.closed_at, None);
        assert_eq!(
            room.snapshot(screen, opened).resumable.as_ref().unwrap().id,
            "resumable"
        );
        assert_eq!(
            room.snapshot(first, opened).resumable.as_ref().unwrap().status,
            "active"
        );

        assert!(
            room.join(
                "late".into(),
                "PAIR05".into(),
                &token('l'),
                AdmissionKind::Player,
                opened
            )
            .is_err()
        );
        assert!(room.approve("waiting", opened).is_err());
        let late_screen = room
            .join(
                "late-screen".into(),
                "PAIR06".into(),
                &token('s'),
                AdmissionKind::Display,
                opened,
            )
            .unwrap();
        room.approve("late-screen", opened).unwrap();
        assert_eq!(room.snapshot(late_screen, opened).role, "display");

        room.remove("one").unwrap();
        assert_eq!(room.role(&token('a'), opened), None);
        let second_role = room.role(&token('b'), opened).unwrap();
        let target = room.snapshot(second_role, opened + 3_000).round.unwrap().data["target"]
            .as_u64()
            .unwrap() as u32;
        assert!(!room.input(second_role, "resumable", 1, target, opened + 3_000));

        let revision = room.revision();
        assert!(room.stop_resumable("other", opened + 10_000).is_err());
        assert_eq!(room.revision(), revision);
        room.stop_resumable("resumable", opened + 10_000).unwrap();
        assert_eq!(room.revision(), revision + 1);
        assert!(room.stop_resumable("resumable", opened + 10_001).is_err());
        assert_eq!(room.revision(), revision + 1);
        let cancelled = room.snapshot(Role::Host, opened + 10_000).resumable.unwrap();
        assert_eq!(cancelled.status, "cancelled");
        assert_eq!(cancelled.closed_at, Some(opened + 10_000));
        assert!(room.snapshot(Role::Host, opened + 10_000).round.is_none());
        assert!(room.snapshot(Role::Host, opened + 10_000).completed_round.is_none());

        let replacement = room
            .join(
                "three".into(),
                "PAIR07".into(),
                &token('t'),
                AdmissionKind::Player,
                opened + 10_000,
            )
            .unwrap();
        room.approve("three", opened + 10_000).unwrap();
        assert_eq!(
            room.snapshot(replacement, opened + 10_000)
                .players
                .iter()
                .find(|player| player.id == "three")
                .unwrap()
                .number,
            1
        );
        assert!(!room.input(replacement, "resumable", 1, target, opened + 13_000));

        room.start_round("circuit-relay", "ordinary".into(), opened + 10_000, 7)
            .unwrap();
        assert!(room.snapshot(Role::Host, opened + 10_000).resumable.is_none());
        assert!(room.stop_resumable("resumable", opened + 10_001).is_err());
        assert_eq!(
            room.snapshot(Role::Host, opened + 10_000).round.as_ref().unwrap().id,
            "ordinary"
        );
    }

    #[test]
    fn resumable_start_requires_strict_room_expiry_and_terminal_replacement() {
        let opened = 100_000;
        let mut exact = Room::new("PLAY".into(), "room-instance".into(), &token('h'), 1_000);
        exact
            .join("one".into(), "PAIR01".into(), &token('a'), AdmissionKind::Player, 0)
            .unwrap();
        exact.approve("one", 0).unwrap();
        exact
            .join("two".into(), "PAIR02".into(), &token('b'), AdmissionKind::Player, 0)
            .unwrap();
        exact.approve("two", 0).unwrap();
        assert!(
            exact
                .start_resumable("circuit-relay", "round".into(), opened, 1)
                .is_err()
        );

        let mut room = Room::new("PLAY".into(), "room-instance".into(), &token('h'), 1_001);
        room.join("one".into(), "PAIR01".into(), &token('a'), AdmissionKind::Player, 0)
            .unwrap();
        room.approve("one", 0).unwrap();
        room.join("two".into(), "PAIR02".into(), &token('b'), AdmissionKind::Player, 0)
            .unwrap();
        room.approve("two", 0).unwrap();
        room.start_resumable("circuit-relay", "round".into(), opened, 1)
            .unwrap();
        let deadline = opened + 900_000;
        assert!(
            room.start_round("circuit-relay", "ordinary".into(), deadline - 1, 1)
                .is_err()
        );
        let expired = room.snapshot(Role::Host, deadline);
        assert_eq!(expired.resumable.as_ref().unwrap().status, "expired");
        assert_eq!(expired.resumable.as_ref().unwrap().closed_at, Some(deadline));
        assert!(expired.round.is_none());
        assert!(expired.completed_round.is_none());
        // Only one second remains in this room, so even a terminal session cannot be
        // replaced by a 33-second ordinary round here.
        assert!(
            room.start_round("circuit-relay", "ordinary".into(), deadline, 1)
                .is_err()
        );
        assert!(room.stop_resumable("round", deadline + 1).is_err());

        let mut replacement_room = Room::new("PLAY".into(), "room-instance".into(), &token('h'), 2_000);
        replacement_room
            .join("one".into(), "PAIR01".into(), &token('a'), AdmissionKind::Player, 0)
            .unwrap();
        replacement_room.approve("one", 0).unwrap();
        replacement_room
            .join("two".into(), "PAIR02".into(), &token('b'), AdmissionKind::Player, 0)
            .unwrap();
        replacement_room.approve("two", 0).unwrap();
        replacement_room
            .start_resumable("circuit-relay", "round".into(), opened, 1)
            .unwrap();
        assert!(
            replacement_room
                .start_round("circuit-relay", "ordinary".into(), deadline - 1, 1)
                .is_err()
        );
        replacement_room
            .start_round("circuit-relay", "ordinary".into(), deadline, 1)
            .unwrap();
        assert!(replacement_room.stop_resumable("round", deadline + 1).is_err());
        assert_eq!(
            replacement_room
                .snapshot(Role::Host, deadline)
                .round
                .as_ref()
                .unwrap()
                .id,
            "ordinary"
        );
    }
}
