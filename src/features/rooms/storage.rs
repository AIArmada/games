use laravel::config::Section;
use laravel::redis;
use std::time::Duration;

use super::{now_ms, state::Room};

#[derive(Clone, Section)]
struct RoomStorage {
    #[env("ROOM_REDIS_NAMESPACE", default = "playroom")]
    namespace: String,
}

const MAX_RETRIES: u64 = 16;
const REPLACE: &str = r#"
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
if redis.call('SET', KEYS[1], ARGV[2], 'XX', 'KEEPTTL') then return 1 end
return 0
"#;
const DELETE: &str = r#"
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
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

pub(super) fn namespace() -> String {
    laravel::config().section::<RoomStorage>().namespace.clone()
}

pub fn key(code: &str) -> laravel::Result<String> {
    if code.len() != 4 || !code.bytes().all(|byte| byte.is_ascii_uppercase()) {
        return Err(laravel::abort(404));
    }

    Ok(format!("{}:party:room:{code}", namespace()))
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

pub async fn create(key: &str, room: &Room) -> laravel::Result<bool> {
    let remaining = room.expires_at * 1_000 - now_ms();
    if remaining <= 0 {
        return Err(laravel::abort(404));
    }
    let result: Option<String> = redis::default_connection()?
        .command("SET")
        .arg(key)
        .arg(serde_json::to_string(room)?)
        .arg("NX")
        .arg("PX")
        .arg(remaining)
        .await?;
    Ok(result.is_some())
}

async fn replace(key: &str, stored: &Version) -> laravel::Result<bool> {
    let changed: i64 = redis::default_connection()?
        .eval(REPLACE)
        .key(key)
        .arg(&stored.raw)
        .arg(serde_json::to_string(&stored.room)?)
        .await?;
    Ok(changed == 1)
}

async fn delete(key: &str, stored: &Version) -> laravel::Result<bool> {
    let changed: i64 = redis::default_connection()?
        .eval(DELETE)
        .key(key)
        .arg(&stored.raw)
        .await?;
    Ok(changed == 1)
}

pub async fn change<T>(key: &str, apply: impl Fn(&mut Room, i64) -> laravel::Result<Change<T>>) -> laravel::Result<T> {
    for attempt in 0..MAX_RETRIES {
        let mut stored = version(key).await?.ok_or_else(|| laravel::abort(404))?;
        let result = apply(&mut stored.room, now_ms())?;
        if stored.room.expires_at * 1_000 <= now_ms() {
            return Err(laravel::abort(404));
        }
        let (committed, result) = match result {
            Change::Save(result) => (replace(key, &stored).await?, result),
            Change::Delete(result) => (delete(key, &stored).await?, result),
        };
        if committed {
            return Ok(result);
        }
        tokio::time::sleep(Duration::from_millis(1 + attempt.min(8))).await;
    }

    Err(laravel::abort(503))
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

    #[laravel::test(app = crate::testing::create)]
    async fn stale_writes_and_deletions_cannot_overwrite_newer_or_reused_rooms() -> laravel::Result<()> {
        let key = key("TEST")?;
        let initial = room("TEST");
        assert!(create(&key, &initial).await?);
        assert!(!create(&key, &room("TEST")).await?);
        let mut stale = version(&key).await?.unwrap();
        let mut current = version(&key).await?.unwrap();
        let ttl_before: i64 = redis::default_connection()?.command("PTTL").arg(&key).await?;
        current.room.set_locked(true);
        assert!(replace(&key, &current).await?);
        let ttl_after: i64 = redis::default_connection()?.command("PTTL").arg(&key).await?;
        assert!(ttl_after > 0 && ttl_after <= ttl_before);
        stale.room.set_locked(false);
        assert!(!replace(&key, &stale).await?);
        assert!(!delete(&key, &stale).await?);
        let locked = version(&key).await?.unwrap();
        assert!(delete(&key, &locked).await?);
        assert!(read(&key).await?.is_none());
        assert!(!replace(&key, &locked).await?);

        let replacement = room("TEST");
        assert!(create(&key, &replacement).await?);
        assert!(!replace(&key, &locked).await?);
        assert!(!delete(&key, &locked).await?);
        let current = version(&key).await?.unwrap();
        assert_eq!(current.room.channel(Role::Host), replacement.channel(Role::Host));
        assert!(delete(&key, &current).await?);
        Ok(())
    }
}
