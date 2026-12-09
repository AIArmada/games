use std::time::{Duration, Instant};

use laravel::http::Json;
use laravel::http::sse::EventStream;
use laravel::redis;
use laravel::stream::stream;

use super::{credential::Credential, limits::Action, now_ms, state::Snapshot, storage};

const FRAME_PERIOD: Duration = Duration::from_millis(50);
const MAX_LIFETIME: Duration = Duration::from_secs(16);
const MAX_STREAMS: u32 = 64;
const RESERVATION_MS: i64 = 20_000;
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

async fn reserve(channel: &str, round: &str) -> laravel::Result<()> {
    let key = format!("{}:party:frame-reservations", storage::namespace());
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

fn current_round(snapshot: &Snapshot, id: &str) -> bool {
    snapshot.role != "pending"
        && snapshot.round.as_ref().is_some_and(|round| {
            round.id == id
                && crate::features::catalog::find(round.game)
                    .is_some_and(|game| game.party_timing() == Some(crate::features::catalog::Timing::Realtime))
        })
}

async fn authorized_snapshot(key: &str, credential: &Credential) -> laravel::Result<Option<Snapshot>> {
    let Some(room) = storage::read(key).await? else {
        return Ok(None);
    };
    let now = now_ms();
    let Some(role) = credential.role(&room, now) else {
        return Ok(None);
    };
    Ok(Some(room.snapshot(role, now)))
}

pub(super) async fn open(code: &str, id: String, credential: Credential) -> laravel::Result<EventStream> {
    let key = storage::key(code)?;
    let initial = authorized_snapshot(&key, &credential)
        .await?
        .ok_or_else(|| laravel::abort(404))?;
    if !current_round(&initial, &id)
        || initial
            .round
            .as_ref()
            .is_none_or(|round| initial.server_now_ms >= round.ends_at)
    {
        return Err(laravel::abort(404));
    }
    Action::Read.enforce(&initial.channel).await?;
    let now = Instant::now();
    reserve(&initial.channel, &id).await?;
    let deadline = now + MAX_LIFETIME;
    Ok(EventStream::new(stream! {
        let mut next = now;
        while next < deadline {
            tokio::time::sleep_until(next.into()).await;
            if Instant::now() >= deadline {
                break;
            }
            let started = Instant::now();
            let snapshot = match tokio::time::timeout(
                Duration::from_millis(250),
                authorized_snapshot(&key, &credential),
            )
            .await
            {
                Ok(Ok(Some(snapshot))) => snapshot,
                Ok(Err(error)) => {
                    laravel::report(error);
                    break;
                }
                _ => break,
            };
            if Instant::now() >= deadline || !current_round(&snapshot, &id) {
                break;
            }
            let finished = snapshot
                .round
                .as_ref()
                .is_some_and(|round| snapshot.server_now_ms >= round.ends_at);
            next = (started + FRAME_PERIOD).max(Instant::now());
            yield Json(snapshot);
            if finished {
                break;
            }
        }
    })
    .without_end_event())
}
