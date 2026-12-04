pub mod http;
mod state;

use laravel::cache;
use laravel::prelude::*;
use laravel::str;
use serde::Serialize;
use state::{Role, Room};

const MAX_ROOM_AGE: i64 = 7_200;

#[derive(Serialize)]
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
        let room = Room::new(code.clone(), &token, now() + MAX_ROOM_AGE);
        if cache::add(&key, &room, MAX_ROOM_AGE.seconds()).await? {
            return Ok(Admission {
                code,
                token,
                room: room.snapshot(Role::Host),
            });
        }
    }

    Err(laravel::abort(503))
}

pub async fn join(code: &str) -> laravel::Result<Admission> {
    let key = key(code)?;
    cache::lock(&format!("{key}:lock"), 30.seconds())?
        .block(2.seconds())
        .get(async || {
            let mut room = load(&key).await?;
            let token = str::random(48);
            let id = str::uuid7().to_string();
            let pair = (0..12)
                .map(|_| str::random(6).to_ascii_uppercase())
                .find(|pair| room.pair_available(pair))
                .ok_or_else(|| laravel::abort(503))?;
            let role = room.join(id, pair, &token).map_err(|_| laravel::abort(409))?;
            save(&key, &room).await?;

            Ok(Admission {
                code: code.to_owned(),
                token,
                room: room.snapshot(role),
            })
        })
        .await
}

pub async fn snapshot(code: &str, token: &str) -> laravel::Result<state::Snapshot> {
    let room = load(&key(code)?).await?;
    let role = room.role(token).ok_or_else(|| laravel::abort(404))?;
    Ok(room.snapshot(role))
}

enum HostAction {
    Approve(String),
    Remove(String),
    Lock(bool),
    Close,
}

pub async fn manage(code: &str, token: &str, action: HostAction) -> laravel::Result<Option<state::Snapshot>> {
    let key = key(code)?;
    cache::lock(&format!("{key}:lock"), 30.seconds())?
        .block(2.seconds())
        .get(async || {
            let mut room = load(&key).await?;
            if room.role(token) != Some(Role::Host) {
                return Err(laravel::abort(404));
            }

            match action {
                HostAction::Approve(id) => room.approve(&id).map_err(|_| laravel::abort(409))?,
                HostAction::Remove(id) => room.remove(&id).map_err(|_| laravel::abort(404))?,
                HostAction::Lock(value) => room.set_locked(value),
                HostAction::Close => {
                    cache::forget(&key).await?;
                    return Ok(None);
                }
            }

            save(&key, &room).await?;
            Ok(Some(room.snapshot(Role::Host)))
        })
        .await
}
