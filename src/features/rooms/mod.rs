mod credential;
mod director;
pub mod http;
mod limits;
mod persistence;
mod realtime;
mod rounds;
mod state;
mod stream;

use credential::Credential;
use laravel::str;
use limits::Action;
use state::{AdmissionKind, Role, Room};
use persistence::Change;

const MAX_ROOM_AGE: i64 = 7_200;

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
    persistence::read(key).await?.ok_or_else(|| laravel::abort(404))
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

        let key = persistence::key(&code)?;
        let room = Room::new(code.clone(), str::uuid7().to_string(), &token, now() + MAX_ROOM_AGE);
        if persistence::create(&key, &room).await? {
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
    let key = persistence::key(code)?;
    let current = load(&key).await?;
    let instance = current.channel(Role::Host);
    Action::Join.enforce(&instance).await?;

    let (admission, channels) = persistence::change(&key, |room, at| {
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

async fn snapshot(code: &str, credential: &Credential) -> laravel::Result<state::Snapshot> {
    let key = persistence::key(code)?;
    let room = load(&key).await?;
    let role = credential.role(&room, now_ms()).ok_or_else(|| laravel::abort(404))?;
    Action::Read.enforce(&room.channel(role)).await?;
    let room = load(&key).await?;
    let at = now_ms();
    let role = credential.role(&room, at).ok_or_else(|| laravel::abort(404))?;
    Ok(room.snapshot(role, at))
}

async fn results(code: &str, credential: &Credential) -> laravel::Result<Vec<rounds::CompletedRound>> {
    let key = persistence::key(code)?;
    let room = load(&key).await?;
    let role = credential.role(&room, now_ms()).ok_or_else(|| laravel::abort(404))?;
    Action::Read.enforce(&room.channel(role)).await?;
    let room = load(&key).await?;
    let at = now_ms();
    let role = credential.role(&room, at).ok_or_else(|| laravel::abort(404))?;
    room.completed_results(role, at).ok_or_else(|| laravel::abort(404))
}

enum HostAction {
    Approve(String),
    Remove(String),
    Lock(bool),
    Close,
    StartRound(String),
    StartPlaylist(director::PlaylistOptions),
    StopPlaylist,
}

async fn manage(code: &str, credential: &Credential, action: HostAction) -> laravel::Result<Option<state::Snapshot>> {
    let key = persistence::key(code)?;
    let current = load(&key).await?;
    if credential.role(&current, now_ms()) != Some(Role::Host) {
        return Err(laravel::abort(404));
    }
    Action::Manage.enforce(&current.channel(Role::Host)).await?;

    let (snapshot, channels) = persistence::change(&key, |room, at| {
        if credential.role(room, at) != Some(Role::Host) {
            return Err(laravel::abort(404));
        }

        room.prune_expired_pending(at);
        let mut channels = room.active_channels();
        match &action {
            HostAction::Approve(id) => {
                channels.extend(room.member_channel(id));
                room.approve(id, at).map_err(|_| laravel::abort(409))?;
            }
            HostAction::Remove(id) => {
                channels.extend(room.member_channel(id));
                room.remove(id).map_err(|_| laravel::abort(404))?;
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
            HostAction::StopPlaylist => room.stop_playlist(at).map_err(|_| laravel::abort(409))?,
            HostAction::Close => return Ok(Change::Delete((None, room.all_channels(at)))),
        }

        channels.extend(room.active_channels());
        Ok(Change::Save((Some(room.snapshot(Role::Host, at)), channels)))
    })
    .await?;
    realtime::notify(channels).await;
    Ok(snapshot)
}

async fn input(
    code: &str,
    credential: &Credential,
    id: &str,
    sequence: u32,
    value: u32,
) -> laravel::Result<state::Snapshot> {
    let key = persistence::key(code)?;
    let current = load(&key).await?;
    let role = credential.role(&current, now_ms()).ok_or_else(|| laravel::abort(404))?;
    Action::Input.enforce(&current.channel(role)).await?;

    let (snapshot, channels) = persistence::change(&key, |room, at| {
        room.prune_expired_pending(at);
        let role = credential.role(room, at).ok_or_else(|| laravel::abort(404))?;
        if !room.input(role, id, sequence, value, at) {
            return Err(laravel::abort(409));
        }

        Ok(Change::Save((room.snapshot(role, at), room.active_channels())))
    })
    .await?;
    realtime::notify(channels).await;
    Ok(snapshot)
}

async fn leave(code: &str, credential: &Credential) -> laravel::Result<()> {
    let key = persistence::key(code)?;
    let channels = persistence::change(&key, |room, at| {
        room.prune_expired_pending(at);
        let role = credential.role(room, at).ok_or_else(|| laravel::abort(404))?;
        match role {
            Role::Host => Ok(Change::Delete(room.all_channels(at))),
            Role::Member(_) => {
                let departed = room.channel(role);
                room.leave(role).map_err(|_| laravel::abort(404))?;
                let mut channels = room.active_channels();
                channels.push(departed);
                Ok(Change::Save(channels))
            }
        }
    })
    .await?;
    realtime::notify(channels).await;
    Ok(())
}
