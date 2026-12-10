use std::collections::BTreeMap;
use std::time::Instant;

use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum AdmissionKind {
    Player,
    Display,
}

#[derive(Serialize)]
pub struct Snapshot {
    pub code: String,
    pub revision: u64,
    pub expires_at: i64,
    pub role: &'static str,
    pub channel: String,
    pub locked: bool,
    pub players: Vec<PlayerView>,
    pub pending: Vec<PendingView>,
    pub displays: Vec<DisplayView>,
    pub own_id: Option<String>,
    pub pair: Option<String>,
    pub round: Option<RoundView>,
    pub completed_round: Option<CompletedRound>,
    pub playlist: Option<PlaylistView>,
    pub server_now_ms: i64,
    pub next_admission_expiry_at: Option<i64>,
}

#[derive(Serialize)]
pub struct PlayerView {
    pub id: String,
    pub number: u32,
}

#[derive(Serialize)]
pub struct PendingView {
    pub id: String,
    pub pair: String,
    pub kind: AdmissionKind,
}

#[derive(Serialize)]
pub struct DisplayView {
    pub id: String,
}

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

#[derive(Serialize)]
pub struct CompletedRound {
    pub game: &'static str,
    pub game_version: &'static str,
    pub id: String,
    pub ends_at: i64,
    pub outcome: CompletedOutcome,
}

#[derive(Serialize)]
#[serde(tag = "relationship", rename_all = "kebab-case")]
pub enum CompletedOutcome {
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
pub struct CompletedParticipant {
    pub id: String,
    pub number: u32,
}

#[derive(Serialize)]
pub struct CompletedTeam {
    pub number: u32,
    pub players: Vec<CompletedParticipant>,
    pub score: u32,
}

#[derive(Serialize)]
pub struct CompletedScore {
    pub id: String,
    pub number: u32,
    pub score: u32,
    pub rank: u32,
}

pub struct PlaylistOptions {
    pub minutes: u32,
    pub break_seconds: u32,
    pub games: String,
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
    #[serde(flatten)]
    pub standings: Standings,
}

#[derive(Serialize)]
#[serde(tag = "relationship", rename_all = "kebab-case")]
pub enum Standings {
    Competitive { scores: Vec<PlaylistScore> },
    Cooperative { goals_completed: u32 },
    Team { teams: [PlaylistTeam; 2], draws: u32 },
}

#[derive(Serialize)]
pub struct PlaylistTeam {
    pub number: u32,
    pub players: Vec<CompletedParticipant>,
    pub wins: u32,
}

#[derive(Serialize)]
pub struct PlaylistScore {
    pub id: String,
    pub number: u32,
    pub points: u32,
    pub rank: u32,
}

pub struct Admission {
    pub code: String,
    pub token: String,
    pub room: Snapshot,
}

pub enum HostAction {
    Approve(String),
    Remove(String),
    Lock(bool),
    Close,
    StartRound(String),
    StartPlaylist(PlaylistOptions),
    StopPlaylist,
}

pub struct Credential {
    pub(super) channel: String,
    pub(super) token: String,
}

impl Credential {
    pub fn new(channel: String, token: String) -> Option<Self> {
        valid_channel(&channel).then_some(Self { channel, token })
    }

    pub fn channel(&self) -> &str {
        &self.channel
    }
}

fn valid_uuid(value: &str) -> bool {
    value.len() == 36
        && value.bytes().enumerate().all(|(index, byte)| {
            if matches!(index, 8 | 13 | 18 | 23) {
                byte == b'-'
            } else {
                byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte)
            }
        })
}

pub fn valid_channel(channel: &str) -> bool {
    let mut parts = channel.split('.');
    match (parts.next(), parts.next(), parts.next(), parts.next(), parts.next()) {
        (Some("rooms"), Some(code), Some(instance), Some(admission), None) => {
            code.len() == 4
                && code.bytes().all(|byte| byte.is_ascii_uppercase())
                && valid_uuid(instance)
                && (admission == "host" || valid_uuid(admission))
        }
        _ => false,
    }
}

#[derive(Debug)]
pub enum RoomFailure {
    Missing,
    Conflict,
    Unavailable,
    Capacity,
    Throttled(Box<dyn std::error::Error + Send + Sync>),
    Unexpected {
        status: u16,
        cause: Box<dyn std::error::Error + Send + Sync>,
    },
}

pub struct CreatePermit(());
pub struct JoinPermit(());

pub async fn charge_create() -> Result<CreatePermit, RoomFailure> {
    super::limits::AdmissionAction::Create.enforce().await?;
    Ok(CreatePermit(()))
}

pub async fn charge_join() -> Result<JoinPermit, RoomFailure> {
    super::limits::AdmissionAction::Join.enforce().await?;
    Ok(JoinPermit(()))
}

pub async fn create(_permit: CreatePermit) -> Result<Admission, RoomFailure> {
    Ok(super::create().await?)
}

pub async fn join(code: &str, kind: AdmissionKind, _permit: JoinPermit) -> Result<Admission, RoomFailure> {
    Ok(super::join(code, kind).await?)
}

pub async fn snapshot(code: &str, credential: &Credential) -> Result<Snapshot, RoomFailure> {
    Ok(super::snapshot(code, credential).await?)
}

pub async fn results(code: &str, credential: &Credential) -> Result<Vec<CompletedRound>, RoomFailure> {
    Ok(super::results(code, credential).await?)
}

pub async fn manage(code: &str, credential: &Credential, action: HostAction) -> Result<Option<Snapshot>, RoomFailure> {
    Ok(super::manage(code, credential, action).await?)
}

pub async fn input(
    code: &str,
    credential: &Credential,
    id: &str,
    sequence: u32,
    value: u32,
) -> Result<Snapshot, RoomFailure> {
    Ok(super::input(code, credential, id, sequence, value).await?)
}

pub async fn leave(code: &str, credential: &Credential) -> Result<(), RoomFailure> {
    Ok(super::leave(code, credential).await?)
}

pub async fn is_live(credential: &Credential) -> Result<bool, RoomFailure> {
    let code = &credential.channel()[6..10];
    let room = super::persistence::read(&super::persistence::room_key(code)?).await?;
    Ok(room.is_some_and(|room| credential.role(&room, super::now_ms()).is_some()))
}

pub async fn authorize_channel(
    code: &str,
    instance: &str,
    admission: &str,
    credential: &Credential,
) -> Result<bool, RoomFailure> {
    Ok(super::realtime::authorize(code, instance, admission, credential).await?)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaylistLimits {
    max_games: usize,
    max_selection_bytes: usize,
    min_rounds: usize,
    max_rounds: usize,
    durations_ms: BTreeMap<&'static str, i64>,
}

pub fn playlist_limits() -> PlaylistLimits {
    PlaylistLimits {
        max_games: super::director::MAX_SELECTED_GAMES,
        max_selection_bytes: super::director::MAX_SELECTION_BYTES,
        min_rounds: super::director::MIN_ROUNDS,
        max_rounds: super::director::MAX_ROUNDS,
        durations_ms: crate::features::catalog::api::games()
            .iter()
            .filter(|game| game.supports_party())
            .map(|game| {
                (
                    game.id.as_str(),
                    super::rounds::PartyRound::duration(&game.id).expect("party duration"),
                )
            })
            .collect(),
    }
}

pub struct FrameSession {
    pub(super) key: String,
    pub(super) round: String,
    pub(super) credential: Credential,
    pub(super) deadline: Instant,
    pub(super) next: Instant,
    pub(super) finished: bool,
}

impl FrameSession {
    pub async fn next_frame(&mut self) -> Option<Snapshot> {
        super::stream::next_frame(self).await
    }
}

pub async fn frames(code: &str, id: String, credential: Credential) -> Result<FrameSession, RoomFailure> {
    Ok(super::stream::open(code, id, credential).await?)
}
