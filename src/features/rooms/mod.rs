mod actor;
mod credential;
mod director;
pub mod http;
mod limits;
mod realtime;
mod resumable;
mod rounds;
mod state;
mod storage;
mod ws;

use credential::Credential;
use laravel::str;
use limits::Action;
use state::{AdmissionKind, Role, Room};
use storage::{Change, key};

const MAX_ROOM_AGE: i64 = 7_200;
const FINALIZE_WAIT_MS: u64 = 50;
const FINALIZE_WAIT_ATTEMPTS: usize = 30;

struct Admission {
    code: String,
    token: String,
    room: state::Snapshot,
}

fn now() -> i64 {
    laravel::now().timestamp().as_second()
}

fn now_ms() -> i64 {
    laravel::now().timestamp().as_millisecond()
}

async fn load(key: &str) -> laravel::Result<Room> {
    storage::read(key).await?.ok_or_else(|| laravel::abort(404))
}

async fn create() -> laravel::Result<Admission> {
    let token = str::random(48);

    for _ in 0..12 {
        let code: String = str::random(32)
            .chars()
            .filter(char::is_ascii_alphabetic)
            .take(4)
            .map(|character| character.to_ascii_uppercase())
            .collect();
        if code.len() != 4 {
            continue;
        }

        let key = key(&code)?;
        let room = Room::new(code.clone(), str::uuid7().to_string(), &token, now() + MAX_ROOM_AGE);
        if storage::create(&key, &room).await? {
            return Ok(Admission {
                code,
                token,
                room: room.snapshot(Role::Host, now_ms()),
            });
        }
    }

    Err(laravel::abort(503))
}

async fn join(code: &str, kind: AdmissionKind) -> laravel::Result<Admission> {
    let key = key(code)?;
    let current = storage::begin(&key).await?;
    let instance = current.stored.room.channel(Role::Host);
    Action::Join.enforce(&instance).await?;

    let (admission, channels) = storage::change_from(&key, Some(current), |room, at| {
        if room.channel(Role::Host) != instance {
            return Err(laravel::abort(404));
        }
        let token = str::random(48);
        let id = str::uuid7().to_string();
        let pair = (0..12)
            .map(|_| str::random(6).to_ascii_uppercase())
            .find(|pair| room.pair_available(pair, at))
            .ok_or_else(|| laravel::abort(503))?;
        let role = room.join(id, pair, &token, kind, at).map_err(|_| laravel::abort(409))?;
        Ok(Change::Save((
            Admission {
                code: code.to_owned(),
                token,
                room: room.snapshot(role, at),
            },
            vec![room.channel(Role::Host)],
        )))
    })
    .await?;
    realtime::notify(channels).await;
    Ok(admission)
}

/// Project the current canonical snapshot. A realtime round whose deadline passed without its
/// fenced terminal checkpoint is projected as still in progress, so an HTTP reader can never see
/// a provisional terminal score or playlist standing.
async fn projected_at(code: &str, room: &Room, at: i64) -> laravel::Result<i64> {
    let Some(id) = room.completion_round(at) else {
        return Ok(at);
    };
    if storage::finalized(code, &id).await? {
        return Ok(at);
    }
    Ok(room.round_view_by_id(&id, at).map_or(at, |round| round.ends_at - 1))
}

async fn snapshot(code: &str, credential: &Credential) -> laravel::Result<state::Snapshot> {
    let key = key(code)?;
    let room = load(&key).await?;
    let at = now_ms();
    let role = credential.role(&room, at).ok_or_else(|| laravel::abort(404))?;
    Action::Read.enforce(&room.channel(role)).await?;
    let projected = projected_at(code, &room, at).await?;
    let allow = room.completion_round(projected);
    Ok(room.snapshot_filtered(role, projected, allow.as_deref()))
}

async fn results(code: &str, credential: &Credential) -> laravel::Result<Vec<rounds::CompletedRound>> {
    let key = key(code)?;
    let room = load(&key).await?;
    let at = now_ms();
    let role = credential.role(&room, at).ok_or_else(|| laravel::abort(404))?;
    Action::Read.enforce(&room.channel(role)).await?;
    let mut completed = room.completed_results(role, at).ok_or_else(|| laravel::abort(404))?;
    let mut kept = Vec::with_capacity(completed.len());
    for round in completed.drain(..) {
        if !rounds::realtime_party(round.game) || storage::finalized(code, &round.id).await? {
            kept.push(round);
        }
    }
    Ok(kept)
}

enum HostAction {
    Approve(String),
    Remove(String),
    Lock(bool),
    Close,
    StartRound(String),
    StartPlaylist(director::PlaylistOptions),
    StartTournament(String),
    StartResumable(String),
    StopPlaylist,
    StopResumable(String),
}

impl HostAction {
    fn starts_session(&self) -> bool {
        matches!(
            self,
            Self::StartRound(_)
            | Self::StartPlaylist(_)
            | Self::StartTournament(_)
            | Self::StartResumable(_)
        )
    }
}

struct Affect {
    generation: String,
    schedule: Vec<(String, i64)>,
    active: Option<String>,
    control: Option<String>,
}

/// A session may not be replaced while one of its realtime rounds ended without a fenced
/// authoritative terminal checkpoint. The owner finalizes within one tick in the healthy case;
/// the bounded wait also covers a replacement owner promoted by the process sweep.
async fn wait_for_finalizations(code: &str, room: &Room, at: i64) -> laravel::Result<Vec<String>> {
    let pending = room.pending_finalizations(at);
    if pending.is_empty() {
        return Ok(pending);
    }
    for _ in 0..FINALIZE_WAIT_ATTEMPTS {
        let mut missing = false;
        for round in &pending {
            if !storage::finalized(code, round).await? {
                missing = true;
                break;
            }
        }
        if !missing {
            return Ok(pending);
        }
        tokio::time::sleep(std::time::Duration::from_millis(FINALIZE_WAIT_MS)).await;
    }
    Err(laravel::abort(409))
}

async fn manage(code: &str, credential: &Credential, action: HostAction) -> laravel::Result<Option<state::Snapshot>> {
    let key = key(code)?;
    let current = load(&key).await?;
    if credential.role(&current, now_ms()) != Some(Role::Host) {
        return Err(laravel::abort(404));
    }
    Action::Manage.enforce(&current.channel(Role::Host)).await?;
    let finalized = if action.starts_session() {
        wait_for_finalizations(code, &current, now_ms()).await?
    } else {
        Vec::new()
    };

    let affect = std::sync::Mutex::new(None::<Affect>);
    let (snapshot, channels) = storage::change_from(&key, None, |room, at| {
        if credential.role(room, at) != Some(Role::Host) {
            return Err(laravel::abort(404));
        }
        if action.starts_session() && room.pending_finalizations(at).iter().any(|id| !finalized.contains(id)) {
            return Err(laravel::abort(409));
        }

        let generation = room.instance().to_owned();
        let before = room.realtime_round_at(at).map(|round| round.id);
        room.prune_expired_pending(at);
        let mut channels = room.active_channels();
        match &action {
            HostAction::Approve(id) => {
                channels.extend(room.member_channel(id));
                room.approve(id, at).map_err(|_| laravel::abort(409))?;
            }
            HostAction::Remove(id) => {
                channels.extend(room.member_channel(id));
                room.remove(id).map_err(|_| laravel::abort(409))?;
            }
            HostAction::Lock(value) => room.set_locked(*value),
            HostAction::StartRound(game) => room
                .start_round(
                    game,
                    str::uuid7().to_string(),
                    at,
                    u32::from_str_radix(&str::uuid().to_string()[..8], 16).expect("UUID seed"),
                )
                .map_err(|_| laravel::abort(409))?,
            HostAction::StartPlaylist(options) => room
                .start_playlist(
                    options,
                    str::uuid7().to_string(),
                    at,
                    u32::from_str_radix(&str::uuid().to_string()[..8], 16).expect("UUID seed"),
                )
                .map_err(|_| laravel::abort(409))?,
            HostAction::StartTournament(game) => room
                .start_tournament(
                    game,
                    str::uuid7().to_string(),
                    at,
                    u32::from_str_radix(&str::uuid().to_string()[..8], 16).expect("UUID seed"),
                )
                .map_err(|_| laravel::abort(409))?,
            HostAction::StartResumable(game) => room
                .start_resumable(
                    game,
                    str::uuid7().to_string(),
                    at,
                    u32::from_str_radix(&str::uuid().to_string()[..8], 16).expect("UUID seed"),
                )
                .map_err(|_| laravel::abort(409))?,
            HostAction::StopResumable(id) => room.stop_resumable(id, at).map_err(|_| laravel::abort(409))?,
            HostAction::StopPlaylist => room.stop_playlist(at).map_err(|_| laravel::abort(409))?,
            HostAction::Close => {
                let control = before.clone();
                *affect.lock().unwrap_or_else(|error| error.into_inner()) = Some(Affect {
                    generation,
                    schedule: Vec::new(),
                    active: None,
                    control,
                });
                return Ok(Change::Delete((None, room.all_channels(at))));
            }
        }

        channels.extend(room.active_channels());
        let schedule = room.realtime_schedule(at);
        let active = room.realtime_round_at(at).map(|round| round.id);
        let control = active.clone().or(before);
        *affect.lock().unwrap_or_else(|error| error.into_inner()) = Some(Affect {
            generation,
            schedule,
            active,
            control,
        });
        Ok(Change::Save((Some(room.snapshot(Role::Host, at)), channels)))
    })
    .await?;
    realtime::notify(channels).await;
    if let Some(affect) = affect.into_inner().unwrap_or_else(|error| error.into_inner()) {
        let entries: Vec<_> = affect
            .schedule
            .into_iter()
            .map(|(round, starts_at)| (format!("{code}:{round}"), starts_at))
            .collect();
        storage::index_rounds(&entries).await?;
        actor::changed(code, &affect.generation, affect.control.as_deref()).await;
        if let Some(round) = affect.active {
            actor::ensure(code, &round).await?;
        }
    }
    Ok(snapshot)
}

async fn input(
    code: &str,
    credential: &Credential,
    id: &str,
    sequence: u32,
    value: u32,
) -> laravel::Result<state::Snapshot> {
    let key = key(code)?;
    let current = storage::begin(&key).await?;
    let role = credential
        .role(&current.stored.room, now_ms())
        .ok_or_else(|| laravel::abort(404))?;
    Action::Input.enforce(&current.stored.room.channel(role)).await?;
    let (snapshot, channels) = storage::change_from(&key, Some(current), |room, at| {
        room.prune_expired_pending(at);
        let role = credential.role(room, at).ok_or_else(|| laravel::abort(404))?;
        if room
            .round_view_by_id(id, at)
            .is_some_and(|round| rounds::realtime_party(round.game))
        {
            return Err(laravel::abort(409));
        }
        if !room.input(role, id, sequence, value, at) {
            return Err(laravel::abort(409));
        }

        let channels = room.active_channels();
        Ok(Change::Save((room.snapshot(role, at), channels)))
    })
    .await?;
    realtime::notify(channels).await;
    Ok(snapshot)
}

async fn leave(code: &str, credential: &Credential) -> laravel::Result<()> {
    let key = key(code)?;
    let affect = std::sync::Mutex::new(None::<Affect>);
    let channels = storage::change_from(&key, None, |room, at| {
        room.prune_expired_pending(at);
        let role = credential.role(room, at).ok_or_else(|| laravel::abort(404))?;
        let generation = room.instance().to_owned();
        let control = room.realtime_round_at(at).map(|round| round.id);
        match role {
            Role::Host => {
                *affect.lock().unwrap_or_else(|error| error.into_inner()) = Some(Affect {
                    generation,
                    schedule: Vec::new(),
                    active: None,
                    control,
                });
                Ok(Change::Delete(room.all_channels(at)))
            }
            Role::Member(_) => {
                let departed = room.channel(role);
                room.leave(role).map_err(|_| laravel::abort(404))?;
                let mut channels = room.active_channels();
                channels.push(departed);
                *affect.lock().unwrap_or_else(|error| error.into_inner()) = Some(Affect {
                    generation,
                    schedule: room.realtime_schedule(at),
                    active: room.realtime_round_at(at).map(|round| round.id),
                    control,
                });
                Ok(Change::Save(channels))
            }
        }
    })
    .await?;
    realtime::notify(channels).await;
    if let Some(affect) = affect.into_inner().unwrap_or_else(|error| error.into_inner()) {
        actor::changed(code, &affect.generation, affect.control.as_deref()).await;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use super::*;

    fn room_with_player(at: i64) -> (Room, Credential) {
        let host_token = str::random(48);
        let mut room = Room::new("TEST".into(), str::uuid7().to_string(), &host_token, now() + 120);
        room.join(
            "player-0".into(),
            "PAIR00".into(),
            &str::random(48),
            AdmissionKind::Player,
            at,
        )
        .unwrap();
        room.approve("player-0", at).unwrap();
        let credential = Credential::for_test(room.channel(Role::Host), host_token);
        (room, credential)
    }

    #[laravel::test(app = crate::testing::create_without_database)]
    async fn cancelled_playlist_can_be_replaced_after_discarded_round_deadlines() -> laravel::Result<()> {
        let at = now_ms() - 45_000;
        let (mut room, credential) = room_with_player(at);
        room.start_playlist(
            &director::PlaylistOptions {
                minutes: 1,
                break_seconds: 5,
                games: "fast-tap".into(),
            },
            "playlist".into(),
            at,
            1,
        )
        .unwrap();
        let second = room.round_view_by_id("playlist-1", at).unwrap();
        room.stop_playlist(second.starts_at + 100).unwrap();
        assert_eq!(room.pending_finalizations(now_ms()), vec!["playlist-0".to_owned()]);
        let key = key("TEST")?;
        assert!(storage::create(&key, &room).await?);
        assert!(actor::ensure("TEST", "playlist-0").await?.is_none());
        assert!(storage::finalized("TEST", "playlist-0").await?);
        assert!(actor::ensure("TEST", "playlist-1").await?.is_none());
        assert!(!storage::finalized("TEST", "playlist-1").await?);
        let snapshot = manage("TEST", &credential, HostAction::StartRound("brain-battle".into()))
            .await?
            .unwrap();
        assert_eq!(snapshot.round.unwrap().game, "brain-battle");
        Ok(())
    }

    #[laravel::test(app = crate::testing::create_without_database)]
    async fn waiting_for_finalization_does_not_hold_the_room_mutation_lock() -> laravel::Result<()> {
        let at = now_ms() - 20_000;
        let (mut room, credential) = room_with_player(at);
        room.start_round("fast-tap", "expired".into(), at, 1).unwrap();
        let key = key("TEST")?;
        assert!(storage::create(&key, &room).await?);
        let (started, concurrent) = tokio::join!(
            manage("TEST", &credential, HostAction::StartRound("brain-battle".into())),
            async {
                tokio::time::sleep(Duration::from_millis(100)).await;
                tokio::time::timeout(
                    Duration::from_millis(500),
                    storage::change_from(&key, None, |room, _at| {
                        room.set_locked(true);
                        Ok(Change::Save(()))
                    }),
                )
                .await
                .expect("finalization wait must not block room mutations")?;
                assert!(actor::ensure("TEST", "expired").await?.is_none());
                Ok(())
            },
        );
        let concurrent: laravel::Result<()> = concurrent;
        concurrent?;
        let snapshot = started?.unwrap();
        assert!(snapshot.locked);
        assert_eq!(snapshot.round.unwrap().game, "brain-battle");
        Ok(())
    }
}
