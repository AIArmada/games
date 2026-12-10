use std::time::{Duration, Instant};

use laravel::http::Json;
use laravel::http::sse::EventStream;
use laravel::stream::stream;

use super::{credential::Credential, limits::Action, now_ms, state::Snapshot};

const FRAME_PERIOD: Duration = Duration::from_millis(50);
const MAX_LIFETIME: Duration = Duration::from_secs(16);
fn current_round(snapshot: &Snapshot, id: &str) -> bool {
    snapshot.role != "pending"
        && snapshot.round.as_ref().is_some_and(|round| {
            round.id == id
                && crate::features::catalog::api::find(round.game)
                    .is_some_and(|game| game.party_timing() == Some(crate::shared::catalog::Timing::Realtime))
        })
}

async fn authorized_snapshot(key: &str, credential: &Credential) -> laravel::Result<Option<Snapshot>> {
    let Some(room) = super::persistence::read(key).await? else {
        return Ok(None);
    };
    let now = now_ms();
    let Some(role) = credential.role(&room, now) else {
        return Ok(None);
    };
    Ok(Some(room.snapshot(role, now)))
}

pub(super) async fn open(code: &str, id: String, credential: Credential) -> laravel::Result<EventStream> {
    let key = super::persistence::key(code)?;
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
    super::persistence::reserve(&initial.channel, &id).await?;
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

#[cfg(test)]
mod tests {
    use laravel::redis;

    use super::*;
    use super::super::persistence::{MAX_STREAMS, RESERVATION_MS, frame_reservations_key, reserve};

    #[laravel::test(app = crate::testing::create)]
    async fn reservations_bound_shared_capacity_and_recover_expired_slots() -> laravel::Result<()> {
        let key = frame_reservations_key()?;
        reserve("admission-0", "round-0").await?;
        assert!(reserve("admission-0", "round-0").await.is_err());
        reserve("admission-0", "round-1").await?;
        for number in 2..MAX_STREAMS {
            reserve(&format!("admission-{number}"), "round-0").await?;
        }
        let count: u32 = redis::default_connection()?.command("ZCARD").arg(&key).await?;
        assert_eq!(count, MAX_STREAMS);
        assert!(reserve("overflow", "round-0").await.is_err());

        let changed: i64 = redis::default_connection()?
            .command("ZADD")
            .arg(&key)
            .arg("XX")
            .arg("CH")
            .arg(0)
            .arg("admission-0:round-0")
            .await?;
        assert_eq!(changed, 1);
        reserve("overflow", "round-0").await?;
        assert!(reserve("admission-0", "round-1").await.is_err());
        let count: u32 = redis::default_connection()?.command("ZCARD").arg(&key).await?;
        assert_eq!(count, MAX_STREAMS);
        let remaining: i64 = redis::default_connection()?.command("PTTL").arg(&key).await?;
        assert!(remaining > 0 && remaining <= RESERVATION_MS);
        let removed: i64 = redis::default_connection()?.command("DEL").arg(&key).await?;
        assert_eq!(removed, 1);
        Ok(())
    }
}
