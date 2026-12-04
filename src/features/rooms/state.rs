use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;

use super::rounds::{PartyRound, RoundView};

const MAX_PLAYERS: usize = 8;
const MAX_PENDING: usize = 8;

#[derive(Serialize, Deserialize)]
pub struct Room {
    code: String,
    instance: String,
    host: [u8; 32],
    players: Vec<Player>,
    locked: bool,
    revision: u64,
    pub expires_at: i64,
    round: Option<PartyRound>,
}

#[derive(Serialize, Deserialize)]
struct Player {
    id: String,
    pair: String,
    credential: [u8; 32],
    approved: bool,
    number: u32,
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
    expires_at: i64,
    role: &'static str,
    channel: String,
    locked: bool,
    players: Vec<PlayerView>,
    pending: Vec<PendingView>,
    own_id: Option<String>,
    pair: Option<String>,
    round: Option<RoundView>,
    server_now_ms: i64,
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
            round: None,
        }
    }

    pub fn role(&self, token: &str) -> Option<Role> {
        if !valid_token(token) {
            return None;
        }

        let credential = digest(token);
        if bool::from(self.host.ct_eq(&credential)) {
            return Some(Role::Host);
        }

        self.players
            .iter()
            .position(|player| bool::from(player.credential.ct_eq(&credential)))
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
                .filter(|(_, player)| player.approved)
                .map(|(index, _)| self.channel(Role::Player(index))),
        );
        channels
    }

    pub fn all_channels(&self) -> Vec<String> {
        let mut channels = vec![self.channel(Role::Host)];
        channels.extend((0..self.players.len()).map(|index| self.channel(Role::Player(index))));
        channels
    }

    pub fn pair_available(&self, pair: &str) -> bool {
        !self
            .players
            .iter()
            .any(|player| !player.approved && player.pair == pair)
    }

    pub fn join(&mut self, id: String, pair: String, token: &str) -> Result<Role, ()> {
        let pending = self.players.iter().filter(|player| !player.approved).count();
        if self.locked
            || pending >= MAX_PENDING
            || self.players.len() - pending >= MAX_PLAYERS
            || id.is_empty()
            || self.players.iter().any(|player| player.id == id)
            || pair.len() != 6
            || !pair
                .bytes()
                .all(|byte| byte.is_ascii_uppercase() || byte.is_ascii_digit())
            || !self.pair_available(&pair)
            || !valid_token(token)
            || self.role(token).is_some()
        {
            return Err(());
        }

        self.players.push(Player {
            id,
            pair,
            credential: digest(token),
            approved: false,
            number: 0,
        });
        self.revision += 1;
        Ok(Role::Player(self.players.len() - 1))
    }

    pub fn approve(&mut self, id: &str) -> Result<(), ()> {
        let index = self.players.iter().position(|player| player.id == id).ok_or(())?;
        if self.players[index].approved {
            return Ok(());
        }

        if self.players.iter().filter(|player| player.approved).count() >= MAX_PLAYERS {
            return Err(());
        }

        let number = (1..=MAX_PLAYERS as u32)
            .find(|number| {
                !self
                    .players
                    .iter()
                    .any(|player| player.approved && player.number == *number)
            })
            .ok_or(())?;
        self.players[index].approved = true;
        self.players[index].number = number;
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

    pub fn start_round(&mut self, game: &str, id: String, now: i64, seed: u32) -> Result<(), ()> {
        let duration = PartyRound::duration(game).ok_or(())?;
        if self.round.as_ref().is_some_and(|round| round.active(now)) || now + duration >= self.expires_at * 1_000 {
            return Err(());
        }

        let players: Vec<_> = self
            .players
            .iter()
            .filter(|player| player.approved)
            .map(|player| (player.id.clone(), player.number))
            .collect();
        if players.is_empty() {
            return Err(());
        }

        self.round = Some(PartyRound::new(game, id, now, players, seed).ok_or(())?);
        self.revision += 1;
        Ok(())
    }

    pub fn input(&mut self, role: Role, id: &str, sequence: u32, value: u32, now: i64) -> bool {
        let Role::Player(index) = role else {
            return false;
        };
        let player = &self.players[index];
        if !player.approved {
            return false;
        }

        let accepted = self
            .round
            .as_mut()
            .is_some_and(|round| round.input(id, &player.id, sequence, value, now));
        if accepted {
            self.revision += 1;
        }
        accepted
    }

    pub fn snapshot(&self, role: Role, now: i64) -> Snapshot {
        let (name, own_id, pair) = match role {
            Role::Host => ("host", None, None),
            Role::Player(index) => {
                let player = &self.players[index];
                if player.approved {
                    ("player", Some(player.id.clone()), None)
                } else {
                    ("pending", Some(player.id.clone()), Some(player.pair.clone()))
                }
            }
        };

        let players = if name == "pending" {
            Vec::new()
        } else {
            self.players
                .iter()
                .filter(|player| player.approved)
                .map(|player| PlayerView {
                    id: player.id.clone(),
                    number: player.number,
                })
                .collect()
        };

        let pending = if role == Role::Host {
            self.players
                .iter()
                .filter(|player| !player.approved)
                .map(|player| PendingView {
                    id: player.id.clone(),
                    pair: player.pair.clone(),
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
                self.round.as_ref().map(|round| {
                    round.view(
                        now,
                        match role {
                            Role::Host => None,
                            Role::Player(index) => Some(self.players[index].id.as_str()),
                        },
                    )
                })
            },
            server_now_ms: now,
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
    fn only_approved_players_see_roster_and_no_snapshot_contains_credentials() {
        let host = token('h');
        let guest = token('g');
        let mut room = Room::new("PLAY".into(), "room-instance".into(), &host, 10_000);
        assert_eq!(room.role("PLAY"), None);
        let role = room.join("one".into(), "PAIR01".into(), &guest).unwrap();
        let pending = room.snapshot(role, 0);
        assert_eq!(pending.role, "pending");
        assert!(pending.players.is_empty());
        assert!(pending.pending.is_empty());
        assert_eq!(pending.pair.as_deref(), Some("PAIR01"));
        assert_eq!(room.snapshot(Role::Host, 0).pending.len(), 1);
        room.approve("one").unwrap();
        let approved = room.snapshot(role, 0);
        assert_eq!(approved.role, "player");
        assert_eq!(approved.players.len(), 1);
        assert!(approved.pair.is_none());
        let json = serde_json::to_string(&room.snapshot(Role::Host, 0)).unwrap();
        assert!(!json.contains("credential"));
        assert!(!json.contains(&host));
        assert!(!json.contains(&guest));
        room.remove("one").unwrap();
        assert_eq!(room.role(&guest), None);
    }

    #[test]
    fn rounds_require_approved_players_and_reject_stale_or_unauthorized_input() {
        let mut room = Room::new("PLAY".into(), "room-instance".into(), &token('h'), 100);
        let guest = token('g');
        let role = room.join("one".into(), "PAIR01".into(), &guest).unwrap();
        assert!(room.start_round("fast-tap", "first".into(), 0, 0).is_err());
        assert!(!room.input(role, "first", 1, 0, 4_000));
        room.approve("one").unwrap();
        room.start_round("fast-tap", "first".into(), 0, 0).unwrap();
        assert!(room.start_round("fast-tap", "second".into(), 1_000, 0).is_err());
        assert!(!room.input(Role::Host, "first", 1, 0, 3_000));
        assert!(!room.input(role, "first", 1, 0, 2_999));
        assert!(room.input(role, "first", 1, 0, 3_000));
        assert!(!room.input(role, "first", 1, 0, 3_100));
        let pending = room.join("two".into(), "PAIR02".into(), &token('j')).unwrap();
        assert!(room.snapshot(pending, 4_000).round.is_none());
        room.approve("two").unwrap();
        assert!(!room.input(pending, "first", 1, 0, 4_000));
        assert!(!room.input(role, "first", 2, 0, 13_000));
        room.start_round("fast-tap", "second".into(), 13_000, 0).unwrap();
        assert!(!room.input(role, "first", 2, 0, 16_000));
        assert!(room.input(role, "second", 1, 0, 16_000));
        room.remove("one").unwrap();
        assert!(room.role(&guest).is_none());
        assert!(room.start_round("fast-tap", "late".into(), 90_000, 0).is_err());
    }

    #[test]
    fn locked_rooms_and_capacity_are_enforced() {
        let mut room = Room::new("PLAY".into(), "room-instance".into(), &token('H'), 10_000);
        room.set_locked(true);
        assert!(room.join("one".into(), "PAIR01".into(), &token('g')).is_err());
        room.set_locked(false);
        for index in 0..MAX_PENDING {
            room.join(
                index.to_string(),
                format!("PAIR{index:02}"),
                &token((b'a' + index as u8) as char),
            )
            .unwrap();
        }
        assert!(room.join("extra".into(), "PAIR99".into(), &token('z')).is_err());
        for index in 0..MAX_PLAYERS {
            room.approve(&index.to_string()).unwrap();
        }
        assert!(room.join("extra".into(), "PAIR99".into(), &token('z')).is_err());
        room.remove("0").unwrap();
        assert!(room.join("extra".into(), "PAIR99".into(), &token('z')).is_ok());
    }

    #[test]
    fn admissions_reject_duplicate_identity_pair_and_credential() {
        let host = token('h');
        let guest = token('g');
        let mut room = Room::new("PLAY".into(), "room-instance".into(), &host, 10_000);
        let role = room.join("one".into(), "PAIR01".into(), &guest).unwrap();
        assert!(room.join("one".into(), "PAIR02".into(), &token('j')).is_err());
        assert!(room.join("two".into(), "PAIR01".into(), &token('j')).is_err());
        assert!(room.join("two".into(), "PAIR02".into(), &guest).is_err());
        assert!(room.join("two".into(), "PAIR02".into(), &host).is_err());
        assert!(room.join("two".into(), "PAIR02".into(), "bad").is_err());
        assert!(room.join("two".into(), "bad".into(), &token('j')).is_err());
        assert_eq!(room.snapshot(Role::Host, 0).pending.len(), 1);
        room.leave(role).unwrap();
        assert!(room.role(&guest).is_none());
        assert!(room.snapshot(Role::Host, 0).pending.is_empty());
        assert!(room.join("two".into(), "PAIR01".into(), &token('j')).is_ok());
    }
}
