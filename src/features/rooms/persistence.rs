use laravel::config::Section;
use laravel::redis;
use std::time::Duration;

use super::{MAX_ROOM_AGE, now_ms, state::Room};

#[derive(Clone, Section)]
struct RoomStorage {
    #[env("ROOM_REDIS_NAMESPACE", default = "default")]
    namespace: String,
    #[env("ROOM_MAX_ACTIVE", default = 512)]
    max_active: u32,
}

const MAX_RETRIES: u64 = 16;
const CREATE: &str = r#"
if redis.call('EXISTS', KEYS[3]) == 1 then return -1 end
local time = redis.call('TIME')
local now = tonumber(time[1]) * 1000 + math.floor(tonumber(time[2]) / 1000)
redis.call('ZREMRANGEBYSCORE', KEYS[2], '-inf', now)
if redis.call('EXISTS', KEYS[1]) == 1 then return 0 end
if redis.call('ZCARD', KEYS[2]) >= tonumber(ARGV[3]) then return -1 end
redis.call('ZADD', KEYS[2], now + tonumber(ARGV[2]), KEYS[1])
redis.call('PEXPIRE', KEYS[2], ARGV[4])
local created = redis.pcall('SET', KEYS[1], ARGV[1], 'NX', 'PX', ARGV[2])
if type(created) == 'table' and created.err then
    redis.call('ZREM', KEYS[2], KEYS[1])
    return created
end
if not created then
    redis.call('ZREM', KEYS[2], KEYS[1])
    return 0
end
return 1
"#;
const REPLACE: &str = r#"
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
if redis.call('SET', KEYS[1], ARGV[2], 'XX', 'KEEPTTL') then return 1 end
return 0
"#;
const DELETE: &str = r#"
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
redis.call('ZREM', KEYS[2], KEYS[1])
return redis.call('DEL', KEYS[1])
"#;

struct Version {
    raw: String,
    room: Room,
}

pub enum Change<T> {
    Save(T),
    Delete(T),
}

fn namespace() -> laravel::Result<String> {
    let value = laravel::config().section::<RoomStorage>().namespace.clone();
    if value.is_empty()
        || value.len() > 64
        || !value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
    {
        return Err(laravel::abort(503));
    }
    Ok(value)
}

fn capacity_key() -> laravel::Result<String> {
    Ok(format!("playroom:{}:party:active", namespace()?))
}

fn creation_pause_key() -> laravel::Result<String> {
    Ok(format!("playroom:{}:party:creation-paused", namespace()?))
}

pub(super) fn frame_reservations_key() -> laravel::Result<String> {
    Ok(format!("playroom:{}:party:frame-reservations", namespace()?))
}

pub(super) fn admission_key(bucket: &str) -> laravel::Result<String> {
    Ok(format!("playroom:{}:party:admission:{bucket}", namespace()?))
}

pub(super) fn room_key(code: &str) -> laravel::Result<String> {
    if code.len() != 4 || !code.bytes().all(|byte| byte.is_ascii_uppercase()) {
        return Err(laravel::abort(404));
    }

    Ok(format!("playroom:{}:party:room:{code}", namespace()?))
}

async fn version(key: &str) -> laravel::Result<Option<Version>> {
    let Some(raw) = redis::get(key).await? else {
        return Ok(None);
    };
    let room: Room = serde_json::from_str(&raw)?;
    if room.expires_at * 1_000 <= now_ms() {
        return Ok(None);
    }

    Ok(Some(Version { raw, room }))
}

pub async fn read(key: &str) -> laravel::Result<Option<Room>> {
    Ok(version(key).await?.map(|stored| stored.room))
}

pub async fn create(code: &str, room: &Room) -> laravel::Result<bool> {
    let remaining = room.expires_at * 1_000 - now_ms();
    if remaining <= 0 {
        return Err(laravel::abort(404));
    }
    let max_active = laravel::config().section::<RoomStorage>().max_active;
    if max_active == 0 || max_active > 10_000 {
        return Err(laravel::abort(503));
    }
    let result: i64 = redis::default_connection()?
        .eval(CREATE)
        .key(room_key(code)?)
        .key(capacity_key()?)
        .key(creation_pause_key()?)
        .arg(serde_json::to_string(room)?)
        .arg(remaining)
        .arg(max_active)
        .arg(MAX_ROOM_AGE * 1_000 + 1_000)
        .await?;
    match result {
        1 => Ok(true),
        0 => Ok(false),
        _ => Err(laravel::abort(503)),
    }
}

async fn replace(code: &str, stored: &Version) -> laravel::Result<bool> {
    let changed: i64 = redis::default_connection()?
        .eval(REPLACE)
        .key(room_key(code)?)
        .arg(&stored.raw)
        .arg(serde_json::to_string(&stored.room)?)
        .await?;
    Ok(changed == 1)
}

async fn delete(code: &str, stored: &Version) -> laravel::Result<bool> {
    let changed: i64 = redis::default_connection()?
        .eval(DELETE)
        .key(room_key(code)?)
        .key(capacity_key()?)
        .arg(&stored.raw)
        .await?;
    Ok(changed == 1)
}

pub async fn change<T>(code: &str, apply: impl Fn(&mut Room, i64) -> laravel::Result<Change<T>>) -> laravel::Result<T> {
    let key = room_key(code)?;
    for attempt in 0..MAX_RETRIES {
        let mut stored = version(&key).await?.ok_or_else(|| laravel::abort(404))?;
        let result = apply(&mut stored.room, now_ms())?;
        if stored.room.expires_at * 1_000 <= now_ms() {
            return Err(laravel::abort(404));
        }
        let (committed, result) = match result {
            Change::Save(result) => (replace(code, &stored).await?, result),
            Change::Delete(result) => (delete(code, &stored).await?, result),
        };
        if committed {
            return Ok(result);
        }
        tokio::time::sleep(Duration::from_millis(1 + attempt.min(8))).await;
    }

    Err(laravel::abort(503))
}

pub(super) const MAX_STREAMS: u32 = 64;
pub(super) const RESERVATION_MS: i64 = 20_000;
const RESERVE: &str = r#"
local time = redis.call('TIME')
local now = tonumber(time[1]) * 1000 + math.floor(tonumber(time[2]) / 1000)
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now)
if redis.call('ZSCORE', KEYS[1], ARGV[1]) then return 0 end
if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[2]) then return 0 end
redis.call('ZADD', KEYS[1], now + tonumber(ARGV[3]), ARGV[1])
redis.call('PEXPIRE', KEYS[1], ARGV[3])
return 1
"#;

pub(super) async fn reserve(channel: &str, round: &str) -> laravel::Result<()> {
    let key = frame_reservations_key()?;
    let accepted: i64 = redis::default_connection()?
        .eval(RESERVE)
        .key(key)
        .arg(format!("{channel}:{round}"))
        .arg(MAX_STREAMS)
        .arg(RESERVATION_MS)
        .await?;
    if accepted != 1 {
        return Err(laravel::abort(429));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use laravel::str;

    use super::*;
    use crate::features::rooms::state::Role;

    fn room(code: &str) -> Room {
        Room::new(
            code.to_owned(),
            str::uuid7().to_string(),
            &str::random(48),
            now_ms() / 1_000 + 60,
        )
    }

    fn tiny_capacity() -> laravel::Application {
        crate::testing::configure().with_env("ROOM_MAX_ACTIVE", "1").create()
    }

    fn invalid_namespace() -> laravel::Application {
        crate::testing::configure()
            .with_env("ROOM_REDIS_NAMESPACE", "foreign:prefix")
            .create()
    }

    #[laravel::test(app = invalid_namespace)]
    async fn invalid_scope_cannot_construct_a_room_key() {
        assert!(room_key("TEST").is_err());
        assert!(capacity_key().is_err());
        assert!(creation_pause_key().is_err());
        assert!(frame_reservations_key().is_err());
        assert!(admission_key("create").is_err());
    }

    #[laravel::test(app = crate::testing::create)]
    async fn room_keys_remain_in_the_owned_top_level_namespace() -> laravel::Result<()> {
        let room = room_key("TEST")?;
        let expected = format!("playroom:{}:party:", namespace()?);
        assert_eq!(room, format!("{expected}room:TEST"));
        assert_eq!(capacity_key()?, format!("{expected}active"));
        assert_eq!(creation_pause_key()?, format!("{expected}creation-paused"));
        assert_eq!(frame_reservations_key()?, format!("{expected}frame-reservations"));
        assert_eq!(admission_key("join")?, format!("{expected}admission:join"));
        Ok(())
    }

    #[laravel::test(app = tiny_capacity)]
    async fn room_capacity_recovers_after_actual_redis_expiry() -> laravel::Result<()> {
        let first = room_key("TEST")?;
        let short = Room::new(
            "TEST".into(),
            str::uuid7().to_string(),
            &str::random(48),
            now_ms() / 1_000 + 2,
        );
        assert!(create("TEST", &short).await?);
        let second = room_key("NEXT")?;
        assert!(create("NEXT", &room("NEXT")).await.is_err());
        tokio::time::sleep(Duration::from_millis(2_100)).await;
        assert!(read(&first).await?.is_none());
        assert!(create("NEXT", &room("NEXT")).await?);
        let count: i64 = redis::default_connection()?
            .command("ZCARD")
            .arg(capacity_key()?)
            .await?;
        assert_eq!(count, 1);
        let stored = version(&second).await?.unwrap();
        assert!(delete("NEXT", &stored).await?);
        let count: i64 = redis::default_connection()?
            .command("ZCARD")
            .arg(capacity_key()?)
            .await?;
        assert_eq!(count, 0);
        Ok(())
    }

    #[laravel::test(app = crate::testing::create)]
    async fn maintenance_pause_blocks_creation_without_blocking_existing_rooms() -> laravel::Result<()> {
        let first = room_key("TEST")?;
        let second = room_key("NEXT")?;
        assert!(create("TEST", &room("TEST")).await?);
        let _: String = redis::default_connection()?
            .command("SET")
            .arg(creation_pause_key()?)
            .arg("1")
            .await?;
        assert!(create("NEXT", &room("NEXT")).await.is_err());
        assert!(read(&second).await?.is_none());
        let count: i64 = redis::default_connection()?
            .command("ZCARD")
            .arg(capacity_key()?)
            .await?;
        assert_eq!(count, 1);
        let mut existing = version(&first).await?.unwrap();
        existing.room.set_locked(true);
        assert!(replace("TEST", &existing).await?);
        let existing = version(&first).await?.unwrap();
        assert!(delete("TEST", &existing).await?);
        assert!(create("NEXT", &room("NEXT")).await.is_err());
        let removed: i64 = redis::default_connection()?
            .command("DEL")
            .arg(creation_pause_key()?)
            .await?;
        assert_eq!(removed, 1);
        assert!(create("NEXT", &room("NEXT")).await?);
        Ok(())
    }

    #[laravel::test(app = crate::testing::create)]
    async fn stale_writes_and_deletions_cannot_overwrite_newer_or_reused_rooms() -> laravel::Result<()> {
        let key = room_key("TEST")?;
        let initial = room("TEST");
        assert!(create("TEST", &initial).await?);
        assert!(!create("TEST", &room("TEST")).await?);
        let mut stale = version(&key).await?.unwrap();
        let mut current = version(&key).await?.unwrap();
        let ttl_before: i64 = redis::default_connection()?.command("PTTL").arg(&key).await?;
        current.room.set_locked(true);
        assert!(replace("TEST", &current).await?);
        let ttl_after: i64 = redis::default_connection()?.command("PTTL").arg(&key).await?;
        assert!(ttl_after > 0 && ttl_after <= ttl_before);
        stale.room.set_locked(false);
        assert!(!replace("TEST", &stale).await?);
        assert!(!delete("TEST", &stale).await?);
        let locked = version(&key).await?.unwrap();
        assert!(delete("TEST", &locked).await?);
        assert!(read(&key).await?.is_none());
        assert!(!replace("TEST", &locked).await?);

        let replacement = room("TEST");
        assert!(create("TEST", &replacement).await?);
        assert!(!replace("TEST", &locked).await?);
        assert!(!delete("TEST", &locked).await?);
        let count: i64 = redis::default_connection()?
            .command("ZCARD")
            .arg(capacity_key()?)
            .await?;
        assert_eq!(count, 1);
        let current = version(&key).await?.unwrap();
        assert_eq!(current.room.channel(Role::Host), replacement.channel(Role::Host));
        assert!(delete("TEST", &current).await?);
        Ok(())
    }
}
