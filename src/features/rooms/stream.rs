use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use laravel::config::Section;
use laravel::http::Json;
use laravel::http::sse::EventStream;
use laravel::redis;
use laravel::stream::stream;
use tokio::sync::watch;

use super::{
    credential::Credential,
    limits::Action,
    now_ms,
    rounds::realtime_party,
    state::{Room, Snapshot},
    storage,
};

const FRAME_PERIOD: Duration = Duration::from_millis(50);
const MAX_LIFETIME: Duration = Duration::from_secs(16);
const RESERVATION_MS: i64 = 20_000;
const BROADCAST_PERIOD: Duration = Duration::from_millis(250);
const HUB_IDLE_GRACE: Duration = Duration::from_secs(1);
const KEEPALIVE: Duration = Duration::from_millis(250);
const REDIS_TIMEOUT: Duration = Duration::from_millis(250);
const NOTIFY_TIMEOUT: Duration = Duration::from_millis(500);

#[derive(Clone, Section)]
struct StreamLimits {
    #[env("ROOM_MAX_STREAMS", default = 512)]
    max_streams: u32,
}

fn max_streams() -> laravel::Result<u32> {
    let maximum = laravel::config().section::<StreamLimits>().max_streams;
    if maximum == 0 || maximum > 10_000 {
        return Err(laravel::abort(503));
    }
    Ok(maximum)
}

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
    let maximum = max_streams()?;
    let key = format!("{}:party:frame-reservations", storage::namespace());
    let accepted: i64 = redis::default_connection()?
        .eval(RESERVE)
        .key(key)
        .arg(format!("{channel}:{round}"))
        .arg(maximum)
        .arg(RESERVATION_MS)
        .await?;
    if accepted != 1 {
        return Err(laravel::abort(429));
    }
    Ok(())
}

struct RoomHub {
    tx: watch::Sender<Option<Arc<Room>>>,
    last_activity: Mutex<Instant>,
}

impl RoomHub {
    fn touch(&self) {
        *self.last_activity.lock().unwrap_or_else(|error| error.into_inner()) = Instant::now();
    }

    fn idle_for(&self) -> Duration {
        self.last_activity
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .elapsed()
    }
}

#[derive(Clone, Eq, Hash, PartialEq)]
struct HubKey {
    storage: String,
    generation: String,
}

impl HubKey {
    fn new(key: &str, generation: &str) -> Self {
        Self {
            storage: key.to_owned(),
            generation: generation.to_owned(),
        }
    }
}

fn hubs() -> &'static Mutex<HashMap<HubKey, Arc<RoomHub>>> {
    static HUBS: OnceLock<Mutex<HashMap<HubKey, Arc<RoomHub>>>> = OnceLock::new();
    HUBS.get_or_init(|| Mutex::new(HashMap::new()))
}

#[cfg(test)]
fn hub_registered(key: &str) -> bool {
    hubs()
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .keys()
        .any(|entry| entry.storage == key)
}

fn publish(hub: &RoomHub, room: Arc<Room>) -> bool {
    hub.tx.send_if_modified(|current| match current {
        Some(existing) if existing.revision() >= room.revision() => false,
        _ => {
            *current = Some(room);
            true
        }
    })
}

fn hub_for(key: &str, generation: &str, seed: Option<Room>) -> (Arc<RoomHub>, watch::Receiver<Option<Arc<Room>>>) {
    let key = HubKey::new(key, generation);
    let (hub, receiver, created) = {
        let mut hubs = hubs().lock().unwrap_or_else(|error| error.into_inner());
        let (hub, created) = match hubs.get(&key) {
            Some(hub) => (hub.clone(), false),
            None => {
                let (tx, _) = watch::channel(None);
                let hub = Arc::new(RoomHub {
                    tx,
                    last_activity: Mutex::new(Instant::now()),
                });
                hubs.insert(key.clone(), hub.clone());
                (hub, true)
            }
        };
        if let Some(room) = seed {
            publish(&hub, Arc::new(room));
        }
        hub.touch();
        let receiver = hub.tx.subscribe();
        (hub, receiver, created)
    };
    if created {
        laravel::task::spawn(run_hub(key, hub.clone()));
    }
    (hub, receiver)
}

pub(super) fn ensure_hub(key: &str, generation: &str) {
    hub_for(key, generation, None);
}

fn remove_hub(key: &HubKey, hub: &Arc<RoomHub>, idle_only: bool) -> bool {
    let mut hubs = hubs().lock().unwrap_or_else(|error| error.into_inner());
    if !hubs.get(key).is_some_and(|current| Arc::ptr_eq(current, hub)) {
        return true;
    }
    if idle_only && (hub.tx.receiver_count() != 0 || hub.idle_for() < HUB_IDLE_GRACE) {
        return false;
    }
    hub.tx.send_replace(None);
    hubs.remove(key);
    true
}

async fn broadcast_updates<F: std::future::Future<Output = bool>>(
    mut receiver: watch::Receiver<Option<Arc<Room>>>,
    notify: impl Fn(Arc<Room>) -> F,
) {
    let mut next = Instant::now();
    while receiver.changed().await.is_ok() {
        loop {
            tokio::time::sleep_until(next.into()).await;
            let room = receiver.borrow_and_update().clone();
            let Some(room) = room else { break };
            next = Instant::now() + BROADCAST_PERIOD;
            let delivered = tokio::time::timeout(NOTIFY_TIMEOUT, notify(room))
                .await
                .unwrap_or(false);
            if delivered || receiver.has_changed().is_err() {
                break;
            }
        }
    }
}

async fn poll_hub(key: HubKey, hub: Arc<RoomHub>, updates: watch::Sender<Option<Arc<Room>>>) {
    let mut last_queued_revision = None;
    loop {
        tokio::time::sleep(FRAME_PERIOD).await;
        let room = match tokio::time::timeout(REDIS_TIMEOUT, storage::read(&key.storage)).await {
            Ok(Ok(Some(room))) if room.instance() == key.generation => room,
            Ok(Err(error)) => {
                laravel::report(error);
                break;
            }
            _ => break,
        };
        let revision = room.revision();
        let room = Arc::new(room);
        if publish(&hub, room.clone()) {
            hub.touch();
        }
        if last_queued_revision.is_none_or(|previous| revision > previous) {
            updates.send_replace(Some(room));
            last_queued_revision = Some(revision);
        }
        if remove_hub(&key, &hub, true) {
            return;
        }
    }
    remove_hub(&key, &hub, false);
}

async fn run_hub(key: HubKey, hub: Arc<RoomHub>) {
    let (updates, receiver) = watch::channel(None);
    tokio::join!(
        poll_hub(key, hub, updates),
        broadcast_updates(receiver, |room| async move {
            super::realtime::notify(room.active_channels()).await
        })
    );
}

fn current_round(snapshot: &Snapshot, id: &str) -> bool {
    snapshot.role != "pending"
        && snapshot
            .round
            .as_ref()
            .is_some_and(|round| round.id == id && realtime_party(round.game))
}

fn frame_due(last_sent: Option<u64>, revision: u64, finished: bool) -> bool {
    finished || last_sent != Some(revision)
}

pub(super) async fn open(code: &str, id: String, credential: Credential) -> laravel::Result<EventStream> {
    let key = storage::key(code)?;
    let room = storage::read(&key).await?.ok_or_else(|| laravel::abort(404))?;
    let at = now_ms();
    let role = credential.role(&room, at).ok_or_else(|| laravel::abort(404))?;
    let initial = room.snapshot(role, at);
    if !current_round(&initial, &id)
        || initial
            .round
            .as_ref()
            .is_none_or(|round| initial.server_now_ms >= round.ends_at)
    {
        return Err(laravel::abort(404));
    }
    Action::Read.enforce(&initial.channel).await?;
    reserve(&initial.channel, &id).await?;
    let initial_ends_at = initial.round.as_ref().expect("current round checked").ends_at;
    let generation = room.instance().to_owned();
    let (_, mut receiver) = hub_for(&key, &generation, Some(room));
    let now = Instant::now();
    let deadline = now + MAX_LIFETIME;
    Ok(EventStream::new(stream! {
        let mut last_sent_revision: Option<u64> = None;
        let mut next = now;
        while next < deadline {
            tokio::time::sleep_until(next.into()).await;
            if Instant::now() >= deadline {
                break;
            }
            let tick_started = Instant::now();
            if last_sent_revision.is_some() {
                match tokio::time::timeout(FRAME_PERIOD, receiver.changed()).await {
                    Ok(Ok(())) => {}
                    Ok(Err(_)) => break,
                    Err(_) => {}
                }
            }
            if Instant::now() >= deadline {
                break;
            }
            let Some(room) = receiver.borrow_and_update().as_ref().map(Arc::clone) else {
                break;
            };
            let at = now_ms();
            let Some(role) = credential.role(&room, at) else {
                break;
            };
            let revision = room.revision();
            if !frame_due(last_sent_revision, revision, at >= initial_ends_at) {
                next = (tick_started + FRAME_PERIOD).max(Instant::now());
                continue;
            }
            let snapshot = room.snapshot(role, at);
            if !current_round(&snapshot, &id) {
                break;
            }
            let finished = snapshot
                .round
                .as_ref()
                .is_some_and(|round| snapshot.server_now_ms >= round.ends_at);
            next = (tick_started + FRAME_PERIOD).max(Instant::now());
            yield Json(snapshot);
            last_sent_revision = Some(revision);
            if finished {
                break;
            }
        }
    })
    .without_end_event()
    .keep_alive(laravel::time::ExactDuration::from(KEEPALIVE)))
}

#[cfg(test)]
mod tests {
    use laravel::str;

    use super::*;
    use crate::features::rooms::storage::Change;

    fn tiny_streams() -> laravel::Application {
        crate::testing::configure_without_database()
            .with_env("ROOM_MAX_STREAMS", "4")
            .create()
    }

    fn test_room(code: &str) -> Room {
        Room::new(
            code.to_owned(),
            str::uuid7().to_string(),
            &str::random(48),
            now_ms() / 1_000 + 60,
        )
    }

    async fn wait_unregistered(key: &str) {
        for _ in 0..100 {
            if !hub_registered(key) {
                return;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        panic!("hub for {key} was not cleaned up");
    }

    #[test]
    fn frames_are_revision_gated_except_initial_and_terminal() {
        assert!(frame_due(None, 0, false));
        assert!(!frame_due(Some(3), 3, false));
        assert!(frame_due(Some(3), 4, false));
        assert!(frame_due(Some(3), 3, true));
    }

    #[laravel::test(app = crate::testing::create_without_database)]
    async fn hub_shares_one_publisher_per_room_and_cleans_up_after_last_subscriber_drops() -> laravel::Result<()> {
        assert_eq!(max_streams()?, 512);
        let key = format!("hub-a-{}:party:room:TEST", str::random(12));
        assert!(storage::create(&key, &test_room("TEST")).await?);
        let seed = storage::read(&key).await?.unwrap();
        let seed_revision = seed.revision();
        let generation = seed.instance().to_owned();
        let (hub, mut first) = hub_for(&key, &generation, Some(seed));
        let (again, mut second) = hub_for(&key, &generation, None);
        assert!(Arc::ptr_eq(&hub, &again));
        drop(again);

        storage::change_from(&key, None, |room, _at| {
            room.set_locked(true);
            Ok(Change::Save(()))
        })
        .await?;
        assert!(
            tokio::time::timeout(Duration::from_secs(2), first.changed())
                .await
                .is_ok_and(|result| result.is_ok())
        );
        assert!(
            tokio::time::timeout(Duration::from_secs(2), second.changed())
                .await
                .is_ok_and(|result| result.is_ok())
        );
        let first_room = first.borrow().clone();
        let second_room = second.borrow().clone();
        assert_eq!(first_room.as_ref().unwrap().revision(), seed_revision + 1);
        assert!(Arc::ptr_eq(first_room.as_ref().unwrap(), second_room.as_ref().unwrap()));

        drop(first);
        drop(second);
        drop(hub);
        wait_unregistered(&key).await;
        storage::change_from(&key, None, |_room, _at| Ok(Change::Delete(()))).await?;
        Ok(())
    }

    #[laravel::test(app = crate::testing::create_without_database)]
    async fn hubs_are_isolated_by_full_room_key() -> laravel::Result<()> {
        let first_key = format!("hub-iso-a-{}:party:room:TEST", str::random(12));
        let second_key = format!("hub-iso-b-{}:party:room:TEST", str::random(12));
        let first_room = test_room("TEST");
        let second_room = test_room("TEST");
        let first_instance = first_room.instance().to_owned();
        let second_instance = second_room.instance().to_owned();
        assert!(storage::create(&first_key, &first_room).await?);
        assert!(storage::create(&second_key, &second_room).await?);
        let (first_hub, mut first) = hub_for(
            &first_key,
            &first_instance,
            Some(storage::read(&first_key).await?.unwrap()),
        );
        let (second_hub, mut second) = hub_for(
            &second_key,
            &second_instance,
            Some(storage::read(&second_key).await?.unwrap()),
        );
        assert!(!Arc::ptr_eq(&first_hub, &second_hub));
        assert_eq!(first.borrow().as_ref().unwrap().instance(), first_instance);
        assert_eq!(second.borrow().as_ref().unwrap().instance(), second_instance);

        storage::change_from(&first_key, None, |room, _at| {
            room.set_locked(true);
            Ok(Change::Save(()))
        })
        .await?;
        assert!(
            tokio::time::timeout(Duration::from_secs(2), first.changed())
                .await
                .is_ok_and(|result| result.is_ok())
        );
        assert!(
            tokio::time::timeout(Duration::from_millis(200), second.changed())
                .await
                .is_err()
        );

        drop(first);
        drop(second);
        drop(first_hub);
        drop(second_hub);
        wait_unregistered(&first_key).await;
        wait_unregistered(&second_key).await;
        storage::change_from(&first_key, None, |_room, _at| Ok(Change::Delete(()))).await?;
        storage::change_from(&second_key, None, |_room, _at| Ok(Change::Delete(()))).await?;
        Ok(())
    }

    #[laravel::test(app = crate::testing::create_without_database)]
    async fn late_subscriber_prevents_idle_teardown_and_seeds_uninitialized_hub() -> laravel::Result<()> {
        let key = format!("hub-late-{}:party:room:TEST", str::random(12));
        let room = test_room("TEST");
        let generation = room.instance().to_owned();
        assert!(storage::create(&key, &room).await?);
        let (hub, first) = hub_for(&key, &generation, None);
        drop(first);
        *hub.last_activity.lock().unwrap() = Instant::now() - HUB_IDLE_GRACE;
        let (same, second) = hub_for(&key, &generation, Some(room));
        assert!(Arc::ptr_eq(&hub, &same));
        assert_eq!(second.borrow().as_ref().unwrap().instance(), generation);
        assert!(!remove_hub(&HubKey::new(&key, &generation), &hub, true));
        assert!(hub_registered(&key));
        drop(second);
        drop(same);
        drop(hub);
        wait_unregistered(&key).await;
        storage::change_from(&key, None, |_room, _at| Ok(Change::Delete(()))).await?;
        Ok(())
    }

    #[laravel::test(app = crate::testing::create_without_database)]
    async fn reused_room_code_has_independent_hub_generation() -> laravel::Result<()> {
        let key = format!("hub-reuse-{}:party:room:TEST", str::random(12));
        let room = test_room("TEST");
        let generation = room.instance().to_owned();
        assert!(storage::create(&key, &room).await?);
        let (old, mut receiver) = hub_for(&key, &generation, Some(room));
        storage::change_from(&key, None, |_room, _at| Ok(Change::Delete(()))).await?;
        let new_room = test_room("TEST");
        let new_generation = new_room.instance().to_owned();
        assert!(storage::create(&key, &new_room).await?);
        let (new, fresh) = hub_for(&key, &new_generation, Some(new_room));
        assert!(!Arc::ptr_eq(&old, &new));
        assert_eq!(fresh.borrow().as_ref().unwrap().instance(), new_generation);
        assert!(
            tokio::time::timeout(Duration::from_secs(2), receiver.changed())
                .await
                .is_ok()
        );
        assert!(receiver.borrow().is_none());
        drop(fresh);
        drop(new);
        drop(old);
        drop(receiver);
        wait_unregistered(&key).await;
        storage::change_from(&key, None, |_room, _at| Ok(Change::Delete(()))).await?;
        Ok(())
    }

    #[laravel::test(app = crate::testing::create_without_database)]
    async fn invalidations_deliver_the_last_revision_even_without_further_updates() -> laravel::Result<()> {
        let (updates, receiver) = watch::channel(None);
        let (sent, mut observed) = tokio::sync::mpsc::unbounded_channel();
        let worker = tokio::spawn(broadcast_updates(receiver, move |room| {
            let sent = sent.clone();
            async move {
                sent.send(room.revision()).unwrap();
                true
            }
        }));
        updates.send_replace(Some(Arc::new(test_room("TEST"))));
        assert_eq!(
            tokio::time::timeout(Duration::from_secs(2), observed.recv())
                .await
                .unwrap(),
            Some(0)
        );
        let mut intermediate = test_room("TEST");
        intermediate.set_locked(true);
        updates.send_replace(Some(Arc::new(intermediate)));
        let mut latest = test_room("TEST");
        latest.set_locked(true);
        latest.set_locked(false);
        updates.send_replace(Some(Arc::new(latest)));
        drop(updates);
        assert_eq!(
            tokio::time::timeout(Duration::from_secs(2), observed.recv())
                .await
                .unwrap(),
            Some(2)
        );
        worker.await.unwrap();
        assert_eq!(observed.recv().await, None);
        Ok(())
    }

    #[laravel::test(app = crate::testing::create_without_database)]
    async fn failed_invalidation_retries_without_waiting_for_a_new_revision() -> laravel::Result<()> {
        let (updates, receiver) = watch::channel(None);
        let attempts = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let (sent, mut observed) = tokio::sync::mpsc::unbounded_channel();
        let worker = tokio::spawn(broadcast_updates(receiver, move |room| {
            let sent = sent.clone();
            let attempts = attempts.clone();
            async move {
                let attempt = attempts.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                sent.send(room.revision()).unwrap();
                attempt > 0
            }
        }));
        updates.send_replace(Some(Arc::new(test_room("TEST"))));
        for _ in 0..2 {
            assert_eq!(
                tokio::time::timeout(Duration::from_secs(2), observed.recv())
                    .await
                    .unwrap(),
                Some(0)
            );
        }
        drop(updates);
        worker.await.unwrap();
        assert_eq!(observed.recv().await, None);
        Ok(())
    }

    #[laravel::test(app = crate::testing::create_without_database)]
    async fn malformed_redis_room_terminates_the_hub() -> laravel::Result<()> {
        let key = format!("hub-error-{}:party:room:TEST", str::random(12));
        let room = test_room("TEST");
        let generation = room.instance().to_owned();
        let _: String = redis::default_connection()?
            .command("SET")
            .arg(&key)
            .arg("invalid")
            .await?;
        let (hub, mut receiver) = hub_for(&key, &generation, Some(room));
        assert!(
            tokio::time::timeout(Duration::from_secs(2), receiver.changed())
                .await
                .is_ok_and(|result| result.is_ok())
        );
        assert!(receiver.borrow().is_none());
        assert!(!hub_registered(&key));
        drop(hub);
        let _: i64 = redis::default_connection()?.command("DEL").arg(&key).await?;
        Ok(())
    }

    #[laravel::test(app = tiny_streams)]
    async fn reservations_bound_shared_capacity_and_recover_expired_slots() -> laravel::Result<()> {
        let key = format!("{}:party:frame-reservations", storage::namespace());
        reserve("admission-0", "round-0").await?;
        assert!(reserve("admission-0", "round-0").await.is_err());
        reserve("admission-0", "round-1").await?;
        reserve("admission-1", "round-0").await?;
        reserve("admission-2", "round-0").await?;
        let count: u32 = redis::default_connection()?.command("ZCARD").arg(&key).await?;
        assert_eq!(count, 4);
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
        assert_eq!(count, 4);
        let remaining: i64 = redis::default_connection()?.command("PTTL").arg(&key).await?;
        assert!(remaining > 0 && remaining <= RESERVATION_MS);
        let removed: i64 = redis::default_connection()?.command("DEL").arg(&key).await?;
        assert_eq!(removed, 1);
        Ok(())
    }
}
