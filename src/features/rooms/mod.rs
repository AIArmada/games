mod credential;
pub mod http;
mod limits;
mod realtime;
mod rounds;
mod state;

use credential::Credential;
use laravel::cache;
use laravel::prelude::*;
use laravel::str;
use limits::Action;
use state::{Role, Room};

const MAX_ROOM_AGE: i64 = 7_200;

struct Admission {
    code: String,
    token: String,
    room: state::Snapshot,
}

fn key(code: &str) -> laravel::Result<String> {
    if code.len() != 4 || !code.bytes().all(|byte| byte.is_ascii_uppercase()) {
        return Err(laravel::abort(404));
    }

    Ok(format!("party:room:{code}"))
}

fn now() -> i64 {
    laravel::now().timestamp().as_second()
}

fn now_ms() -> i64 {
    laravel::now().timestamp().as_millisecond()
}

async fn load(key: &str) -> laravel::Result<Room> {
    let room: Room = cache::get(key).await?.ok_or_else(|| laravel::abort(404))?;
    if room.expires_at <= now() {
        return Err(laravel::abort(404));
    }

    Ok(room)
}

async fn save(key: &str, room: &Room) -> laravel::Result<()> {
    let remaining = room.expires_at - now();
    if remaining <= 0 {
        return Err(laravel::abort(404));
    }

    cache::put(key, room, remaining.seconds()).await?;
    Ok(())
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
        let admission = cache::lock(&format!("{key}:lock"), 30.seconds())?
            .block(2.seconds())
            .get(async || {
                let room = Room::new(code.clone(), str::uuid7().to_string(), &token, now() + MAX_ROOM_AGE);
                if cache::add(&key, &room, MAX_ROOM_AGE.seconds()).await? {
                    return Ok(Some(Admission {
                        code: code.clone(),
                        token: token.clone(),
                        room: room.snapshot(Role::Host, now_ms()),
                    }));
                }
                Ok(None)
            })
            .await?;
        if let Some(admission) = admission {
            return Ok(admission);
        }
    }

    Err(laravel::abort(503))
}

async fn join(code: &str) -> laravel::Result<Admission> {
    let key = key(code)?;
    let current = load(&key).await?;
    let instance = current.channel(Role::Host);
    Action::Join.enforce(&instance).await?;

    let (admission, channels) = cache::lock(&format!("{key}:lock"), 30.seconds())?
        .block(2.seconds())
        .get(async || {
            let mut room = load(&key).await?;
            if room.channel(Role::Host) != instance {
                return Err(laravel::abort(404));
            }
            let at = now_ms();
            let token = str::random(48);
            let id = str::uuid7().to_string();
            let pair = (0..12)
                .map(|_| str::random(6).to_ascii_uppercase())
                .find(|pair| room.pair_available(pair, at))
                .ok_or_else(|| laravel::abort(503))?;
            let role = room.join(id, pair, &token, at).map_err(|_| laravel::abort(409))?;
            save(&key, &room).await?;

            Ok((
                Admission {
                    code: code.to_owned(),
                    token,
                    room: room.snapshot(role, at),
                },
                vec![room.channel(Role::Host)],
            ))
        })
        .await?;
    realtime::notify(channels).await;
    Ok(admission)
}

async fn snapshot(code: &str, credential: &Credential) -> laravel::Result<state::Snapshot> {
    let room = load(&key(code)?).await?;
    let role = credential.role(&room, now_ms()).ok_or_else(|| laravel::abort(404))?;
    Action::Read.enforce(&room.channel(role)).await?;
    let at = now_ms();
    let role = credential.role(&room, at).ok_or_else(|| laravel::abort(404))?;
    Ok(room.snapshot(role, at))
}

enum HostAction {
    Approve(String),
    Remove(String),
    Lock(bool),
    Close,
    StartRound(String),
}

async fn manage(code: &str, credential: &Credential, action: HostAction) -> laravel::Result<Option<state::Snapshot>> {
    let key = key(code)?;
    let current = load(&key).await?;
    if credential.role(&current, now_ms()) != Some(Role::Host) {
        return Err(laravel::abort(404));
    }
    Action::Manage.enforce(&current.channel(Role::Host)).await?;

    let (snapshot, channels) = cache::lock(&format!("{key}:lock"), 30.seconds())?
        .block(2.seconds())
        .get(async || {
            let mut room = load(&key).await?;
            let at = now_ms();
            if credential.role(&room, at) != Some(Role::Host) {
                return Err(laravel::abort(404));
            }

            room.prune_expired_pending(at);
            let mut channels = room.active_channels();
            match action {
                HostAction::Approve(id) => {
                    channels.extend(room.player_channel(&id));
                    room.approve(&id, at).map_err(|_| laravel::abort(409))?;
                }
                HostAction::Remove(id) => {
                    channels.extend(room.player_channel(&id));
                    room.remove(&id).map_err(|_| laravel::abort(404))?;
                }
                HostAction::Lock(value) => room.set_locked(value),
                HostAction::StartRound(game) => room
                    .start_round(
                        &game,
                        str::uuid7().to_string(),
                        at,
                        u32::from_str_radix(&str::uuid().to_string()[..8], 16).expect("UUID seed"),
                    )
                    .map_err(|_| laravel::abort(409))?,
                HostAction::Close => {
                    cache::forget(&key).await?;
                    return Ok((None, room.all_channels(at)));
                }
            }

            save(&key, &room).await?;
            channels.extend(room.active_channels());
            Ok((Some(room.snapshot(Role::Host, now_ms())), channels))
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
    let key = key(code)?;
    let current = load(&key).await?;
    let role = credential.role(&current, now_ms()).ok_or_else(|| laravel::abort(404))?;
    Action::Input.enforce(&current.channel(role)).await?;

    let (snapshot, channels) = cache::lock(&format!("{key}:lock"), 30.seconds())?
        .block(2.seconds())
        .get(async || {
            let mut room = load(&key).await?;
            let at = now_ms();
            room.prune_expired_pending(at);
            let role = credential.role(&room, at).ok_or_else(|| laravel::abort(404))?;
            if !room.input(role, id, sequence, value, at) {
                return Err(laravel::abort(409));
            }
            save(&key, &room).await?;
            Ok((room.snapshot(role, now_ms()), room.active_channels()))
        })
        .await?;
    realtime::notify(channels).await;
    Ok(snapshot)
}

async fn leave(code: &str, credential: &Credential) -> laravel::Result<()> {
    let key = key(code)?;
    let channels = cache::lock(&format!("{key}:lock"), 30.seconds())?
        .block(2.seconds())
        .get(async || {
            let mut room = load(&key).await?;
            let at = now_ms();
            room.prune_expired_pending(at);
            let role = credential.role(&room, at).ok_or_else(|| laravel::abort(404))?;
            match role {
                Role::Host => {
                    cache::forget(&key).await?;
                    Ok(room.all_channels(at))
                }
                Role::Player(_) => {
                    let departed = room.channel(role);
                    room.leave(role).map_err(|_| laravel::abort(404))?;
                    save(&key, &room).await?;
                    let mut channels = room.active_channels();
                    channels.push(departed);
                    Ok(channels)
                }
            }
        })
        .await?;
    realtime::notify(channels).await;
    Ok(())
}
