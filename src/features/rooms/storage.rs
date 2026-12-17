use laravel::config::Section;
use laravel::redis;
use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use super::{MAX_ROOM_AGE, now_ms, state::Room};

#[derive(Clone, Section)]
struct RoomStorage {
    #[env("ROOM_REDIS_NAMESPACE", default = "playroom")]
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
local created = redis.pcall('HSETNX', KEYS[1], 'payload', ARGV[1])
if type(created) == 'table' and created.err then
    redis.call('ZREM', KEYS[2], KEYS[1])
    return created
end
if created == 0 then
    redis.call('ZREM', KEYS[2], KEYS[1])
    return 0
end
redis.call('HSET', KEYS[1], 'rev', '0', 'gen', ARGV[5])
redis.call('PEXPIRE', KEYS[1], ARGV[2])
return 1
"#;
const REPLACE: &str = r#"
local rev = redis.call('HGET', KEYS[1], 'rev')
if not rev or tonumber(rev) ~= tonumber(ARGV[1]) then return 0 end
if redis.call('HGET', KEYS[1], 'gen') ~= ARGV[2] then return 0 end
redis.call('HSET', KEYS[1], 'rev', tonumber(ARGV[1]) + 1, 'payload', ARGV[3])
return 1
"#;
const REPLACE_WM: &str = r#"
local rev = redis.call('HGET', KEYS[1], 'rev')
if not rev or tonumber(rev) ~= tonumber(ARGV[1]) then return 0 end
if redis.call('HGET', KEYS[1], 'gen') ~= ARGV[2] then return 0 end
local floor = tonumber(redis.call('GET', KEYS[2]) or '0')
if floor >= tonumber(ARGV[4]) then return 0 end
redis.call('HSET', KEYS[1], 'rev', tonumber(ARGV[1]) + 1, 'payload', ARGV[3])
return 1
"#;
const DELETE: &str = r#"
local rev = redis.call('HGET', KEYS[1], 'rev')
if not rev or tonumber(rev) ~= tonumber(ARGV[1]) then return 0 end
if redis.call('HGET', KEYS[1], 'gen') ~= ARGV[2] then return 0 end
redis.call('ZREM', KEYS[2], KEYS[1])
return redis.call('DEL', KEYS[1])
"#;

pub(super) struct Version {
    pub(super) rev: u64,
    pub(super) generation: String,
    pub(super) room: Room,
}

pub enum Change<T> {
    Save(T),
    Delete(T),
}

pub(super) fn namespace() -> String {
    laravel::config().section::<RoomStorage>().namespace.clone()
}

fn capacity_key() -> String {
    format!("{}:party:active", namespace())
}

fn creation_pause_key() -> String {
    format!("{}:party:creation-paused", namespace())
}

pub fn key(code: &str) -> laravel::Result<String> {
    if code.len() != 4 || !code.bytes().all(|byte| byte.is_ascii_uppercase()) {
        return Err(laravel::abort(404));
    }

    Ok(format!("{}:party:room:{code}", namespace()))
}

pub(super) async fn version(key: &str) -> laravel::Result<Option<Version>> {
    let mut fields: Vec<Option<String>> = redis::default_connection()?
        .command("HMGET")
        .arg(key)
        .arg("rev")
        .arg("gen")
        .arg("payload")
        .await?;
    if fields.len() != 3 {
        return Err(laravel::abort(503));
    }
    if fields.iter().all(Option::is_none) {
        return Ok(None);
    }
    let (Some(payload), Some(generation), Some(rev)) =
        (fields.pop().flatten(), fields.pop().flatten(), fields.pop().flatten())
    else {
        return Err(laravel::abort(503));
    };
    let rev: u64 = rev.parse().map_err(|_| laravel::abort(503))?;
    let room: Room = serde_json::from_str(&payload)?;
    if generation != room.instance() {
        return Err(laravel::abort(503));
    }
    if room.expires_at * 1_000 <= now_ms() {
        return Ok(None);
    }

    Ok(Some(Version { rev, generation, room }))
}

pub async fn read(key: &str) -> laravel::Result<Option<Room>> {
    Ok(version(key).await?.map(|stored| stored.room))
}

pub async fn create(key: &str, room: &Room) -> laravel::Result<bool> {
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
        .key(key)
        .key(capacity_key())
        .key(creation_pause_key())
        .arg(serde_json::to_string(room)?)
        .arg(remaining)
        .arg(max_active)
        .arg(MAX_ROOM_AGE * 1_000 + 1_000)
        .arg(room.instance())
        .await?;
    match result {
        1 => Ok(true),
        0 => Ok(false),
        _ => Err(laravel::abort(503)),
    }
}

async fn replace(key: &str, stored: &Version, watermark: Option<&str>) -> laravel::Result<bool> {
    let payload = serde_json::to_string(&stored.room)?;
    let changed: i64 = match watermark {
        Some(published) => {
            redis::default_connection()?
                .eval(REPLACE_WM)
                .key(key)
                .key(published)
                .arg(stored.rev)
                .arg(&stored.generation)
                .arg(payload)
                .arg(stored.room.revision())
                .await?
        }
        None => {
            redis::default_connection()?
                .eval(REPLACE)
                .key(key)
                .arg(stored.rev)
                .arg(&stored.generation)
                .arg(payload)
                .await?
        }
    };
    Ok(changed == 1)
}

async fn delete(key: &str, stored: &Version) -> laravel::Result<bool> {
    let changed: i64 = redis::default_connection()?
        .eval(DELETE)
        .key(key)
        .key(capacity_key())
        .arg(stored.rev)
        .arg(&stored.generation)
        .await?;
    Ok(changed == 1)
}

fn room_locks() -> &'static Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>> {
    static LOCKS: OnceLock<Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>> = OnceLock::new();
    LOCKS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn room_lock(key: &str) -> Arc<tokio::sync::Mutex<()>> {
    let mut locks = room_locks().lock().unwrap_or_else(|error| error.into_inner());
    locks
        .entry(key.to_owned())
        .or_insert_with(|| Arc::new(tokio::sync::Mutex::new(())))
        .clone()
}

fn prune_room_lock(key: &str) {
    let mut locks = room_locks().lock().unwrap_or_else(|error| error.into_inner());
    if locks.get(key).is_some_and(|lock| Arc::strong_count(lock) == 1) {
        locks.remove(key);
    }
}

struct RoomLease {
    key: String,
    lock: Option<Arc<tokio::sync::Mutex<()>>>,
    guard: Option<tokio::sync::OwnedMutexGuard<()>>,
}

impl RoomLease {
    async fn acquire(key: &str) -> Self {
        let mut lease = Self {
            key: key.to_owned(),
            lock: Some(room_lock(key)),
            guard: None,
        };
        lease.guard = Some(lease.lock.as_ref().unwrap().clone().lock_owned().await);
        lease
    }
}

impl Drop for RoomLease {
    fn drop(&mut self) {
        drop(self.guard.take());
        drop(self.lock.take());
        prune_room_lock(&self.key);
    }
}

pub(super) struct Mutation {
    lease: RoomLease,
    pub(super) stored: Version,
}

pub(super) async fn begin(key: &str) -> laravel::Result<Mutation> {
    let lease = RoomLease::acquire(key).await;
    let stored = version(key).await?.ok_or_else(|| laravel::abort(404))?;
    Ok(Mutation { lease, stored })
}

pub(super) async fn change_from<T>(
    key: &str,
    mut base: Option<Mutation>,
    apply: impl Fn(&mut Room, i64) -> laravel::Result<Change<T>>,
) -> laravel::Result<T> {
    for attempt in 0..MAX_RETRIES {
        let Mutation { lease, mut stored } = match base.take() {
            Some(mutation) => mutation,
            None => begin(key).await?,
        };
        // Watermark: a lifecycle snapshot must outrank every frame the actor already published
        // for the current realtime round. Raise the domain revision above the published floor
        // before applying, and let REPLACE atomically reject any candidate at/below the floor.
        // Lookup failures fail closed: no lifecycle write may bypass the watermark.
        let at = now_ms();
        let watermark_round = stored.room.realtime_round_at(at).map(|round| round.id);
        if let Some(round) = &watermark_round {
            let floor = published_revision(stored.room.code(), round).await?;
            stored.room.raise_revision(floor.saturating_add(1));
        }
        let result = match apply(&mut stored.room, at) {
            Ok(result) => result,
            Err(error) => {
                let unchanged = version(key)
                    .await?
                    .is_some_and(|current| current.rev == stored.rev && current.generation == stored.generation);
                if unchanged {
                    return Err(error);
                }
                drop(lease);
                tokio::time::sleep(Duration::from_millis(1 + attempt.min(8))).await;
                continue;
            }
        };
        if stored.room.expires_at * 1_000 <= now_ms() {
            return Err(laravel::abort(404));
        }
        let watermark = match (&result, &watermark_round) {
            (Change::Save(_), Some(round)) => Some(published_key(stored.room.code(), round)?),
            _ => None,
        };
        let (committed, result) = match result {
            Change::Save(result) => (replace(key, &stored, watermark.as_deref()).await?, result),
            Change::Delete(result) => (delete(key, &stored).await?, result),
        };
        drop(lease);
        if committed {
            return Ok(result);
        }
        tokio::time::sleep(Duration::from_millis(1 + attempt.min(8))).await;
    }

    Err(laravel::abort(503))
}

const RENEW_LEASE: &str = r#"
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
redis.call('PEXPIRE', KEYS[1], ARGV[2])
return 1
"#;
const RELEASE_LEASE: &str = r#"
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
return redis.call('DEL', KEYS[1])
"#;
const FENCED_REPLACE: &str = r#"
local rev = redis.call('HGET', KEYS[1], 'rev')
if not rev or tonumber(rev) ~= tonumber(ARGV[1]) then return 0 end
if redis.call('HGET', KEYS[1], 'gen') ~= ARGV[2] then return 0 end
if redis.call('GET', KEYS[2]) ~= ARGV[3] then return 0 end
redis.call('HSET', KEYS[1], 'rev', tonumber(ARGV[1]) + 1, 'payload', ARGV[4])
return 1
"#;
const FENCED_FINALIZE: &str = r#"
local rev = redis.call('HGET', KEYS[1], 'rev')
if not rev or tonumber(rev) ~= tonumber(ARGV[1]) then return 0 end
if redis.call('HGET', KEYS[1], 'gen') ~= ARGV[2] then return 0 end
if redis.call('GET', KEYS[2]) ~= ARGV[3] then return 0 end
redis.call('HSET', KEYS[1], 'rev', tonumber(ARGV[1]) + 1, 'payload', ARGV[4])
redis.call('SET', KEYS[3], '1', 'EX', ARGV[5])
if redis.call('ZSCORE', KEYS[4], ARGV[6]) then redis.call('ZREM', KEYS[4], ARGV[6]) end
redis.call('PUBLISH', KEYS[5], ARGV[7])
local published = tonumber(redis.call('GET', KEYS[6]) or '0')
if tonumber(ARGV[8]) > published then redis.call('SET', KEYS[6], ARGV[8], 'EX', ARGV[5]) end
return 1
"#;
const FENCED_CLOSE: &str = r#"
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
redis.call('PUBLISH', KEYS[2], ARGV[2])
return 1
"#;
const FENCED_PUBLISH: &str = r#"
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
if redis.call('HGET', KEYS[3], 'gen') ~= ARGV[6] then return 0 end
local rev = redis.call('HGET', KEYS[3], 'rev')
if not rev or tonumber(rev) ~= tonumber(ARGV[4]) then return -1 end
redis.call('PUBLISH', KEYS[2], ARGV[2])
if ARGV[3] ~= '' then
    local current = tonumber(redis.call('GET', KEYS[4]) or '0')
    local upcoming = tonumber(ARGV[3])
    if upcoming > current then redis.call('SET', KEYS[4], upcoming, 'EX', ARGV[5]) end
end
return 1
"#;

/// Whether an identifier is safe to embed in a Redis key or Pub/Sub channel.
pub(super) fn valid_round(id: &str) -> bool {
    (1..=80).contains(&id.len()) && id.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
}

fn realtime_prefix(code: &str, round: &str) -> laravel::Result<String> {
    if !valid_round(round) {
        return Err(laravel::abort(404));
    }
    // Reuse the canonical code validation performed by `key`.
    key(code)?;
    Ok(format!("{}:rt:{code}:{round}", namespace()))
}

pub(super) fn lease_key(code: &str, round: &str) -> laravel::Result<String> {
    Ok(format!("{}:owner", realtime_prefix(code, round)?))
}

pub(super) fn input_channel(code: &str, round: &str) -> laravel::Result<String> {
    Ok(format!("{}:in", realtime_prefix(code, round)?))
}

pub(super) fn output_channel(code: &str, round: &str) -> laravel::Result<String> {
    Ok(format!("{}:out", realtime_prefix(code, round)?))
}

fn index_key() -> String {
    format!("{}:rt:index", namespace())
}

fn final_key(code: &str, round: &str) -> laravel::Result<String> {
    Ok(format!("{}:final", realtime_prefix(code, round)?))
}

fn published_key(code: &str, round: &str) -> laravel::Result<String> {
    Ok(format!("{}:published", realtime_prefix(code, round)?))
}

pub(super) async fn acquire_lease(key: &str, token: &str, ttl_ms: u64) -> laravel::Result<bool> {
    let acquired: Option<String> = redis::default_connection()?
        .command("SET")
        .arg(key)
        .arg(token)
        .arg("NX")
        .arg("PX")
        .arg(ttl_ms)
        .await?;
    Ok(acquired.is_some())
}

pub(super) async fn lease_exists(key: &str) -> laravel::Result<bool> {
    let count: i64 = redis::default_connection()?.command("EXISTS").arg(key).await?;
    Ok(count == 1)
}

pub(super) async fn renew_lease(key: &str, token: &str, ttl_ms: u64) -> laravel::Result<bool> {
    let renewed: i64 = redis::default_connection()?
        .eval(RENEW_LEASE)
        .key(key)
        .arg(token)
        .arg(ttl_ms)
        .await?;
    Ok(renewed == 1)
}

pub(super) async fn release_lease(key: &str, token: &str) -> laravel::Result<()> {
    let _: i64 = redis::default_connection()?
        .eval(RELEASE_LEASE)
        .key(key)
        .arg(token)
        .await?;
    Ok(())
}

/// Replace the canonical room payload only while this actor still holds the owner lease and
/// the storage revision and room generation it read are unchanged.
pub(super) async fn fenced_replace(
    key: &str,
    lease: &str,
    expected_rev: u64,
    generation: &str,
    token: &str,
    room: &Room,
) -> laravel::Result<bool> {
    let changed: i64 = redis::default_connection()?
        .eval(FENCED_REPLACE)
        .key(key)
        .key(lease)
        .arg(expected_rev)
        .arg(generation)
        .arg(token)
        .arg(serde_json::to_string(room)?)
        .await?;
    Ok(changed == 1)
}

pub(super) async fn index_rounds(entries: &[(String, i64)]) -> laravel::Result<()> {
    if entries.is_empty() {
        return Ok(());
    }
    let mut command = redis::default_connection()?.command("ZADD");
    command = command.arg(index_key()).arg("NX");
    for (member, starts_at) in entries {
        command = command.arg(*starts_at).arg(member);
    }
    let _: i64 = command.await?;
    Ok(())
}

pub(super) async fn remove_index(member: &str) -> laravel::Result<()> {
    let _: i64 = redis::default_connection()?
        .command("ZREM")
        .arg(index_key())
        .arg(member)
        .await?;
    Ok(())
}

const CLAIM_DUE: &str = r#"
local time = redis.call('TIME')
local now = tonumber(time[1]) * 1000 + math.floor(tonumber(time[2]) / 1000)
local members = redis.call('ZRANGEBYSCORE', KEYS[1], '-inf', now, 'LIMIT', 0, ARGV[1])
for _, member in ipairs(members) do
    redis.call('ZADD', KEYS[1], 'XX', now + tonumber(ARGV[2]), member)
end
return members
"#;

pub(super) async fn due_rounds(limit: u32, retry_ms: u64) -> laravel::Result<Vec<String>> {
    redis::default_connection()?
        .eval(CLAIM_DUE)
        .key(index_key())
        .arg(limit)
        .arg(retry_ms)
        .await
}

pub(super) async fn live_room_keys(offset: u64, limit: u32) -> laravel::Result<Vec<String>> {
    redis::default_connection()?
        .command("ZRANGE")
        .arg(capacity_key())
        .arg(offset)
        .arg(offset + u64::from(limit.saturating_sub(1)))
        .await
}

pub(super) struct Finalize<'a> {
    pub key: &'a str,
    pub lease: &'a str,
    pub expected_rev: u64,
    pub generation: &'a str,
    pub token: &'a str,
    pub room: &'a Room,
    pub code: &'a str,
    pub round: &'a str,
    pub member: &'a str,
    /// The already-serialized role-independent `end` publication. The terminal checkpoint and
    /// its publication must be one atomic transaction.
    pub terminal: &'a str,
}

/// Atomically commit the terminal round state, record the completion marker, remove the recovery
/// index entry and publish the terminal frame while the owner lease and revision still match.
pub(super) async fn fenced_finalize(finalize: Finalize<'_>) -> laravel::Result<bool> {
    let Finalize {
        key,
        lease,
        expected_rev,
        generation,
        token,
        room,
        code,
        round,
        member,
        terminal,
    } = finalize;
    let changed: i64 = redis::default_connection()?
        .eval(FENCED_FINALIZE)
        .key(key)
        .key(lease)
        .key(final_key(code, round)?)
        .key(index_key())
        .key(output_channel(code, round)?)
        .key(published_key(code, round)?)
        .arg(expected_rev)
        .arg(generation)
        .arg(token)
        .arg(serde_json::to_string(room)?)
        .arg(MAX_ROOM_AGE)
        .arg(member)
        .arg(terminal)
        .arg(room.revision())
        .await?;
    Ok(changed == 1)
}

/// Publish a close signal while the owner lease still matches, even after the canonical room was
/// deleted or replaced. A close carries no room state, so it does not need the revision fence.
pub(super) async fn publish_close_fenced(code: &str, round: &str, token: &str, payload: &str) -> laravel::Result<bool> {
    let published: i64 = redis::default_connection()?
        .eval(FENCED_CLOSE)
        .key(lease_key(code, round)?)
        .key(output_channel(code, round)?)
        .arg(token)
        .arg(payload)
        .await?;
    Ok(published == 1)
}

pub(super) async fn finalized(code: &str, round: &str) -> laravel::Result<bool> {
    let key = final_key(code, round)?;
    let value: Option<String> = redis::default_connection()?.command("GET").arg(key).await?;
    Ok(value.is_some())
}

/// Highest room revision this round has ever published. A replacement owner raises its in-memory
/// revision above it so a failover cannot make clients observe a revision reset.
pub(super) async fn published_revision(code: &str, round: &str) -> laravel::Result<u64> {
    let value: Option<String> = redis::default_connection()?
        .command("GET")
        .arg(published_key(code, round)?)
        .await?;
    Ok(value.and_then(|value| value.parse().ok()).unwrap_or_default())
}

pub(super) enum Publish {
    Sent,
    /// A canonical lifecycle mutation advanced the room revision. The owner must reload and
    /// reauthorize before its next publication.
    Refresh,
    /// The owner lease moved to another process.
    Lost,
}

/// Publish only while this process still holds the round owner lease and its expected canonical
/// room revision. The checks, publish and published-revision advance are one atomic script, so a
/// stale owner cannot emit a frame or acknowledgement after a replacement or lifecycle mutation.
pub(super) async fn publish_fenced(
    code: &str,
    round: &str,
    token: &str,
    generation: &str,
    expected_rev: u64,
    payload: &str,
    revision: Option<u64>,
) -> laravel::Result<Publish> {
    let published: i64 = redis::default_connection()?
        .eval(FENCED_PUBLISH)
        .key(lease_key(code, round)?)
        .key(output_channel(code, round)?)
        .key(key(code)?)
        .key(published_key(code, round)?)
        .arg(token)
        .arg(payload)
        .arg(revision.map(|revision| revision.to_string()).unwrap_or_default())
        .arg(expected_rev)
        .arg(MAX_ROOM_AGE)
        .arg(generation)
        .await?;
    Ok(match published {
        1 => Publish::Sent,
        -1 => Publish::Refresh,
        _ => Publish::Lost,
    })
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
        crate::testing::configure_without_database()
            .with_env("ROOM_MAX_ACTIVE", "1")
            .create()
    }

    #[laravel::test(app = crate::testing::create_without_database)]
    async fn independent_redis_namespace_cannot_read_or_mutate_another_room() -> laravel::Result<()> {
        let own = key("TEST")?;
        let foreign = format!("other-{}:party:room:TEST", str::random(24));
        let original = room("TEST");
        assert!(create(&own, &original).await?);
        let fields: Vec<Option<String>> = redis::default_connection()?
            .command("HMGET")
            .arg(&own)
            .arg("rev")
            .arg("gen")
            .arg("payload")
            .await?;
        let (rev, generation, raw) = (
            fields[0].clone().unwrap(),
            fields[1].clone().unwrap(),
            fields[2].clone().unwrap(),
        );
        let _: i64 = redis::default_connection()?
            .command("HSET")
            .arg(&foreign)
            .arg("rev")
            .arg(&rev)
            .arg("gen")
            .arg(&generation)
            .arg("payload")
            .arg(&raw)
            .await?;
        let _: i64 = redis::default_connection()?
            .command("PEXPIRE")
            .arg(&foreign)
            .arg(60_000)
            .await?;
        let stored = version(&own).await?.unwrap();
        assert!(delete(&own, &stored).await?);
        assert!(read(&own).await?.is_none());
        let foreign_raw: String = redis::default_connection()?
            .command("HGET")
            .arg(&foreign)
            .arg("payload")
            .await?;
        assert_eq!(foreign_raw, raw);
        let _: i64 = redis::default_connection()?.command("DEL").arg(&foreign).await?;
        Ok(())
    }

    #[laravel::test(app = tiny_capacity)]
    async fn room_capacity_recovers_after_actual_redis_expiry() -> laravel::Result<()> {
        let first = key("TEST")?;
        let short = Room::new(
            "TEST".into(),
            str::uuid7().to_string(),
            &str::random(48),
            now_ms() / 1_000 + 1,
        );
        assert!(create(&first, &short).await?);
        let second = key("NEXT")?;
        assert!(create(&second, &room("NEXT")).await.is_err());
        tokio::time::sleep(Duration::from_millis(1_250)).await;
        assert!(read(&first).await?.is_none());
        assert!(create(&second, &room("NEXT")).await?);
        let count: i64 = redis::default_connection()?
            .command("ZCARD")
            .arg(capacity_key())
            .await?;
        assert_eq!(count, 1);
        let stored = version(&second).await?.unwrap();
        assert!(delete(&second, &stored).await?);
        let count: i64 = redis::default_connection()?
            .command("ZCARD")
            .arg(capacity_key())
            .await?;
        assert_eq!(count, 0);
        Ok(())
    }

    #[laravel::test(app = crate::testing::create_without_database)]
    async fn maintenance_pause_blocks_creation_without_blocking_existing_rooms() -> laravel::Result<()> {
        let first = key("TEST")?;
        let second = key("NEXT")?;
        assert!(create(&first, &room("TEST")).await?);
        let _: String = redis::default_connection()?
            .command("SET")
            .arg(creation_pause_key())
            .arg("1")
            .await?;
        assert!(create(&second, &room("NEXT")).await.is_err());
        assert!(read(&second).await?.is_none());
        let count: i64 = redis::default_connection()?
            .command("ZCARD")
            .arg(capacity_key())
            .await?;
        assert_eq!(count, 1);
        let mut existing = version(&first).await?.unwrap();
        existing.room.set_locked(true);
        assert!(replace(&first, &existing, None).await?);
        let existing = version(&first).await?.unwrap();
        assert!(delete(&first, &existing).await?);
        assert!(create(&second, &room("NEXT")).await.is_err());
        let removed: i64 = redis::default_connection()?
            .command("DEL")
            .arg(creation_pause_key())
            .await?;
        assert_eq!(removed, 1);
        assert!(create(&second, &room("NEXT")).await?);
        Ok(())
    }

    #[laravel::test(app = crate::testing::create_without_database)]
    async fn stale_writes_and_deletions_cannot_overwrite_newer_or_reused_rooms() -> laravel::Result<()> {
        let key = key("TEST")?;
        let initial = room("TEST");
        assert!(create(&key, &initial).await?);
        assert!(!create(&key, &room("TEST")).await?);
        let original = version(&key).await?.unwrap();
        let mut stale = version(&key).await?.unwrap();
        let mut current = version(&key).await?.unwrap();
        let ttl_before: i64 = redis::default_connection()?.command("PTTL").arg(&key).await?;
        current.room.set_locked(true);
        assert!(replace(&key, &current, None).await?);
        let ttl_after: i64 = redis::default_connection()?.command("PTTL").arg(&key).await?;
        assert!(ttl_after > 0 && ttl_after <= ttl_before);
        stale.room.set_locked(false);
        assert!(!replace(&key, &stale, None).await?);
        assert!(!delete(&key, &stale).await?);
        let locked = version(&key).await?.unwrap();
        assert!(delete(&key, &locked).await?);
        assert!(read(&key).await?.is_none());
        assert!(!replace(&key, &locked, None).await?);

        let replacement = room("TEST");
        assert!(create(&key, &replacement).await?);
        // Both rooms start at storage revision 0; the generation guard rejects the stale writer.
        assert_eq!(original.rev, 0);
        assert!(!replace(&key, &original, None).await?);
        assert!(!delete(&key, &original).await?);
        assert!(!replace(&key, &locked, None).await?);
        assert!(!delete(&key, &locked).await?);
        let count: i64 = redis::default_connection()?
            .command("ZCARD")
            .arg(capacity_key())
            .await?;
        assert_eq!(count, 1);
        let current = version(&key).await?.unwrap();
        assert_eq!(current.room.channel(Role::Host), replacement.channel(Role::Host));
        assert!(delete(&key, &current).await?);
        Ok(())
    }

    #[test]
    fn room_locks_are_keyed_by_full_room_key_and_pruned_when_unreferenced() {
        let first = format!("lock-a-{}:party:room:TEST", str::random(12));
        let second = format!("lock-b-{}:party:room:TEST", str::random(12));
        let lock = room_lock(&first);
        assert!(Arc::ptr_eq(&lock, &room_lock(&first)));
        assert!(!Arc::ptr_eq(&lock, &room_lock(&second)));
        prune_room_lock(&first);
        assert!(room_locks().lock().unwrap().contains_key(&first));
        drop(lock);
        drop(room_lock(&second));
        prune_room_lock(&second);
        prune_room_lock(&first);
        let locks = room_locks().lock().unwrap();
        assert!(!locks.contains_key(&first));
        assert!(!locks.contains_key(&second));
    }

    #[tokio::test]
    async fn cancelled_waiter_does_not_leak_room_lock() {
        let key = format!("cancel-{}:party:room:TEST", str::random(12));
        let held = RoomLease::acquire(&key).await;
        let waiting_key = key.clone();
        let waiter = tokio::spawn(async move { RoomLease::acquire(&waiting_key).await });
        tokio::task::yield_now().await;
        waiter.abort();
        assert!(waiter.await.is_err());
        drop(held);
        assert!(!room_locks().lock().unwrap().contains_key(&key));
    }

    #[laravel::test(app = crate::testing::create_without_database)]
    async fn watermark_rejects_candidates_at_or_below_the_published_floor() -> laravel::Result<()> {
        use crate::features::rooms::state::AdmissionKind;
        let now = now_ms();
        let mut room = room("TEST");
        for index in 0..2 {
            room.join(
                format!("player-{index}"),
                format!("PAIR{index:02}"),
                &str::random(48),
                AdmissionKind::Player,
                now - 3_200,
            )
            .map_err(|_| laravel::abort(409))?;
            room.approve(&format!("player-{index}"), now - 3_200)
                .map_err(|_| laravel::abort(409))?;
        }
        room.start_round("pulse-dash", "round-test".into(), now - 3_200, 1)
            .map_err(|_| laravel::abort(409))?;
        let key = key("TEST")?;
        assert!(create(&key, &room).await?);
        let lease = lease_key("TEST", "round-test")?;
        let token = str::random(48);
        assert!(acquire_lease(&lease, &token, 4_000).await?);

        // Actor publishes a high frame revision: the floor becomes 500 atomically.
        let stored = version(&key).await?.unwrap();
        let frame = serde_json::json!({ "t": "frame", "epoch": token }).to_string();
        assert!(matches!(
            publish_fenced(
                "TEST",
                "round-test",
                &token,
                &stored.generation,
                stored.rev,
                &frame,
                Some(500)
            )
            .await?,
            Publish::Sent
        ));
        assert_eq!(published_revision("TEST", "round-test").await?, 500);

        // A lifecycle candidate read before the floor existed (revision 3) must be rejected
        // by REPLACE_WM, while a candidate raised above the floor commits.
        let mut stale = version(&key).await?.unwrap();
        stale.room.set_locked(true);
        let low = published_key("TEST", "round-test")?;
        assert!(!replace(&key, &stale, Some(&low)).await?);
        stale.room.raise_revision(501);
        assert!(replace(&key, &stale, Some(&low)).await?);
        assert!(read(&key).await?.unwrap().revision() > 500);

        let refreshed = version(&key).await?.unwrap();
        assert!(refreshed.room.revision() < 600);
        assert!(matches!(
            publish_fenced(
                "TEST",
                "round-test",
                &token,
                &refreshed.generation,
                refreshed.rev,
                &frame,
                Some(600),
            )
            .await?,
            Publish::Sent
        ));
        assert_eq!(published_revision("TEST", "round-test").await?, 600);

        // The new published floor exceeds the persisted revision. The lifecycle mutation
        // itself must advance the returned and persisted snapshot, without a caller-side raise.
        let snapshot = change_from(&key, None, |room, _at| {
            room.set_locked(false);
            Ok(Change::Save(room.snapshot(Role::Host, _at)))
        })
        .await?;
        assert!(
            snapshot.revision > 600,
            "lifecycle snapshot must outrank published frames"
        );
        assert_eq!(read(&key).await?.unwrap().revision(), snapshot.revision);

        // The actor's next publication under its stale expected revision must Refresh, never
        // emit a frame at or below the watermark the lifecycle snapshot established.
        assert!(matches!(
            publish_fenced(
                "TEST",
                "round-test",
                &token,
                &refreshed.generation,
                refreshed.rev,
                &frame,
                Some(600),
            )
            .await?,
            Publish::Refresh
        ));
        Ok(())
    }

    #[laravel::test(app = crate::testing::create_without_database)]
    async fn fenced_publish_rejects_a_replaced_generation_under_the_same_lease() -> laravel::Result<()> {
        use laravel::stream::StreamExt;

        let key = key("TEST")?;
        let first_room = room("TEST");
        let first_generation = first_room.instance().to_owned();
        assert!(create(&key, &first_room).await?);
        let lease = lease_key("TEST", "round-gen")?;
        let token = str::random(48);
        assert!(acquire_lease(&lease, &token, 4_000).await?);
        let mut messages = redis::default_connection()?
            .subscribe(output_channel("TEST", "round-gen")?)
            .await?;

        let first_stored = version(&key).await?.unwrap();
        assert_eq!(first_stored.rev, 0);
        assert!(delete(&key, &first_stored).await?);
        let second_room = room("TEST");
        let second_generation = second_room.instance().to_owned();
        assert_ne!(first_generation, second_generation);
        assert!(create(&key, &second_room).await?);
        let second_stored = version(&key).await?.unwrap();
        assert_eq!(second_stored.rev, 0);
        assert_eq!(second_stored.generation, second_generation);
        assert!(lease_exists(&lease).await?, "the old lease is still valid");

        let stale_payload = serde_json::json!({ "t": "frame", "epoch": token, "gen": first_generation }).to_string();
        assert!(matches!(
            publish_fenced(
                "TEST",
                "round-gen",
                &token,
                &first_generation,
                0,
                &stale_payload,
                Some(700)
            )
            .await?,
            Publish::Lost
        ));
        assert_eq!(published_revision("TEST", "round-gen").await?, 0);

        let payload = serde_json::json!({ "t": "frame", "epoch": token, "gen": second_generation }).to_string();
        assert!(matches!(
            publish_fenced(
                "TEST",
                "round-gen",
                &str::random(48),
                &second_generation,
                0,
                &payload,
                None
            )
            .await?,
            Publish::Lost
        ));
        assert!(matches!(
            publish_fenced("TEST", "round-gen", &token, &second_generation, 99, &payload, None).await?,
            Publish::Refresh
        ));
        assert_eq!(published_revision("TEST", "round-gen").await?, 0);
        assert!(matches!(
            publish_fenced("TEST", "round-gen", &token, &second_generation, 0, &payload, Some(700)).await?,
            Publish::Sent
        ));
        assert_eq!(published_revision("TEST", "round-gen").await?, 700);
        let received = tokio::time::timeout(Duration::from_secs(2), messages.next())
            .await
            .expect("fenced frame")
            .expect("redis message");
        let received: serde_json::Value = received.json()?;
        assert_eq!(received, serde_json::from_str::<serde_json::Value>(&payload)?);

        let current = version(&key).await?.unwrap();
        assert!(delete(&key, &current).await?);
        for member in [lease, published_key("TEST", "round-gen")?] {
            let _: i64 = redis::default_connection()?.command("DEL").arg(&member).await?;
        }
        drop(messages);
        Ok(())
    }

    #[laravel::test(app = crate::testing::create_without_database)]
    async fn recovery_claim_rotates_due_entries_and_reindexing_does_not_reset_backoff() -> laravel::Result<()> {
        let at = now_ms() - 100;
        let entries: Vec<_> = (0..70).map(|i| (format!("TEST:round-{i}"), at)).collect();
        index_rounds(&entries).await?;
        let first = due_rounds(64, 4_000).await?;
        assert_eq!(first.len(), 64);
        index_rounds(&entries).await?;
        let second = due_rounds(64, 4_000).await?;
        assert_eq!(second.len(), 6);
        assert!(second.iter().all(|member| !first.contains(member)));
        assert!(due_rounds(64, 4_000).await?.is_empty());
        Ok(())
    }

    #[laravel::test(app = crate::testing::create_without_database)]
    async fn burst_concurrent_changes_commit_once_each_without_cas_exhaustion() -> laravel::Result<()> {
        let key = key("TEST")?;
        assert!(create(&key, &room("TEST")).await?);
        let mut handles = Vec::new();
        for index in 0..32u32 {
            let key = key.clone();
            handles.push(laravel::task::spawn(async move {
                let base = begin(&key).await?;
                change_from(&key, Some(base), |room, _at| {
                    room.set_locked(index.is_multiple_of(2));
                    Ok(Change::Save(()))
                })
                .await
            }));
        }
        for handle in handles {
            handle.await.unwrap()?;
        }
        let stored = version(&key).await?.unwrap();
        assert_eq!(stored.rev, 32);
        assert!(delete(&key, &stored).await?);
        Ok(())
    }
}
