use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;

use super::director::{Playlist, PlaylistOptions, PlaylistView, Session};
use super::rounds::{PartyRound, RoundView};

const MAX_PLAYERS: usize = 8;
const MAX_PENDING: usize = 8;
const PENDING_LIFETIME_MS: i64 = 300_000;

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Room {
    code: String,
    instance: String,
    host: [u8; 32],
    players: Vec<Player>,
    locked: bool,
    revision: u64,
    pub expires_at: i64,
    #[serde(deserialize_with = "Option::deserialize")]
    session: Option<Session>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Player {
    id: String,
    credential: [u8; 32],
    admission: AdmissionState,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
enum AdmissionState {
    Pending { pair: String, expires_at_ms: i64 },
    Approved { number: u32 },
}

impl Player {
    fn number(&self) -> Option<u32> {
        match self.admission {
            AdmissionState::Approved { number } => Some(number),
            AdmissionState::Pending { .. } => None,
        }
    }

    fn pending(&self, now: i64) -> Option<(&str, i64)> {
        match &self.admission {
            AdmissionState::Pending { pair, expires_at_ms } if now < *expires_at_ms => Some((pair, *expires_at_ms)),
            _ => None,
        }
    }

    fn authorized(&self, now: i64) -> bool {
        self.number().is_some() || self.pending(now).is_some()
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Role {
    Host,
    Player(usize),
}

#[derive(Serialize)]
pub struct Snapshot {
    code: String,
    revision: u64,
    pub(super) expires_at: i64,
    role: &'static str,
    pub(super) channel: String,
    locked: bool,
    players: Vec<PlayerView>,
    pending: Vec<PendingView>,
    own_id: Option<String>,
    pair: Option<String>,
    round: Option<RoundView>,
    playlist: Option<PlaylistView>,
    server_now_ms: i64,
    next_admission_expiry_at: Option<i64>,
}

#[derive(Serialize)]
struct PlayerView {
    id: String,
    number: u32,
}

#[derive(Serialize)]
struct PendingView {
    id: String,
    pair: String,
}

fn valid_token(token: &str) -> bool {
    token.len() == 48 && token.bytes().all(|byte| byte.is_ascii_alphanumeric())
}

fn digest(token: &str) -> [u8; 32] {
    Sha256::digest(token.as_bytes()).into()
}

impl Room {
    pub fn new(code: String, instance: String, token: &str, expires_at: i64) -> Self {
        Self {
            code,
            instance,
            host: digest(token),
            players: Vec::new(),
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

        self.players
            .iter()
            .position(|player| player.authorized(now) && bool::from(player.credential.ct_eq(&credential)))
            .map(Role::Player)
    }

    pub fn channel(&self, role: Role) -> String {
        let admission = match role {
            Role::Host => "host",
            Role::Player(index) => self.players[index].id.as_str(),
        };
        format!("rooms.{}.{}.{admission}", self.code, self.instance)
    }

    pub fn player_channel(&self, id: &str) -> Option<String> {
        self.players
            .iter()
            .position(|player| player.id == id)
            .map(|index| self.channel(Role::Player(index)))
    }

    pub fn active_channels(&self) -> Vec<String> {
        let mut channels = vec![self.channel(Role::Host)];
        channels.extend(
            self.players
                .iter()
                .enumerate()
                .filter(|(_, player)| player.number().is_some())
                .map(|(index, _)| self.channel(Role::Player(index))),
        );
        channels
    }

    pub fn all_channels(&self, now: i64) -> Vec<String> {
        let mut channels = vec![self.channel(Role::Host)];
        channels.extend(
            self.players
                .iter()
                .enumerate()
                .filter(|(_, player)| player.authorized(now))
                .map(|(index, _)| self.channel(Role::Player(index))),
        );
        channels
    }

    pub fn pair_available(&self, pair: &str, now: i64) -> bool {
        !self
            .players
            .iter()
            .any(|player| player.pending(now).is_some_and(|(current, _)| current == pair))
    }

    pub fn prune_expired_pending(&mut self, now: i64) {
        let before = self.players.len();
        self.players.retain(|player| player.authorized(now));
        if self.players.len() != before {
            self.revision += 1;
        }
    }

    pub fn join(&mut self, id: String, pair: String, token: &str, now: i64) -> Result<Role, ()> {
        self.prune_expired_pending(now);
        let pending = self
            .players
            .iter()
            .filter(|player| player.pending(now).is_some())
            .count();
        if now >= self.expires_at * 1_000
            || self.locked
            || self.playlist_active(now)
            || pending >= MAX_PENDING
            || self.players.len() - pending >= MAX_PLAYERS
            || id.is_empty()
            || self.players.iter().any(|player| player.id == id)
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

        self.players.push(Player {
            id,
            credential: digest(token),
            admission: AdmissionState::Pending {
                pair,
                expires_at_ms: (now + PENDING_LIFETIME_MS).min(self.expires_at * 1_000),
            },
        });
        self.revision += 1;
        Ok(Role::Player(self.players.len() - 1))
    }

    pub fn approve(&mut self, id: &str, now: i64) -> Result<(), ()> {
        let index = self.players.iter().position(|player| player.id == id).ok_or(())?;
        if now >= self.expires_at * 1_000 {
            return Err(());
        }
        if self.players[index].number().is_some() {
            return Ok(());
        }
        if self.playlist_active(now) || self.players[index].pending(now).is_none() {
            return Err(());
        }

        let number = (1..=MAX_PLAYERS as u32)
            .find(|number| !self.players.iter().any(|player| player.number() == Some(*number)))
            .ok_or(())?;
        self.players[index].admission = AdmissionState::Approved { number };
        self.revision += 1;
        Ok(())
    }

    pub fn remove(&mut self, id: &str) -> Result<(), ()> {
        let index = self.players.iter().position(|player| player.id == id).ok_or(())?;
        self.players.remove(index);
        self.revision += 1;
        Ok(())
    }

    pub fn leave(&mut self, role: Role) -> Result<(), ()> {
        let Role::Player(index) = role else {
            return Err(());
        };
        if index >= self.players.len() {
            return Err(());
        }
        self.players.remove(index);
        self.revision += 1;
        Ok(())
    }

    pub fn set_locked(&mut self, locked: bool) {
        if self.locked != locked {
            self.locked = locked;
            self.revision += 1;
        }
    }

    fn approved_players(&self) -> Vec<(String, u32)> {
        self.players
            .iter()
            .filter_map(|player| player.number().map(|number| (player.id.clone(), number)))
            .collect()
    }

    fn session_active(&self, now: i64) -> bool {
        self.session.as_ref().is_some_and(|session| session.active(now))
    }

    fn playlist_active(&self, now: i64) -> bool {
        self.session
            .as_ref()
            .is_some_and(|session| session.playlist_active(now))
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

    pub fn input(&mut self, role: Role, id: &str, sequence: u32, value: u32, now: i64) -> bool {
        let Role::Player(index) = role else {
            return false;
        };
        let player = &self.players[index];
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

    pub fn snapshot(&self, role: Role, now: i64) -> Snapshot {
        let (name, own_id, pair, next_admission_expiry_at) = match role {
            Role::Host => (
                "host",
                None,
                None,
                self.players
                    .iter()
                    .filter_map(|player| player.pending(now).map(|(_, expiry)| expiry))
                    .min(),
            ),
            Role::Player(index) => {
                let player = &self.players[index];
                match &player.admission {
                    AdmissionState::Pending { pair, expires_at_ms } => (
                        "pending",
                        Some(player.id.clone()),
                        Some(pair.clone()),
                        Some(*expires_at_ms),
                    ),
                    AdmissionState::Approved { .. } => ("player", Some(player.id.clone()), None, None),
                }
            }
        };

        let players = if name == "pending" {
            Vec::new()
        } else {
            self.players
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
            self.players
                .iter()
                .filter_map(|player| {
                    player.pending(now).map(|(pair, _)| PendingView {
                        id: player.id.clone(),
                        pair: pair.to_owned(),
                    })
                })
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
                            Role::Player(index) => Some(self.players[index].id.as_str()),
                        },
                    )
                })
            },
            playlist: if name == "pending" {
                None
            } else {
                self.session.as_ref().and_then(|session| session.playlist_view(now))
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
    fn stored_room_requires_canonical_fields_and_rejects_obsolete_state() {
        let mut room = Room::new("PLAY".into(), "room-instance".into(), &token('h'), 10_000);
        room.join("one".into(), "PAIR01".into(), &token('g'), 0).unwrap();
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
        member["players"][0]["obsolete"] = serde_json::json!(true);
        assert!(serde_json::from_value::<Room>(member).is_err());

        let mut pending = canonical;
        pending["players"][0]["admission"]["Pending"]["obsolete"] = serde_json::json!(true);
        assert!(serde_json::from_value::<Room>(pending).is_err());
    }

    #[test]
    fn only_approved_players_see_roster_and_no_snapshot_contains_credentials() {
        let host = token('h');
        let guest = token('g');
        let mut room = Room::new("PLAY".into(), "room-instance".into(), &host, 10_000);
        assert_eq!(room.role("PLAY", 0), None);
        let role = room.join("one".into(), "PAIR01".into(), &guest, 0).unwrap();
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
        let role = room.join("one".into(), "PAIR01".into(), &guest, 0).unwrap();
        assert!(room.start_round("fast-tap", "first".into(), 0, 0).is_err());
        assert!(!room.input(role, "first", 1, 0, 4_000));
        room.approve("one", 0).unwrap();
        room.start_round("fast-tap", "first".into(), 0, 0).unwrap();
        assert!(room.start_round("fast-tap", "second".into(), 1_000, 0).is_err());
        assert!(!room.input(Role::Host, "first", 1, 0, 3_000));
        assert!(!room.input(role, "first", 1, 0, 2_999));
        assert!(room.input(role, "first", 1, 0, 3_000));
        assert!(!room.input(role, "first", 1, 0, 3_100));
        let pending = room.join("two".into(), "PAIR02".into(), &token('j'), 0).unwrap();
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
        assert!(room.join("one".into(), "PAIR01".into(), &token('g'), 0).is_err());
        room.set_locked(false);
        for index in 0..MAX_PENDING {
            room.join(
                index.to_string(),
                format!("PAIR{index:02}"),
                &token((b'a' + index as u8) as char),
                0,
            )
            .unwrap();
        }
        assert!(room.join("extra".into(), "PAIR99".into(), &token('z'), 0).is_err());
        for index in 0..MAX_PLAYERS {
            room.approve(&index.to_string(), 0).unwrap();
        }
        assert!(room.join("extra".into(), "PAIR99".into(), &token('z'), 0).is_err());
        room.remove("0").unwrap();
        assert!(room.join("extra".into(), "PAIR99".into(), &token('z'), 0).is_ok());
    }

    #[test]
    fn pending_admissions_expire_without_expiring_approved_players() {
        let mut room = Room::new("PLAY".into(), "room-instance".into(), &token('h'), 10_000);
        let pending = room.join("one".into(), "PAIR01".into(), &token('g'), 0).unwrap();
        let approved = room.join("two".into(), "PAIR02".into(), &token('j'), 0).unwrap();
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

        room.join("three".into(), "PAIR01".into(), &token('k'), expiry).unwrap();
        assert_eq!(room.players.len(), 2);
        assert!(room.role(&token('g'), expiry).is_none());
        assert!(room.role(&token('j'), expiry).is_some());
        assert_eq!(room.snapshot(Role::Host, expiry).pending.len(), 1);
    }

    #[test]
    fn pending_deadline_never_exceeds_room_lifetime() {
        let mut room = Room::new("PLAY".into(), "room-instance".into(), &token('h'), 20);
        let role = room.join("one".into(), "PAIR01".into(), &token('g'), 19_000).unwrap();
        assert_eq!(room.snapshot(role, 19_000).next_admission_expiry_at, Some(20_000));
        assert!(room.role(&token('g'), 20_000).is_none());
        assert!(room.role(&token('h'), 20_000).is_none());
        assert!(room.join("two".into(), "PAIR02".into(), &token('j'), 20_000).is_err());
    }

    #[test]
    fn admissions_reject_duplicate_identity_pair_and_credential() {
        let host = token('h');
        let guest = token('g');
        let mut room = Room::new("PLAY".into(), "room-instance".into(), &host, 10_000);
        let role = room.join("one".into(), "PAIR01".into(), &guest, 0).unwrap();
        assert!(room.join("one".into(), "PAIR02".into(), &token('j'), 0).is_err());
        assert!(room.join("two".into(), "PAIR01".into(), &token('j'), 0).is_err());
        assert!(room.join("two".into(), "PAIR02".into(), &guest, 0).is_err());
        assert!(room.join("two".into(), "PAIR02".into(), &host, 0).is_err());
        assert!(room.join("two".into(), "PAIR02".into(), "bad", 0).is_err());
        assert!(room.join("two".into(), "bad".into(), &token('j'), 0).is_err());
        assert_eq!(room.snapshot(Role::Host, 0).pending.len(), 1);
        room.leave(role).unwrap();
        assert!(room.role(&guest, 0).is_none());
        assert!(room.snapshot(Role::Host, 0).pending.is_empty());
        assert!(room.join("two".into(), "PAIR01".into(), &token('j'), 0).is_ok());
    }
}
