use std::time::{Duration, Instant};

use laravel::http::Json;
use laravel::http::sse::EventStream;
use laravel::redis;
use laravel::stream;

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
            round.id == id && crate::features::catalog::find(round.game).is_some_and(|game| game.party_realtime())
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

struct Frames {
    key: String,
    id: String,
    credential: Credential,
    deadline: Instant,
    next: Instant,
    finished: bool,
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
    let frames = Frames {
        key,
        id,
        credential,
        deadline: now + MAX_LIFETIME,
        next: now,
        finished: false,
    };
    Ok(EventStream::new(stream::unfold(frames, |mut state| async move {
        if state.finished || state.next >= state.deadline {
            return None;
        }
        tokio::time::sleep_until(state.next.into()).await;
        if Instant::now() >= state.deadline {
            return None;
        }
        let started = Instant::now();
        let snapshot = match tokio::time::timeout(
            Duration::from_millis(250),
            authorized_snapshot(&state.key, &state.credential),
        )
        .await
        {
            Ok(Ok(Some(snapshot))) => snapshot,
            Ok(Err(error)) => {
                laravel::report(error);
                return None;
            }
            _ => return None,
        };
        if Instant::now() >= state.deadline || !current_round(&snapshot, &state.id) {
            return None;
        }
        state.finished = snapshot
            .round
            .as_ref()
            .is_some_and(|round| snapshot.server_now_ms >= round.ends_at);
        state.next = (started + FRAME_PERIOD).max(Instant::now());
        Some((Json(snapshot), state))
    }))
    .without_end_event())
}
