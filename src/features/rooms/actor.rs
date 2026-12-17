use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use laravel::str;
use laravel::stream::StreamExt;
use laravel::{redis, task};
use serde::{Deserialize, Serialize};
use tokio::sync::{broadcast, mpsc, watch};

use super::state::Room;
use super::storage;
use super::{now_ms, realtime, rounds::realtime_party};

const TICK: Duration = Duration::from_millis(50);
const LEASE_TTL_MS: u64 = 4_000;
const LEASE_RENEW: Duration = Duration::from_secs(1);
const CHECKPOINT: Duration = Duration::from_secs(1);
const INPUT_QUEUE: usize = 512;
const BROADCAST_CAPACITY: usize = 256;
const INPUT_WINDOW_MS: i64 = 1_000;
const INPUT_PER_WINDOW: u32 = 40;
const RECONCILE_EVERY: u64 = 10;
const INDEX_BATCH: u32 = 64;
const LIVE_ROOM_SCAN: u32 = 512;
const CHECKPOINT_ATTEMPTS: u64 = 8;
const READY_TIMEOUT: Duration = Duration::from_secs(1);

static SWEEPS: AtomicU64 = AtomicU64::new(0);
static RECONCILE_OFFSET: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub(super) enum CloseReason {
    Revoked,
    LeaseLost,
    RoomClosed,
    RoundSuperseded,
}

impl CloseReason {
    pub(super) fn code(self) -> u16 {
        match self {
            Self::LeaseLost => 1012,
            // RoundSuperseded is deliberately distinct from revocation: the admission is still
            // valid, only this round's transport is stale. Clients stop the old socket and
            // resync over canonical HTTP without losing the admission.
            Self::RoundSuperseded => 4409,
            Self::Revoked | Self::RoomClosed => 4403,
        }
    }

    pub(super) fn message(self) -> &'static str {
        match self {
            Self::Revoked => "admission revoked",
            Self::LeaseLost => "realtime owner restarted",
            Self::RoomClosed => "room closed",
            Self::RoundSuperseded => "round superseded",
        }
    }
}

/// Messages exchanged between every application process over the room/round Pub/Sub channels.
#[derive(Serialize, Deserialize)]
#[serde(tag = "t", rename_all = "lowercase", deny_unknown_fields)]
enum RelayIn {
    Input {
        generation: String,
        admission: String,
        sequence: u32,
        value: u32,
    },
    Control {
        generation: String,
    },
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct AckItem {
    admission: String,
    sequence: u32,
    accepted: bool,
    retry_after_ms: Option<u32>,
}

#[derive(Serialize, Deserialize)]
#[serde(tag = "t", rename_all = "lowercase", deny_unknown_fields)]
enum RelayOut {
    Frame { epoch: String, room: Room },
    Acks { epoch: String, items: Vec<AckItem> },
    End { epoch: String, room: Room },
    Close { epoch: String, reason: CloseReason },
}

/// Low-frequency control signals a socket task handles outside the latest-snapshot watch.
#[derive(Clone)]
pub(super) enum Signal {
    Ack {
        admission: String,
        sequence: u32,
        accepted: bool,
        retry_after_ms: Option<u32>,
    },
    End,
    Close(CloseReason),
}

/// A socket's live view: the newest authoritative room and the ordered control signals.
pub(super) struct Subscription {
    pub latest: tokio::sync::watch::Receiver<Option<Arc<Room>>>,
    pub signals: broadcast::Sender<Signal>,
    /// Keeps this hub's watch and signal senders alive for the socket's lifetime so a terminal
    /// End signal is never dropped while a socket is between select iterations.
    _hub: Arc<Hub>,
}

impl Subscription {
    pub(super) fn is_same_hub(&self, other: &Self) -> bool {
        Arc::ptr_eq(&self._hub, &other._hub)
    }

    pub(super) fn is_closed(&self) -> bool {
        self._hub.closed.load(Ordering::SeqCst)
    }

    pub(super) fn recovery_requires_close(&self, replacement: Option<&Self>) -> bool {
        self.is_closed()
            || replacement.is_none_or(|replacement| replacement.is_closed() || !self.is_same_hub(replacement))
    }
}

enum Command {
    Input {
        admission: String,
        sequence: u32,
        value: u32,
    },
    Control,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum ReadyState {
    Pending,
    Ready,
    Failed,
}

struct Hub {
    latest: tokio::sync::watch::Sender<Option<Arc<Room>>>,
    signals: broadcast::Sender<Signal>,
    owner: AtomicBool,
    closed: AtomicBool,
    ready: watch::Sender<ReadyState>,
    relay_ready: watch::Sender<ReadyState>,
    expected_rev: AtomicU64,
    last_used: Mutex<Instant>,
}

impl Hub {
    fn new() -> Self {
        let (latest, _) = watch::channel(None);
        let (signals, _) = broadcast::channel(BROADCAST_CAPACITY);
        let (ready, _) = watch::channel(ReadyState::Pending);
        let (relay_ready, _) = watch::channel(ReadyState::Pending);
        Self {
            latest,
            signals,
            owner: AtomicBool::new(false),
            closed: AtomicBool::new(false),
            ready,
            relay_ready,
            expected_rev: AtomicU64::new(0),
            last_used: Mutex::new(Instant::now()),
        }
    }

    fn touch(&self) {
        *self.last_used.lock().unwrap_or_else(|error| error.into_inner()) = Instant::now();
    }

    fn idle(&self) -> bool {
        self.last_used
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .elapsed()
            > Duration::from_secs(5)
    }

    async fn wait_for_ready(channel: &watch::Sender<ReadyState>) -> bool {
        let mut ready = channel.subscribe();
        let result = tokio::time::timeout(READY_TIMEOUT, ready.wait_for(|state| *state != ReadyState::Pending)).await;
        matches!(result, Ok(Ok(state)) if *state == ReadyState::Ready)
    }

    async fn wait_ready(&self) -> bool {
        Self::wait_for_ready(&self.ready).await
    }

    async fn wait_relay_ready(&self) -> bool {
        Self::wait_for_ready(&self.relay_ready).await && !self.closed.load(Ordering::SeqCst)
    }

    fn mark_relay_ready(&self) {
        if !self.closed.load(Ordering::SeqCst) {
            self.relay_ready.send_replace(ReadyState::Ready);
        }
    }
}

type HubKey = (String, String, String);

fn hubs() -> &'static Mutex<HashMap<HubKey, Arc<Hub>>> {
    static HUBS: OnceLock<Mutex<HashMap<HubKey, Arc<Hub>>>> = OnceLock::new();
    HUBS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn hub_key(storage: &str, round: &str, generation: &str) -> HubKey {
    (storage.to_owned(), round.to_owned(), generation.to_owned())
}

fn hub_for(storage: &str, code: &str, round: &str, generation: &str) -> (Arc<Hub>, bool) {
    let key = hub_key(storage, round, generation);
    let mut hubs = hubs().lock().unwrap_or_else(|error| error.into_inner());
    if let Some(hub) = hubs.get(&key) {
        hub.touch();
        return (hub.clone(), false);
    }
    let hub = Arc::new(Hub::new());
    hubs.insert(key, hub.clone());
    let code = code.to_owned();
    let round = round.to_owned();
    let generation = generation.to_owned();
    let storage = storage.to_owned();
    task::spawn(run_relay(hub.clone(), storage, code, round, generation));
    (hub, true)
}

fn unregister(storage: &str, round: &str, generation: &str, hub: &Arc<Hub>) {
    hub.closed.store(true, Ordering::SeqCst);
    hub.relay_ready.send_replace(ReadyState::Failed);
    let mut hubs = hubs().lock().unwrap_or_else(|error| error.into_inner());
    let key = hub_key(storage, round, generation);
    if hubs.get(&key).is_some_and(|current| Arc::ptr_eq(current, hub)) {
        hubs.remove(&key);
    }
}

/// Index every not-yet-ended realtime round in the room so the process sweep can start and
/// finish it even when no socket is connected.
pub(super) async fn index_room(code: &str, room: &Room, now: i64) -> laravel::Result<()> {
    let mut entries: Vec<_> = room
        .realtime_schedule(now)
        .into_iter()
        .map(|(round, starts_at)| (format!("{code}:{round}"), starts_at))
        .collect();
    for round in room.pending_finalizations(now) {
        if !storage::finalized(code, &round).await? {
            entries.push((format!("{code}:{round}"), now));
        }
    }
    storage::index_rounds(&entries).await
}

/// Wake the owner, wherever it runs, after a lifecycle mutation. The same `:in` channel carries
/// inputs, so Redis orders the control before any input published after it.
pub(super) async fn changed(code: &str, generation: &str, round: Option<&str>) {
    let Some(round) = round else {
        return;
    };
    let Ok(channel) = storage::input_channel(code, round) else {
        return;
    };
    let message = RelayIn::Control {
        generation: generation.to_owned(),
    };
    if let Ok(connection) = redis::default_connection()
        && let Err(error) = connection.publish(&channel, message).await
    {
        laravel::report(error);
    }
}

/// Publish one authenticated input to the current owner, wherever it runs.
pub(super) async fn publish_input(
    code: &str,
    round: &str,
    generation: &str,
    admission: &str,
    sequence: u32,
    value: u32,
) -> laravel::Result<()> {
    let channel = storage::input_channel(code, round)?;
    let message = RelayIn::Input {
        generation: generation.to_owned(),
        admission: admission.to_owned(),
        sequence,
        value,
    };
    redis::default_connection()?.publish(&channel, message).await?;
    Ok(())
}

async fn unavailable(code: &str, round: &str) -> laravel::Result<Option<Subscription>> {
    if storage::finalized(code, round).await? {
        Ok(None)
    } else {
        Err(laravel::abort(503))
    }
}

/// Ensure an owner (or at least a subscriber) exists for the current realtime round. Returns the
/// hub receiver once the local owner has subscribed to its input channel.
pub(super) async fn ensure(code: &str, round: &str) -> laravel::Result<Option<Subscription>> {
    let key = storage::key(code)?;
    if !storage::valid_round(round) {
        return Err(laravel::abort(404));
    }
    let member = format!("{code}:{round}");
    let Some(room) = storage::read(&key).await? else {
        storage::remove_index(&member).await?;
        return Err(laravel::abort(404));
    };
    let at = now_ms();
    let Some(view) = room.round_view_by_id(round, at) else {
        storage::remove_index(&member).await?;
        return Ok(None);
    };
    if !realtime_party(view.game) || !room.session_allows(round) {
        storage::remove_index(&member).await?;
        return Ok(None);
    }
    if storage::finalized(code, round).await? {
        storage::remove_index(&member).await?;
        return Ok(None);
    }
    let generation = room.instance().to_owned();
    let (hub, _) = hub_for(&key, code, round, &generation);
    if !hub.wait_relay_ready().await {
        return unavailable(code, round).await;
    }
    if hub.owner.load(Ordering::SeqCst) {
        if !hub.wait_ready().await || hub.closed.load(Ordering::SeqCst) {
            return unavailable(code, round).await;
        }
        return Ok(Some(Subscription {
            latest: hub.latest.subscribe(),
            signals: hub.signals.clone(),
            _hub: hub.clone(),
        }));
    }

    let lease = storage::lease_key(code, round)?;
    let token = str::random(48);
    if !storage::acquire_lease(&lease, &token, LEASE_TTL_MS).await? {
        if hub.closed.load(Ordering::SeqCst) {
            return unavailable(code, round).await;
        }
        return Ok(Some(Subscription {
            latest: hub.latest.subscribe(),
            signals: hub.signals.clone(),
            _hub: hub.clone(),
        }));
    }
    let seed = async {
        let Some(mut seed) = storage::read(&key).await? else {
            return Ok(None);
        };
        if seed.instance() != generation || !seed.session_allows(round) || storage::finalized(code, round).await? {
            return Ok(None);
        }
        seed.raise_revision(storage::published_revision(code, round).await?.saturating_add(1));
        Ok(Some(seed))
    }
    .await;
    let seed = match seed {
        Ok(Some(seed)) => seed,
        Ok(None) => {
            storage::release_lease(&lease, &token).await?;
            storage::remove_index(&member).await?;
            return Ok(None);
        }
        Err(error) => {
            let _ = storage::release_lease(&lease, &token).await;
            return Err(error);
        }
    };
    if hub.closed.load(Ordering::SeqCst) {
        storage::release_lease(&lease, &token).await?;
        return unavailable(code, round).await;
    }
    hub.ready.send_replace(ReadyState::Pending);
    hub.owner.store(true, Ordering::SeqCst);
    hub.touch();
    task::spawn(run_owner(
        hub.clone(),
        OwnerSeed {
            key,
            code: code.to_owned(),
            round: round.to_owned(),
            generation,
            token,
            room: seed,
            ends_at: view.ends_at,
        },
    ));
    if !hub.wait_ready().await || hub.closed.load(Ordering::SeqCst) {
        return unavailable(code, round).await;
    }
    Ok(Some(Subscription {
        latest: hub.latest.subscribe(),
        signals: hub.signals.clone(),
        _hub: hub,
    }))
}

async fn run_relay(hub: Arc<Hub>, storage: String, code: String, round: String, generation: String) {
    if let Err(error) = relay_loop(hub.clone(), &code, &round, &generation).await {
        laravel::report(error);
    }
    unregister(&storage, &round, &generation, &hub);
}

async fn relay_loop(hub: Arc<Hub>, code: &str, round: &str, generation: &str) -> laravel::Result<()> {
    let channel = storage::output_channel(code, round)?;
    let mut messages = redis::default_connection()?.subscribe(channel).await?;
    hub.mark_relay_ready();
    let mut last_revision = 0u64;
    let mut epoch: Option<String> = None;
    loop {
        let message = tokio::select! {
            message = messages.next() => message,
            _ = task::sleep(Duration::from_secs(1)) => {
                if hub.closed.load(Ordering::SeqCst)
                    || (!hub.owner.load(Ordering::SeqCst) && hub.latest.receiver_count() == 0 && hub.idle())
                {
                    return Ok(());
                }
                continue;
            }
        };
        let Some(message) = message else {
            return Ok(());
        };
        let Ok(message) = message.json::<RelayOut>() else {
            continue;
        };
        let message_epoch = match &message {
            RelayOut::Frame { epoch, .. }
            | RelayOut::Acks { epoch, .. }
            | RelayOut::End { epoch, .. }
            | RelayOut::Close { epoch, .. } => epoch.clone(),
        };
        if epoch.as_deref().is_some_and(|current| current != message_epoch) {
            // A replacement owner rebuilt from the last committed checkpoint. Existing sockets
            // must reconnect and accept a canonical welcome rather than silently keeping a frame
            // or score projection that the new authority rolled back.
            last_revision = 0;
            let _ = hub.signals.send(Signal::Close(CloseReason::LeaseLost));
        }
        epoch = Some(message_epoch);
        hub.touch();
        match message {
            RelayOut::Frame { room, .. } => {
                if room.instance() != generation || room.revision() < last_revision {
                    continue;
                }
                last_revision = room.revision();
                hub.latest.send_replace(Some(Arc::new(room)));
            }
            RelayOut::Acks { items, .. } => {
                for item in items {
                    let _ = hub.signals.send(Signal::Ack {
                        admission: item.admission,
                        sequence: item.sequence,
                        accepted: item.accepted,
                        retry_after_ms: item.retry_after_ms,
                    });
                }
            }
            RelayOut::End { room, .. } => {
                if room.instance() != generation || room.revision() < last_revision {
                    continue;
                }
                hub.latest.send_replace(Some(Arc::new(room)));
                let _ = hub.signals.send(Signal::End);
                return Ok(());
            }
            RelayOut::Close { reason, .. } => {
                let _ = hub.signals.send(Signal::Close(reason));
                return Ok(());
            }
        }
    }
}

struct Owner {
    hub: Arc<Hub>,
    key: String,
    code: String,
    round: String,
    generation: String,
    token: String,
    ends_at: i64,
    room: Room,
    expected_rev: u64,
    rate: HashMap<String, (i64, u32)>,
    pending_acks: Vec<AckItem>,
}

impl Owner {
    fn member(&self) -> String {
        format!("{}:{}", self.code, self.round)
    }

    async fn publish_frame(&self) -> laravel::Result<storage::Publish> {
        #[derive(Serialize)]
        struct Frame<'a> {
            t: &'static str,
            epoch: &'a str,
            room: &'a Room,
        }
        let payload = serde_json::to_string(&Frame {
            t: "frame",
            epoch: &self.token,
            room: &self.room,
        })?;
        storage::publish_fenced(
            &self.code,
            &self.round,
            &self.token,
            &self.generation,
            self.expected_rev,
            &payload,
            Some(self.room.revision()),
        )
        .await
    }

    /// Queue one acknowledgement for the next batched publication. Flushed after each input
    /// drain under the same lease/revision fence as a single publish.
    fn record_ack(&mut self, admission: &str, sequence: u32, accepted: bool, retry_after_ms: Option<u32>) {
        self.pending_acks.push(AckItem {
            admission: admission.to_owned(),
            sequence,
            accepted,
            retry_after_ms,
        });
    }

    /// Publish queued acknowledgements under the lease/revision fence. Any fence failure drops
    /// the batch without retry: the caller rolls back the unacknowledged mutations and
    /// reauthorizes against canonical state.
    async fn flush_acks(&mut self) -> storage::Publish {
        if self.pending_acks.is_empty() {
            return storage::Publish::Sent;
        }
        let items = std::mem::take(&mut self.pending_acks);
        let message = RelayOut::Acks {
            epoch: self.token.clone(),
            items,
        };
        let Ok(payload) = serde_json::to_string(&message) else {
            return storage::Publish::Lost;
        };
        match storage::publish_fenced(
            &self.code,
            &self.round,
            &self.token,
            &self.generation,
            self.expected_rev,
            &payload,
            None,
        )
        .await
        {
            Ok(outcome) => outcome,
            Err(error) => {
                laravel::report(error);
                storage::Publish::Lost
            }
        }
    }

    /// Apply one bounded input batch in place, then publish its acknowledgements under one
    /// fence. Only an acknowledged batch is retained: a fence failure restores the single
    /// pre-batch snapshot (prior acknowledged inputs and ticks preserved), reauthorizes
    /// through a checkpoint, and explicitly rejects the dropped sequences under the renewed
    /// fence so no pending request hangs. Lease loss closes instead.
    async fn apply_batch(&mut self, batch: &[(String, u32, u32)]) -> laravel::Result<Flow> {
        let prior = self.room.session_snapshot()?;
        for (admission, sequence, value) in batch {
            self.input(admission, *sequence, *value).await;
        }
        match self.flush_acks().await {
            storage::Publish::Sent => Ok(Flow::Continue),
            storage::Publish::Refresh => {
                self.room.restore_session(prior);
                match self.checkpoint(false).await? {
                    Checkpoint::Committed => {
                        for (admission, sequence, _) in batch {
                            self.record_ack(admission, *sequence, false, Some(250));
                        }
                        match self.flush_acks().await {
                            storage::Publish::Sent => Ok(Flow::Continue),
                            _ => Ok(Flow::Lost),
                        }
                    }
                    Checkpoint::Closed(reason) => Ok(Flow::Closed(reason)),
                    Checkpoint::LostLease => Ok(Flow::Lost),
                }
            }
            storage::Publish::Lost => {
                self.room.restore_session(prior);
                Ok(Flow::Lost)
            }
        }
    }

    async fn publish_close(&self, reason: CloseReason) {
        let message = RelayOut::Close {
            epoch: self.token.clone(),
            reason,
        };
        let Ok(payload) = serde_json::to_string(&message) else {
            return;
        };
        match storage::publish_close_fenced(&self.code, &self.round, &self.token, &payload).await {
            Ok(true) | Ok(false) => {}
            Err(error) => laravel::report(error),
        }
    }

    fn rate_limited(&mut self, admission: &str, at: i64) -> bool {
        let entry = self.rate.entry(admission.to_owned()).or_insert((at, 0));
        if at.saturating_sub(entry.0) >= INPUT_WINDOW_MS {
            *entry = (at, 0);
        }
        entry.1 += 1;
        entry.1 > INPUT_PER_WINDOW
    }

    async fn input(&mut self, admission: &str, sequence: u32, value: u32) {
        let at = now_ms();
        if at >= self.ends_at {
            self.record_ack(admission, sequence, false, None);
            return;
        }
        if self.rate_limited(admission, at) {
            self.record_ack(admission, sequence, false, Some(250));
            return;
        }
        let accepted = self.room.input_from(admission, &self.round, sequence, value, at);
        self.record_ack(admission, sequence, accepted, None);
    }

    /// Reload canonical state, merge only this actor's round, fence the commit with the lease
    /// token, generation and storage revision, and adopt the refreshed membership.
    async fn checkpoint(&mut self, terminal: bool) -> laravel::Result<Checkpoint> {
        let lease = storage::lease_key(&self.code, &self.round)?;
        for attempt in 0..CHECKPOINT_ATTEMPTS {
            let Some(stored) = storage::version(&self.key).await? else {
                return Ok(Checkpoint::Closed(CloseReason::RoomClosed));
            };
            if stored.generation != self.generation {
                return Ok(Checkpoint::Closed(CloseReason::RoomClosed));
            }
            let mut merged = stored.room;
            if !merged.session_allows(&self.round) {
                return Ok(Checkpoint::Closed(CloseReason::RoundSuperseded));
            }
            if !merged.adopt_round(&self.room, &self.round) {
                return Ok(Checkpoint::Closed(CloseReason::RoundSuperseded));
            }
            let committed = if terminal {
                let end = serde_json::to_string(&RelayOut::End {
                    epoch: self.token.clone(),
                    room: merged.clone()?,
                })?;
                let member = self.member();
                storage::fenced_finalize(storage::Finalize {
                    key: &self.key,
                    lease: &lease,
                    expected_rev: stored.rev,
                    generation: &self.generation,
                    token: &self.token,
                    room: &merged,
                    code: &self.code,
                    round: &self.round,
                    member: &member,
                    terminal: &end,
                })
                .await?
            } else {
                storage::fenced_replace(&self.key, &lease, stored.rev, &self.generation, &self.token, &merged).await?
            };
            if committed {
                self.room = merged;
                self.expected_rev = stored.rev + 1;
                self.hub.expected_rev.store(self.expected_rev, Ordering::SeqCst);
                return Ok(Checkpoint::Committed);
            }
            task::sleep(Duration::from_millis(1 + attempt.min(8))).await;
        }
        Ok(Checkpoint::LostLease)
    }
}

enum Checkpoint {
    Committed,
    Closed(CloseReason),
    LostLease,
}

enum Flow {
    Continue,
    Closed(CloseReason),
    Lost,
}

struct OwnerSeed {
    key: String,
    code: String,
    round: String,
    generation: String,
    token: String,
    room: Room,
    ends_at: i64,
}

async fn run_owner(hub: Arc<Hub>, seed: OwnerSeed) {
    let mut owner = Owner {
        hub: hub.clone(),
        key: seed.key,
        code: seed.code,
        round: seed.round,
        generation: seed.generation,
        token: seed.token,
        ends_at: seed.ends_at,
        room: seed.room,
        expected_rev: 0,
        rate: HashMap::new(),
        pending_acks: Vec::new(),
    };
    if let Err(error) = owner_loop(&mut owner).await {
        laravel::report(error);
        owner.publish_close(CloseReason::LeaseLost).await;
    }
    hub.ready.send_replace(ReadyState::Failed);
    hub.owner.store(false, Ordering::SeqCst);
    unregister(&owner.key, &owner.round, &owner.generation, &hub);
    if let Ok(lease) = storage::lease_key(&owner.code, &owner.round) {
        let _ = storage::release_lease(&lease, &owner.token).await;
    }
}

impl Owner {
    async fn stop(&self, flow: Flow) -> bool {
        match flow {
            Flow::Continue => false,
            Flow::Closed(reason) => {
                self.publish_close(reason).await;
                true
            }
            Flow::Lost => {
                self.publish_close(CloseReason::LeaseLost).await;
                true
            }
        }
    }

    /// Publish the current projection, reloading once when a lifecycle mutation advanced the
    /// canonical revision. The canonical revision fence makes a revoked membership visible before
    /// the next frame or acknowledgement can be delivered.
    async fn refresh_and_publish(&mut self) -> laravel::Result<Flow> {
        for _ in 0..3 {
            match self.publish_frame().await? {
                storage::Publish::Sent => return Ok(Flow::Continue),
                storage::Publish::Lost => return Ok(Flow::Lost),
                storage::Publish::Refresh => match self.checkpoint(false).await? {
                    Checkpoint::Committed => continue,
                    Checkpoint::Closed(reason) => return Ok(Flow::Closed(reason)),
                    Checkpoint::LostLease => return Ok(Flow::Lost),
                },
            }
        }
        Ok(Flow::Continue)
    }
}

async fn owner_loop(owner: &mut Owner) -> laravel::Result<()> {
    if now_ms() >= owner.ends_at {
        return finish(owner).await;
    }
    match owner.checkpoint(false).await? {
        Checkpoint::Committed => {}
        Checkpoint::Closed(reason) => {
            owner.publish_close(reason).await;
            return Ok(());
        }
        Checkpoint::LostLease => {
            owner.publish_close(CloseReason::LeaseLost).await;
            return Ok(());
        }
    }

    let (tx, commands) = mpsc::channel(INPUT_QUEUE);
    let input = inbox(
        owner.hub.clone(),
        owner.code.clone(),
        owner.round.clone(),
        owner.generation.clone(),
        owner.token.clone(),
        tx,
    );
    // The subscription and simulation have one lifetime: either exit drops the other future.
    tokio::select! {
        biased;
        result = drive(owner, commands) => result,
        result = input => result,
    }
}

async fn drive(owner: &mut Owner, mut commands: mpsc::Receiver<Command>) -> laravel::Result<()> {
    let flow = owner.refresh_and_publish().await?;
    if owner.stop(flow).await {
        return Ok(());
    }

    let mut tick = tokio::time::interval(TICK);
    tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    tick.tick().await;
    let mut checkpoints = tokio::time::interval(CHECKPOINT);
    checkpoints.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    checkpoints.tick().await;
    let mut renew = tokio::time::interval(LEASE_RENEW);
    renew.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    renew.tick().await;

    // One deferred control at most. Batch collection stops at the first control; the control
    // runs after its preceding inputs are acknowledged, and no later input crosses it. The
    // select is biased so due renewal, checkpoint and tick work always runs ahead of both a
    // deferred control and newly arriving inputs.
    const BATCH_CAP: usize = 64;
    let mut deferred_control = false;

    loop {
        tokio::select! {
            biased;
            _ = renew.tick() => {
                let lease = storage::lease_key(&owner.code, &owner.round)?;
                if !storage::renew_lease(&lease, &owner.token, LEASE_TTL_MS).await? {
                    owner.publish_close(CloseReason::LeaseLost).await;
                    return Ok(());
                }
            }
            _ = checkpoints.tick() => {
                match owner.checkpoint(false).await? {
                    Checkpoint::Committed => {
                        let flow = owner.refresh_and_publish().await?;
                        if owner.stop(flow).await {
                            return Ok(());
                        }
                    }
                    Checkpoint::Closed(reason) => {
                        owner.publish_close(reason).await;
                        return Ok(());
                    }
                    Checkpoint::LostLease => {
                        owner.publish_close(CloseReason::LeaseLost).await;
                        return Ok(());
                    }
                }
            }
            _ = tick.tick() => {
                let at = now_ms();
                if at >= owner.ends_at {
                    return finish(owner).await;
                }
                owner.room.tick(&owner.round, at);
                let flow = owner.refresh_and_publish().await?;
                if owner.stop(flow).await {
                    return Ok(());
                }
            }
            _ = std::future::ready(()), if deferred_control => {
                deferred_control = false;
                match owner.checkpoint(false).await? {
                    Checkpoint::Committed => {
                        let flow = owner.refresh_and_publish().await?;
                        if owner.stop(flow).await {
                            return Ok(());
                        }
                    }
                    Checkpoint::Closed(reason) => {
                        owner.publish_close(reason).await;
                        return Ok(());
                    }
                    Checkpoint::LostLease => {
                        owner.publish_close(CloseReason::LeaseLost).await;
                        return Ok(());
                    }
                }
            }
            Some(command) = commands.recv(), if !deferred_control => {
                match command {
                    Command::Control => {
                        match owner.checkpoint(false).await? {
                            Checkpoint::Committed => {
                                let flow = owner.refresh_and_publish().await?;
                                if owner.stop(flow).await {
                                    return Ok(());
                                }
                            }
                            Checkpoint::Closed(reason) => {
                                owner.publish_close(reason).await;
                                return Ok(());
                            }
                            Checkpoint::LostLease => {
                                owner.publish_close(CloseReason::LeaseLost).await;
                                return Ok(());
                            }
                        }
                    }
                    Command::Input { admission, sequence, value } => {
                        let mut batch = vec![(admission, sequence, value)];
                        // Collect consecutive inputs already queued (bounded), stopping at a
                        // control. No artificial coalesce delay: one fenced publication per
                        // drain already removes the per-input round trips.
                        while batch.len() < BATCH_CAP {
                            match commands.try_recv() {
                                Ok(Command::Input { admission, sequence, value }) => {
                                    batch.push((admission, sequence, value));
                                }
                                Ok(Command::Control) => {
                                    deferred_control = true;
                                    break;
                                }
                                Err(_) => break,
                            }
                        }
                        let flow = owner.apply_batch(&batch).await?;
                        if owner.stop(flow).await {
                            return Ok(());
                        }
                    }
                }
            }
        }
    }
}

async fn finish(owner: &mut Owner) -> laravel::Result<()> {
    owner.room.tick(&owner.round, owner.ends_at);
    match owner.checkpoint(true).await? {
        Checkpoint::Committed => {}
        Checkpoint::Closed(reason) => {
            owner.publish_close(reason).await;
            return Ok(());
        }
        Checkpoint::LostLease => {
            owner.publish_close(CloseReason::LeaseLost).await;
            return Ok(());
        }
    }
    realtime::notify(owner.room.active_channels()).await;
    Ok(())
}

#[derive(Debug)]
enum EnqueueError {
    /// Bounded queue overflowed on an input; caller answers it with a fenced rejection.
    Overflow {
        admission: String,
        sequence: u32,
    },
    Closed,
}

/// Enqueue one command. Controls use FIFO backpressure (`send().await`) so they are never
/// dropped or overtaken by later Pub/Sub inputs; inputs fail fast for a fenced rejection.
async fn enqueue(sender: &mpsc::Sender<Command>, command: Command) -> Result<(), EnqueueError> {
    match sender.try_send(command) {
        Ok(()) => Ok(()),
        Err(mpsc::error::TrySendError::Full(Command::Input {
            admission, sequence, ..
        })) => Err(EnqueueError::Overflow { admission, sequence }),
        Err(mpsc::error::TrySendError::Full(Command::Control)) => {
            sender.send(Command::Control).await.map_err(|_| EnqueueError::Closed)
        }
        Err(mpsc::error::TrySendError::Closed(_)) => Err(EnqueueError::Closed),
    }
}

/// Publish one explicit overflow rejection under the lease, generation and revision fence.
/// The first attempt uses the owner's cached expected revision; a Refresh reloads the canonical
/// revision (without advancing the owner's cached revision) and retries the same rejection at
/// most twice more. Any other fence outcome is a failure the caller must not swallow.
async fn publish_overflow_rejection(
    hub: &Hub,
    code: &str,
    round: &str,
    generation: &str,
    token: &str,
    admission: &str,
    sequence: u32,
) -> laravel::Result<()> {
    let message = RelayOut::Acks {
        epoch: token.to_owned(),
        items: vec![AckItem {
            admission: admission.to_owned(),
            sequence,
            accepted: false,
            retry_after_ms: Some(100),
        }],
    };
    let payload = serde_json::to_string(&message)?;
    let mut expected = hub.expected_rev.load(Ordering::SeqCst);
    for attempt in 0..=2 {
        match storage::publish_fenced(code, round, token, generation, expected, &payload, None).await? {
            storage::Publish::Sent => return Ok(()),
            storage::Publish::Lost => return Err(laravel::abort(503)),
            storage::Publish::Refresh => {
                if attempt == 2 {
                    return Err(laravel::abort(503));
                }
                let stored = storage::version(&storage::key(code)?)
                    .await?
                    .ok_or_else(|| laravel::abort(404))?;
                if stored.generation != generation || !stored.room.session_allows(round) {
                    return Err(laravel::abort(503));
                }
                expected = stored.rev;
            }
        }
    }
    Err(laravel::abort(503))
}

async fn inbox(
    hub: Arc<Hub>,
    code: String,
    round: String,
    generation: String,
    token: String,
    sender: mpsc::Sender<Command>,
) -> laravel::Result<()> {
    let channel = storage::input_channel(&code, &round)?;
    let connection = redis::default_connection()?;
    let mut messages = connection.subscribe(channel).await?;
    hub.ready.send_replace(ReadyState::Ready);
    while let Some(message) = messages.next().await {
        if hub.closed.load(Ordering::SeqCst) {
            return Err(laravel::abort(503));
        }
        let Ok(message) = message.json::<RelayIn>() else {
            continue;
        };
        let command = match message {
            RelayIn::Input {
                generation: incoming,
                admission,
                sequence,
                value,
            } if incoming == generation => Command::Input {
                admission,
                sequence,
                value,
            },
            RelayIn::Control { generation: incoming } if incoming == generation => Command::Control,
            _ => continue,
        };
        match enqueue(&sender, command).await {
            Ok(()) => {}
            Err(EnqueueError::Closed) => return Err(laravel::abort(503)),
            Err(EnqueueError::Overflow { admission, sequence }) => {
                publish_overflow_rejection(&hub, &code, &round, &generation, &token, &admission, sequence).await?;
            }
        }
    }
    Err(laravel::abort(503))
}

/// Start due realtime-round actors and reconcile live rooms after an owner process was lost.
/// Called by the application tick and directly by tests.
pub async fn sweep() -> laravel::Result<()> {
    let sequence = SWEEPS.fetch_add(1, Ordering::Relaxed);
    if sequence.is_multiple_of(RECONCILE_EVERY) {
        reconcile().await?;
    }
    for member in storage::due_rounds(INDEX_BATCH, LEASE_TTL_MS).await? {
        let Some((code, round)) = member.split_once(':') else {
            storage::remove_index(&member).await?;
            continue;
        };
        if !storage::valid_round(round) || storage::key(code).is_err() {
            storage::remove_index(&member).await?;
            continue;
        }
        if storage::lease_exists(&storage::lease_key(code, round)?).await? {
            continue;
        }
        if let Err(error) = ensure(code, round).await {
            laravel::report(error);
        }
    }
    Ok(())
}

async fn reconcile() -> laravel::Result<()> {
    let offset = RECONCILE_OFFSET.load(Ordering::Relaxed);
    let keys = storage::live_room_keys(offset, LIVE_ROOM_SCAN).await?;
    let next = if keys.len() < LIVE_ROOM_SCAN as usize {
        0
    } else {
        offset + u64::from(LIVE_ROOM_SCAN)
    };
    RECONCILE_OFFSET.store(next, Ordering::Relaxed);
    for key in keys {
        let Some(code) = key.rsplit(':').next() else {
            continue;
        };
        let Some(room) = storage::read(&key).await? else {
            continue;
        };
        let at = now_ms();
        index_room(code, &room, at).await?;
    }
    Ok(())
}

impl Room {
    fn clone(&self) -> laravel::Result<Self> {
        Ok(serde_json::from_value(serde_json::to_value(self)?)?)
    }
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use super::*;
    use crate::features::rooms::state::Role;
    use crate::features::rooms::storage;
    use laravel::str;
    use laravel::stream::StreamExt;

    fn token() -> String {
        str::random(48)
    }

    fn room_with_round(game: &str, players: usize, started_ago: i64, extra_seconds: i64) -> (Room, Vec<String>) {
        let now = now_ms();
        let mut room = Room::new(
            "TEST".into(),
            str::uuid7().to_string(),
            &token(),
            now / 1_000 + extra_seconds,
        );
        let mut tokens = Vec::new();
        for index in 0..players {
            let guest = token();
            room.join(
                format!("player-{index}"),
                format!("PAIR{index:02}"),
                &guest,
                crate::features::rooms::state::AdmissionKind::Player,
                now - started_ago,
            )
            .unwrap();
            room.approve(&format!("player-{index}"), now - started_ago).unwrap();
            tokens.push(guest);
        }
        room.start_round(game, "round-test".into(), now - started_ago, 1)
            .unwrap();
        (room, tokens)
    }

    async fn wait_signal<T>(
        receiver: &mut broadcast::Receiver<Signal>,
        mut accept: impl FnMut(&Signal) -> Option<T>,
    ) -> T {
        tokio::time::timeout(Duration::from_secs(3), async {
            loop {
                match receiver.recv().await {
                    Ok(signal) => {
                        if let Some(value) = accept(&signal) {
                            return value;
                        }
                    }
                    Err(broadcast::error::RecvError::Lagged(_)) => continue,
                    Err(broadcast::error::RecvError::Closed) => panic!("actor hub closed"),
                }
            }
        })
        .await
        .expect("timed out waiting for actor signal; check relay readiness, owner inbox, and fenced publication")
    }

    async fn wait_frame<T>(
        latest: &mut watch::Receiver<Option<Arc<Room>>>,
        mut accept: impl FnMut(&Room) -> Option<T>,
    ) -> T {
        tokio::time::timeout(Duration::from_secs(3), async {
            loop {
                if let Some(room) = latest.borrow_and_update().as_ref().map(Arc::clone)
                    && let Some(value) = accept(&room)
                {
                    return value;
                }
                latest.changed().await.expect("actor latest snapshot closed");
            }
        })
        .await
        .expect("timed out waiting for actor frame")
    }

    #[tokio::test]
    async fn readiness_releases_every_waiter_and_remembers_failure() {
        let hub = Hub::new();
        let (first, second, third, ()) = tokio::join!(hub.wait_ready(), hub.wait_ready(), hub.wait_ready(), async {
            tokio::task::yield_now().await;
            hub.ready.send_replace(ReadyState::Ready);
        },);
        assert!(first && second && third);
        assert!(hub.wait_ready().await);

        hub.ready.send_replace(ReadyState::Pending);
        let (first, second, ()) = tokio::join!(hub.wait_ready(), hub.wait_ready(), async {
            tokio::task::yield_now().await;
            hub.ready.send_replace(ReadyState::Failed);
        });
        assert!(!first && !second);
        assert!(!hub.wait_ready().await);
    }

    #[tokio::test]
    async fn relay_readiness_releases_every_waiter_and_closed_never_returns_ready() {
        let hub = Hub::new();
        let (first, second, third, ()) = tokio::join!(
            hub.wait_relay_ready(),
            hub.wait_relay_ready(),
            hub.wait_relay_ready(),
            async {
                tokio::task::yield_now().await;
                hub.mark_relay_ready();
            },
        );
        assert!(first && second && third);
        assert!(hub.wait_relay_ready().await);

        hub.relay_ready.send_replace(ReadyState::Pending);
        let (first, second, ()) = tokio::join!(hub.wait_relay_ready(), hub.wait_relay_ready(), async {
            tokio::task::yield_now().await;
            hub.relay_ready.send_replace(ReadyState::Failed);
        });
        assert!(!first && !second);
        assert!(!hub.wait_relay_ready().await);

        let hub = Arc::new(Hub::new());
        let closing = hub.clone();
        let (first, second, ()) = tokio::join!(hub.wait_relay_ready(), hub.wait_relay_ready(), async move {
            tokio::task::yield_now().await;
            unregister("relay-readiness-storage", "round-test", "generation", &closing);
        });
        assert!(!first && !second);
        hub.mark_relay_ready();
        assert!(
            !hub.wait_relay_ready().await,
            "a closed hub can never return relay-ready"
        );
        assert_eq!(*hub.relay_ready.borrow(), ReadyState::Failed);
    }

    #[laravel::test(app = crate::testing::create_without_database)]
    async fn reconciliation_recovers_expired_unfinalized_round_without_index_or_owner() -> laravel::Result<()> {
        let (room, _) = room_with_round("pulse-dash", 2, 20_000, 120);
        let key = storage::key("TEST")?;
        assert!(storage::create(&key, &room).await?);
        assert!(!storage::finalized("TEST", "round-test").await?);
        assert!(!storage::lease_exists(&storage::lease_key("TEST", "round-test")?).await?);
        storage::remove_index("TEST:round-test").await?;

        reconcile().await?;
        sweep().await?;
        let completed: laravel::Result<()> = tokio::time::timeout(Duration::from_secs(3), async {
            while !storage::finalized("TEST", "round-test").await? {
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
            Ok(())
        })
        .await
        .expect("expired round must finalize");
        completed?;
        let stored = storage::read(&key).await?.unwrap();
        assert_eq!(stored.completion_round(now_ms()).as_deref(), Some("round-test"));
        Ok(())
    }

    #[laravel::test(app = crate::testing::create_without_database)]
    async fn finished_owner_releases_inbox_and_hub_without_another_input() -> laravel::Result<()> {
        let (room, _) = room_with_round("fast-tap", 1, 3_200, 120);
        let key = storage::key("TEST")?;
        assert!(storage::create(&key, &room).await?);
        let subscription = ensure("TEST", "round-test").await?.expect("actor hub");
        let weak = Arc::downgrade(&subscription._hub);
        drop(subscription);
        storage::change_from(&key, None, |_room, _at| Ok(storage::Change::Delete(()))).await?;

        tokio::time::timeout(Duration::from_secs(3), async {
            while weak.upgrade().is_some() {
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .expect("owner and Redis inbox must terminate without another input publication");
        Ok(())
    }

    #[laravel::test(app = crate::testing::create_without_database)]
    async fn actor_accepts_ordered_inputs_and_rejects_stale_duplicate_and_illegal_values() -> laravel::Result<()> {
        let (room, _) = room_with_round("pulse-dash", 2, 3_200, 120);
        let key = storage::key("TEST")?;
        assert!(storage::create(&key, &room).await?);
        let generation = room.instance().to_owned();
        let subscription = ensure("TEST", "round-test").await?.expect("actor hub");
        assert!(
            subscription._hub.wait_relay_ready().await,
            "local relay must be subscribed to the output channel before inputs are published"
        );
        assert!(!subscription.is_closed());
        let mut signals = subscription.signals.subscribe();
        let mut latest = subscription.latest;

        publish_input("TEST", "round-test", &generation, "player-0", 1, 1).await?;
        let ack = wait_signal(&mut signals, |signal| match signal {
            Signal::Ack {
                admission,
                sequence: 1,
                accepted,
                ..
            } if admission == "player-0" => Some(*accepted),
            _ => None,
        })
        .await;
        assert!(ack);

        for (sequence, value) in [(1u32, 1u32), (0, 1), (2, 9)] {
            publish_input("TEST", "round-test", &generation, "player-0", sequence, value).await?;
            let rejected = wait_signal(&mut signals, |signal| match signal {
                Signal::Ack {
                    admission,
                    sequence: received,
                    accepted,
                    ..
                } if admission == "player-0" && *received == sequence => Some(!accepted),
                _ => None,
            })
            .await;
            assert!(rejected, "sequence {sequence} value {value} must be rejected");
        }

        publish_input("TEST", "round-test", &generation, "player-0", 2, 2).await?;
        let accepted = wait_signal(&mut signals, |signal| match signal {
            Signal::Ack {
                admission,
                sequence: 2,
                accepted,
                ..
            } if admission == "player-0" => Some(*accepted),
            _ => None,
        })
        .await;
        assert!(accepted);

        let live = wait_frame(&mut latest, |room| {
            room.snapshot(Role::Host, now_ms())
                .round
                .as_ref()
                .and_then(|round| round.scores.iter().find(|score| score.id == "player-0"))
                .filter(|score| score.sequence == 2)
                .map(|score| score.sequence)
        })
        .await;
        assert_eq!(live, 2);

        tokio::time::sleep(Duration::from_millis(1_200)).await;
        let stored = storage::read(&key).await?.unwrap();
        let snapshot = stored.snapshot(Role::Host, now_ms());
        let player = snapshot
            .round
            .as_ref()
            .unwrap()
            .scores
            .iter()
            .find(|score| score.id == "player-0")
            .unwrap();
        assert_eq!(
            player.sequence, 2,
            "the one-second checkpoint must persist accepted inputs"
        );

        let _: i64 = redis::default_connection()?
            .command("DEL")
            .arg(storage::lease_key("TEST", "round-test")?)
            .await?;
        Ok(())
    }

    #[laravel::test(app = crate::testing::create_without_database)]
    async fn lease_publication_and_terminal_flush_are_fenced_against_stale_owners() -> laravel::Result<()> {
        let (mut room, _) = room_with_round("pulse-dash", 2, 3_200, 120);
        let key = storage::key("TEST")?;
        assert!(storage::create(&key, &room).await?);
        let stored = storage::version(&key).await?.unwrap();
        let lease = storage::lease_key("TEST", "round-test")?;
        let first = token();
        assert!(storage::acquire_lease(&lease, &first, LEASE_TTL_MS).await?);
        assert!(!storage::acquire_lease(&lease, &token(), LEASE_TTL_MS).await?);

        let expected = stored.rev + 1;
        assert!(storage::fenced_replace(&key, &lease, stored.rev, &stored.generation, &first, &stored.room).await?);
        assert_eq!(storage::version(&key).await?.unwrap().rev, expected);

        assert!(!storage::fenced_replace(&key, &lease, stored.rev, &stored.generation, &first, &stored.room).await?);
        assert!(!storage::fenced_replace(&key, &lease, expected, "other-generation", &first, &stored.room).await?);
        assert!(!storage::fenced_replace(&key, &lease, expected, &stored.generation, &token(), &stored.room).await?);

        let message = serde_json::json!({ "t": "frame", "epoch": first, "room": stored.room }).to_string();
        assert!(matches!(
            storage::publish_fenced(
                "TEST",
                "round-test",
                &first,
                &stored.generation,
                expected,
                &message,
                Some(stored.room.revision())
            )
            .await?,
            storage::Publish::Sent
        ));
        assert!(matches!(
            storage::publish_fenced(
                "TEST",
                "round-test",
                &token(),
                &stored.generation,
                expected,
                &message,
                None,
            )
            .await?,
            storage::Publish::Lost
        ));
        // The emitted revision itself must be the durable floor, not merely a reachable value:
        // publishing revision R records >= R atomically, a later publish of a lower revision
        // never lowers it, and a replacement owner raises its room above every emitted value.
        let emitted = stored.room.revision();
        let floor = storage::published_revision("TEST", "round-test").await?;
        assert!(
            floor >= emitted,
            "published floor {floor} must cover emitted revision {emitted}"
        );
        assert!(matches!(
            storage::publish_fenced(
                "TEST",
                "round-test",
                &first,
                &stored.generation,
                expected,
                &message,
                Some(0),
            )
            .await?,
            storage::Publish::Sent
        ));
        assert_eq!(
            storage::published_revision("TEST", "round-test").await?,
            floor,
            "floor is monotonic"
        );
        room.raise_revision(floor + 1);
        assert!(
            room.revision() > floor,
            "replacement owner starts above the emitted floor"
        );

        storage::change_from(&key, None, |room, _at| {
            room.set_locked(true);
            Ok(storage::Change::Save(()))
        })
        .await?;
        assert!(matches!(
            storage::publish_fenced(
                "TEST",
                "round-test",
                &first,
                &stored.generation,
                expected,
                &message,
                Some(stored.room.revision())
            )
            .await?,
            storage::Publish::Refresh
        ));

        let current = storage::version(&key).await?.unwrap();
        let terminal = current.rev + 1;
        assert!(
            storage::fenced_finalize(storage::Finalize {
                key: &key,
                lease: &lease,
                expected_rev: current.rev,
                generation: &current.generation,
                token: &first,
                room: &current.room,
                code: "TEST",
                round: "round-test",
                member: "TEST:round-test",
                terminal: "{}"
            })
            .await?
        );
        assert!(storage::finalized("TEST", "round-test").await?);
        assert_eq!(storage::version(&key).await?.unwrap().rev, terminal);
        assert!(
            !storage::fenced_finalize(storage::Finalize {
                key: &key,
                lease: &lease,
                expected_rev: current.rev,
                generation: &current.generation,
                token: &first,
                room: &current.room,
                code: "TEST",
                round: "round-test",
                member: "TEST:round-test",
                terminal: "{}"
            })
            .await?
        );
        Ok(())
    }

    #[laravel::test(app = crate::testing::create_without_database)]
    async fn close_signal_is_lease_fenced_even_after_the_room_is_deleted() -> laravel::Result<()> {
        let (room, _) = room_with_round("pulse-dash", 2, 3_200, 120);
        let key = storage::key("TEST")?;
        assert!(storage::create(&key, &room).await?);
        let lease = storage::lease_key("TEST", "round-test")?;
        let owner_token = token();
        assert!(storage::acquire_lease(&lease, &owner_token, LEASE_TTL_MS).await?);
        let mut messages = redis::default_connection()?
            .subscribe(storage::output_channel("TEST", "round-test")?)
            .await?;
        storage::change_from(&key, None, |_room, _at| Ok(storage::Change::Delete(()))).await?;
        assert!(storage::read(&key).await?.is_none());

        let payload = serde_json::json!({
            "t": "close",
            "epoch": owner_token,
            "reason": "room-closed",
        })
        .to_string();
        assert!(!storage::publish_close_fenced("TEST", "round-test", &token(), &payload).await?);
        assert!(storage::publish_close_fenced("TEST", "round-test", &owner_token, &payload).await?);
        let message = tokio::time::timeout(Duration::from_secs(2), messages.next())
            .await
            .expect("close publication")
            .expect("redis message");
        let message: RelayOut = message.json()?;
        assert!(matches!(message, RelayOut::Close { .. }));
        Ok(())
    }

    #[laravel::test(app = crate::testing::create_without_database)]
    async fn terminal_checkpoint_publishes_end_atomically_after_a_concurrent_mutation() -> laravel::Result<()> {
        let (room, _) = room_with_round("pulse-dash", 2, 3_200, 120);
        let key = storage::key("TEST")?;
        assert!(storage::create(&key, &room).await?);
        let lease = storage::lease_key("TEST", "round-test")?;
        let owner_token = token();
        assert!(storage::acquire_lease(&lease, &owner_token, LEASE_TTL_MS).await?);
        let mut messages = redis::default_connection()?
            .subscribe(storage::output_channel("TEST", "round-test")?)
            .await?;
        let stale = storage::version(&key).await?.unwrap();
        storage::change_from(&key, None, |room, _at| {
            room.set_locked(true);
            Ok(storage::Change::Save(()))
        })
        .await?;
        let current = storage::version(&key).await?.unwrap();
        let end = serde_json::to_string(&RelayOut::End {
            epoch: owner_token.clone(),
            room: current.room.clone()?,
        })?;
        assert!(
            !storage::fenced_finalize(storage::Finalize {
                key: &key,
                lease: &lease,
                expected_rev: stale.rev,
                generation: &stale.generation,
                token: &owner_token,
                room: &stale.room,
                code: "TEST",
                round: "round-test",
                member: "TEST:round-test",
                terminal: &end
            })
            .await?
        );
        assert!(!storage::finalized("TEST", "round-test").await?);
        assert!(
            storage::fenced_finalize(storage::Finalize {
                key: &key,
                lease: &lease,
                expected_rev: current.rev,
                generation: &current.generation,
                token: &owner_token,
                room: &current.room,
                code: "TEST",
                round: "round-test",
                member: "TEST:round-test",
                terminal: &end
            })
            .await?
        );
        let message = tokio::time::timeout(Duration::from_secs(2), messages.next())
            .await
            .expect("terminal publication")
            .expect("redis message");
        assert!(matches!(message.json::<RelayOut>()?, RelayOut::End { .. }));
        assert!(storage::finalized("TEST", "round-test").await?);
        assert!(storage::published_revision("TEST", "round-test").await? >= current.room.revision());
        assert!(
            !storage::fenced_finalize(storage::Finalize {
                key: &key,
                lease: &lease,
                expected_rev: current.rev,
                generation: &current.generation,
                token: &owner_token,
                room: &current.room,
                code: "TEST",
                round: "round-test",
                member: "TEST:round-test",
                terminal: &end
            })
            .await?,
            "a terminal checkpoint is published at most once"
        );
        Ok(())
    }

    #[laravel::test(app = crate::testing::create_without_database)]
    async fn control_between_inputs_preserves_fifo_and_revokes_later_input() -> laravel::Result<()> {
        let (room, _) = room_with_round("pulse-dash", 2, 3_200, 120);
        let key = storage::key("TEST")?;
        assert!(storage::create(&key, &room).await?);
        let generation = room.instance().to_owned();
        let subscription = ensure("TEST", "round-test").await?.expect("actor hub");
        let mut signals = subscription.signals.subscribe();

        publish_input("TEST", "round-test", &generation, "player-0", 1, 1).await?;
        let accepted = wait_signal(&mut signals, |signal| match signal {
            Signal::Ack {
                admission,
                sequence: 1,
                accepted,
                ..
            } if admission == "player-0" => Some(*accepted),
            _ => None,
        })
        .await;
        assert!(accepted, "input before the control applies");

        // Revoke player-0 canonically, then signal the owner. A later input from the revoked
        // admission must be rejected, while a surviving player's input still applies: the
        // control is neither dropped nor crossed by the later input.
        storage::change_from(&key, None, |room, _at| {
            room.remove("player-0").map_err(|_| laravel::abort(409))?;
            Ok(storage::Change::Save(()))
        })
        .await?;
        changed("TEST", &generation, Some("round-test")).await;
        publish_input("TEST", "round-test", &generation, "player-0", 2, 1).await?;
        publish_input("TEST", "round-test", &generation, "player-1", 1, 1).await?;

        let revoked = wait_signal(&mut signals, |signal| match signal {
            Signal::Ack {
                admission,
                sequence: 2,
                accepted,
                ..
            } if admission == "player-0" => Some(!accepted),
            _ => None,
        })
        .await;
        assert!(revoked, "input after the revocation control must be rejected");
        let survivor = wait_signal(&mut signals, |signal| match signal {
            Signal::Ack {
                admission,
                sequence: 1,
                accepted,
                ..
            } if admission == "player-1" => Some(*accepted),
            _ => None,
        })
        .await;
        assert!(survivor, "surviving player input still applies after the control");
        Ok(())
    }

    #[laravel::test(app = crate::testing::create_without_database)]
    async fn failed_batch_fence_rolls_back_only_that_batch_and_rejects_explicitly() -> laravel::Result<()> {
        let (room, _) = room_with_round("pulse-dash", 2, 3_200, 120);
        let key = storage::key("TEST")?;
        assert!(storage::create(&key, &room).await?);
        let generation = room.instance().to_owned();
        let ends_at = room.realtime_round_at(now_ms()).unwrap().ends_at;
        let lease = storage::lease_key("TEST", "round-test")?;
        let owner_token = token();
        assert!(storage::acquire_lease(&lease, &owner_token, LEASE_TTL_MS).await?);
        let mut messages = redis::default_connection()?
            .subscribe(storage::output_channel("TEST", "round-test")?)
            .await?;

        let mut owner = Owner {
            hub: Arc::new(Hub::new()),
            key: key.clone(),
            code: "TEST".into(),
            round: "round-test".into(),
            generation: generation.clone(),
            token: owner_token.clone(),
            ends_at,
            room: storage::read(&key).await?.unwrap(),
            expected_rev: 0,
            rate: HashMap::new(),
            pending_acks: Vec::new(),
        };
        assert!(matches!(owner.checkpoint(false).await?, Checkpoint::Committed));

        assert!(matches!(
            owner.apply_batch(&[("player-0".to_string(), 1, 1)]).await?,
            Flow::Continue
        ));
        let received = tokio::time::timeout(Duration::from_secs(2), messages.next())
            .await
            .expect("timed out waiting for accepted sequence 1 ack on the Redis output channel")
            .expect("redis message");
        let message: RelayOut = received.json()?;
        match message {
            RelayOut::Acks { epoch, items } => {
                assert_eq!(epoch, owner_token);
                assert_eq!(items.len(), 1);
                assert_eq!(items[0].admission, "player-0");
                assert_eq!(items[0].sequence, 1);
                assert!(items[0].accepted);
                assert_eq!(items[0].retry_after_ms, None);
            }
            _ => panic!("accepted batch must publish an ack on the Redis output channel"),
        }

        // Force the next batch's fence to miss deterministically: no timer or checkpoint loop
        // is running, so the canonical mutation is the only revision change before batch two.
        // The batch must roll back to sequence 1 and receive an explicit rejection under the
        // renewed fence rather than being silently dropped or accepted.
        storage::change_from(&key, None, |room, _at| {
            room.set_locked(true);
            Ok(storage::Change::Save(()))
        })
        .await?;
        let stored = storage::version(&key).await?.unwrap();
        assert_ne!(stored.rev, owner.expected_rev);

        assert!(matches!(
            owner.apply_batch(&[("player-0".to_string(), 2, 2)]).await?,
            Flow::Continue
        ));
        let received = tokio::time::timeout(Duration::from_secs(2), messages.next())
            .await
            .expect("timed out waiting for explicit rejected sequence 2 ack on the Redis output channel")
            .expect("redis message");
        let message: RelayOut = received.json()?;
        match message {
            RelayOut::Acks { epoch, items } => {
                assert_eq!(epoch, owner_token);
                assert_eq!(items.len(), 1);
                assert_eq!(items[0].admission, "player-0");
                assert_eq!(items[0].sequence, 2);
                assert!(!items[0].accepted);
                assert_eq!(items[0].retry_after_ms, Some(250));
            }
            _ => panic!("failed batch must publish an explicit rejection on the Redis output channel"),
        }

        assert!(matches!(owner.checkpoint(false).await?, Checkpoint::Committed));
        let owner_snapshot = owner.room.snapshot(Role::Host, now_ms());
        let owner_player = owner_snapshot
            .round
            .as_ref()
            .unwrap()
            .scores
            .iter()
            .find(|score| score.id == "player-0")
            .unwrap();
        assert_eq!(owner_player.sequence, 1, "only the acknowledged batch may be retained");

        let stored_room = storage::read(&key).await?.unwrap();
        let stored_snapshot = stored_room.snapshot(Role::Host, now_ms());
        assert!(
            stored_snapshot.locked,
            "the canonical locked mutation must be preserved"
        );
        let stored_player = stored_snapshot
            .round
            .as_ref()
            .unwrap()
            .scores
            .iter()
            .find(|score| score.id == "player-0")
            .unwrap();
        assert_eq!(stored_player.sequence, 1, "only the acknowledged batch may checkpoint");

        let _: i64 = redis::default_connection()?.command("DEL").arg(&lease).await?;
        drop(messages);
        Ok(())
    }

    #[tokio::test]
    async fn full_queue_preserves_control_fifo_and_rejects_overflow_input() {
        let (sender, mut receiver) = mpsc::channel(1);
        sender
            .send(Command::Input {
                admission: "a".into(),
                sequence: 1,
                value: 0,
            })
            .await
            .unwrap();
        // Queue full: a control must wait (backpressure), an input must overflow immediately.
        let control_sender = sender.clone();
        let control = tokio::spawn(async move { enqueue(&control_sender, Command::Control).await });
        tokio::task::yield_now().await;
        assert!(
            !control.is_finished(),
            "control waits behind the full queue instead of dropping"
        );
        match enqueue(
            &sender,
            Command::Input {
                admission: "b".into(),
                sequence: 2,
                value: 0,
            },
        )
        .await
        {
            Err(EnqueueError::Overflow { admission, sequence }) => {
                assert_eq!(admission, "b");
                assert_eq!(sequence, 2);
            }
            _ => panic!("overflow input must fail fast on a full queue"),
        }
        assert!(matches!(
            receiver.recv().await,
            Some(Command::Input { sequence: 1, .. })
        ));
        assert!(matches!(control.await.unwrap(), Ok(())), "control enqueues after drain");
        assert!(matches!(receiver.recv().await, Some(Command::Control)));
        // A later input cannot overtake the queued control.
        enqueue(
            &sender,
            Command::Input {
                admission: "b".into(),
                sequence: 3,
                value: 0,
            },
        )
        .await
        .unwrap();
        assert!(matches!(
            receiver.recv().await,
            Some(Command::Input { sequence: 3, .. })
        ));
    }

    #[laravel::test(app = crate::testing::create_without_database)]
    async fn stalled_hub_identity_and_recovery_classification_use_the_actual_hub() -> laravel::Result<()> {
        fn subscription(hub: &Arc<Hub>) -> Subscription {
            Subscription {
                latest: hub.latest.subscribe(),
                signals: hub.signals.clone(),
                _hub: hub.clone(),
            }
        }

        let storage_key = storage::key("TEST")?;
        let generation = str::uuid7().to_string();
        let (live, created) = hub_for(&storage_key, "TEST", "round-stall", &generation);
        assert!(created);
        let live_subscription = subscription(&live);
        let (same, created) = hub_for(&storage_key, "TEST", "round-stall", &generation);
        assert!(!created);
        assert!(Arc::ptr_eq(&live, &same));
        let same_subscription = subscription(&same);
        assert!(live_subscription.is_same_hub(&same_subscription));
        assert!(!live_subscription.is_closed());
        assert!(!live_subscription.recovery_requires_close(Some(&same_subscription)));
        assert!(live_subscription.recovery_requires_close(None));

        let replacement_storage = format!("{storage_key}:replacement");
        let (replacement, created) = hub_for(&replacement_storage, "TEST", "round-stall", &generation);
        assert!(created);
        let replacement_subscription = subscription(&replacement);
        assert!(!live_subscription.is_same_hub(&replacement_subscription));
        assert!(
            live_subscription.recovery_requires_close(Some(&replacement_subscription)),
            "a different replacement hub must close the stalled socket"
        );
        unregister(&replacement_storage, "round-stall", &generation, &replacement);
        assert!(replacement_subscription.is_closed());
        assert!(live_subscription.recovery_requires_close(Some(&replacement_subscription)));

        unregister(&storage_key, "round-stall", &generation, &live);
        assert!(
            live_subscription.is_closed(),
            "unregister closes the hub even while subscription senders and receivers remain held"
        );
        assert!(live_subscription.recovery_requires_close(Some(&same_subscription)));

        let (fresh, created) = hub_for(&storage_key, "TEST", "round-stall", &generation);
        assert!(created);
        assert!(!Arc::ptr_eq(&live, &fresh));
        let fresh_subscription = subscription(&fresh);
        assert!(!live_subscription.is_same_hub(&fresh_subscription));
        assert!(live_subscription.recovery_requires_close(Some(&fresh_subscription)));
        unregister(&storage_key, "round-stall", &generation, &fresh);
        Ok(())
    }

    #[laravel::test(app = crate::testing::create_without_database)]
    async fn overflow_rejection_refreshes_once_from_canonical_and_never_queues_input() -> laravel::Result<()> {
        let (room, _) = room_with_round("pulse-dash", 2, 3_200, 120);
        let key = storage::key("TEST")?;
        assert!(storage::create(&key, &room).await?);
        let generation = room.instance().to_owned();
        let lease = storage::lease_key("TEST", "round-test")?;
        let owner_token = token();
        assert!(storage::acquire_lease(&lease, &owner_token, LEASE_TTL_MS).await?);
        let mut messages = redis::default_connection()?
            .subscribe(storage::output_channel("TEST", "round-test")?)
            .await?;

        let hub = Hub::new();
        let stored = storage::version(&key).await?.unwrap();
        hub.expected_rev.store(stored.rev, Ordering::SeqCst);
        storage::change_from(&key, None, |room, _at| {
            room.set_locked(true);
            Ok(storage::Change::Save(()))
        })
        .await?;
        assert_ne!(storage::version(&key).await?.unwrap().rev, stored.rev);

        let (sender, mut receiver) = mpsc::channel(1);
        enqueue(
            &sender,
            Command::Input {
                admission: "player-0".into(),
                sequence: 1,
                value: 0,
            },
        )
        .await
        .unwrap();
        match enqueue(
            &sender,
            Command::Input {
                admission: "player-0".into(),
                sequence: 77,
                value: 0,
            },
        )
        .await
        {
            Err(EnqueueError::Overflow { admission, sequence }) => {
                assert_eq!(admission, "player-0");
                assert_eq!(sequence, 77);
            }
            _ => panic!("input on a full queue must overflow to the rejection helper"),
        }

        publish_overflow_rejection(&hub, "TEST", "round-test", &generation, &owner_token, "player-0", 77).await?;
        assert_eq!(
            hub.expected_rev.load(Ordering::SeqCst),
            stored.rev,
            "the inbox retry must not advance the owner's cached revision"
        );
        let received = tokio::time::timeout(Duration::from_secs(2), messages.next())
            .await
            .expect("overflow rejection")
            .expect("redis message");
        let received: serde_json::Value = received.json()?;
        assert_eq!(received["t"], "acks");
        assert_eq!(received["epoch"].as_str(), Some(owner_token.as_str()));
        assert_eq!(received["items"][0]["admission"].as_str(), Some("player-0"));
        assert_eq!(received["items"][0]["sequence"].as_u64(), Some(77));
        assert_eq!(received["items"][0]["accepted"].as_bool(), Some(false));
        assert_eq!(received["items"][0]["retry_after_ms"].as_u64(), Some(100));
        match receiver.recv().await {
            Some(Command::Input {
                admission, sequence, ..
            }) => {
                assert_eq!(admission, "player-0");
                assert_eq!(sequence, 1);
            }
            _ => panic!("queued input changed while rejecting overflow"),
        }
        assert!(matches!(receiver.try_recv(), Err(mpsc::error::TryRecvError::Empty)));

        let wrong_generation = str::uuid7().to_string();
        assert!(
            publish_overflow_rejection(
                &hub,
                "TEST",
                "round-test",
                &wrong_generation,
                &owner_token,
                "player-0",
                78
            )
            .await
            .is_err(),
            "generation loss must fail instead of sending a rejection"
        );
        publish_overflow_rejection(&hub, "TEST", "round-test", &generation, &owner_token, "player-0", 79).await?;
        let received = tokio::time::timeout(Duration::from_secs(2), messages.next())
            .await
            .expect("next overflow rejection")
            .expect("redis message");
        let received: serde_json::Value = received.json()?;
        assert_eq!(received["items"][0]["sequence"].as_u64(), Some(79));

        let _: i64 = redis::default_connection()?.command("DEL").arg(&lease).await?;
        assert!(
            publish_overflow_rejection(&hub, "TEST", "round-test", &generation, &owner_token, "player-0", 80)
                .await
                .is_err(),
            "a missing lease must fail instead of sending a rejection"
        );
        assert!(storage::acquire_lease(&lease, &owner_token, LEASE_TTL_MS).await?);
        publish_overflow_rejection(&hub, "TEST", "round-test", &generation, &owner_token, "player-0", 81).await?;
        let received = tokio::time::timeout(Duration::from_secs(2), messages.next())
            .await
            .expect("overflow rejection after lease loss")
            .expect("redis message");
        let received: serde_json::Value = received.json()?;
        assert_eq!(received["items"][0]["sequence"].as_u64(), Some(81));
        assert_eq!(received["items"][0]["accepted"].as_bool(), Some(false));

        let _: i64 = redis::default_connection()?.command("DEL").arg(&lease).await?;
        drop(messages);
        Ok(())
    }

    #[laravel::test(app = crate::testing::create_without_database)]
    async fn overflow_rejection_fails_without_ack_when_canonical_session_disallows_round() -> laravel::Result<()> {
        let (room, _) = room_with_round("pulse-dash", 2, 20_000, 120);
        let key = storage::key("TEST")?;
        assert!(storage::create(&key, &room).await?);
        let generation = room.instance().to_owned();
        let lease = storage::lease_key("TEST", "round-test")?;
        let owner_token = token();
        assert!(storage::acquire_lease(&lease, &owner_token, LEASE_TTL_MS).await?);
        let mut messages = redis::default_connection()?
            .subscribe(storage::output_channel("TEST", "round-test")?)
            .await?;

        let hub = Hub::new();
        let initial = storage::version(&key).await?.unwrap();
        hub.expected_rev.store(initial.rev, Ordering::SeqCst);
        storage::change_from(&key, None, |room, at| {
            room.start_round("pulse-dash", "round-other".into(), at, 1)
                .map_err(|_| laravel::abort(409))?;
            Ok(storage::Change::Save(()))
        })
        .await?;
        let stored = storage::version(&key).await?.unwrap();
        assert_eq!(stored.generation, generation);
        assert_ne!(stored.rev, initial.rev);
        assert!(!stored.room.session_allows("round-test"));

        let (sender, mut receiver) = mpsc::channel(1);
        enqueue(
            &sender,
            Command::Input {
                admission: "player-0".into(),
                sequence: 1,
                value: 0,
            },
        )
        .await
        .unwrap();
        match enqueue(
            &sender,
            Command::Input {
                admission: "player-0".into(),
                sequence: 87,
                value: 0,
            },
        )
        .await
        {
            Err(EnqueueError::Overflow { admission, sequence }) => {
                assert_eq!(admission, "player-0");
                assert_eq!(sequence, 87);
            }
            _ => panic!("input on a full queue must overflow to the rejection helper"),
        }

        assert!(
            publish_overflow_rejection(&hub, "TEST", "round-test", &generation, &owner_token, "player-0", 87)
                .await
                .is_err(),
            "a canonical session that disallows the round must fail the rejection"
        );
        match receiver.recv().await {
            Some(Command::Input {
                admission, sequence, ..
            }) => {
                assert_eq!(admission, "player-0");
                assert_eq!(sequence, 1);
            }
            _ => panic!("queued input changed while rejecting overflow"),
        }
        assert!(matches!(receiver.try_recv(), Err(mpsc::error::TryRecvError::Empty)));

        storage::change_from(&key, None, |room, at| {
            room.start_round("pulse-dash", "round-test".into(), at + 60_000, 1)
                .map_err(|_| laravel::abort(409))?;
            Ok(storage::Change::Save(()))
        })
        .await?;
        assert!(storage::version(&key).await?.unwrap().room.session_allows("round-test"));
        publish_overflow_rejection(&hub, "TEST", "round-test", &generation, &owner_token, "player-0", 88).await?;
        let received = tokio::time::timeout(Duration::from_secs(2), messages.next())
            .await
            .expect("overflow rejection after session restoration")
            .expect("redis message");
        let received: serde_json::Value = received.json()?;
        assert_eq!(received["items"][0]["sequence"].as_u64(), Some(88));
        assert_eq!(received["items"][0]["accepted"].as_bool(), Some(false));

        let _: i64 = redis::default_connection()?.command("DEL").arg(&lease).await?;
        drop(messages);
        Ok(())
    }

    #[laravel::test(app = crate::testing::create_without_database)]
    async fn playlist_round_actor_starts_ready_and_accepts_inputs() -> laravel::Result<()> {
        let now = now_ms();
        let mut room = Room::new("TEST".into(), str::uuid7().to_string(), &token(), now / 1_000 + 120);
        for index in 0..2 {
            room.join(
                format!("player-{index}"),
                format!("PAIR{index:02}"),
                &token(),
                crate::features::rooms::state::AdmissionKind::Player,
                now,
            )
            .unwrap();
            room.approve(&format!("player-{index}"), now).unwrap();
        }
        room.start_playlist(
            &crate::features::rooms::director::PlaylistOptions {
                minutes: 1,
                break_seconds: 5,
                games: "fast-tap".into(),
            },
            "playlist".into(),
            now,
            7,
        )
        .unwrap();
        let round = room.realtime_round_at(now).unwrap();
        assert!(round.id.ends_with("-0"));
        let key = storage::key("TEST")?;
        assert!(storage::create(&key, &room).await?);
        let mut canonical: Room = serde_json::from_value(serde_json::to_value(&room)?)?;
        assert!(canonical.adopt_round(&room, &round.id), "playlist round adopt");
        let generation = room.instance().to_owned();
        let subscription = ensure("TEST", &round.id).await?.expect("playlist actor hub");
        let mut signals = subscription.signals.subscribe();
        let wait = (round.starts_at - now_ms()).max(0) as u64 + 150;
        tokio::time::sleep(Duration::from_millis(wait)).await;
        publish_input("TEST", &round.id, &generation, "player-0", 1, 0).await?;
        let accepted = wait_signal(&mut signals, |signal| match signal {
            Signal::Ack {
                admission,
                sequence: 1,
                accepted,
                ..
            } if admission == "player-0" => Some(*accepted),
            _ => None,
        })
        .await;
        assert!(accepted);
        let _: i64 = redis::default_connection()?
            .command("DEL")
            .arg(storage::lease_key("TEST", &round.id)?)
            .await?;
        Ok(())
    }

    #[laravel::test(app = crate::testing::create_without_database)]
    async fn checkpoint_merges_membership_and_refuses_a_replaced_or_closed_round() -> laravel::Result<()> {
        let (mut actor, _) = room_with_round("pulse-dash", 2, 3_200, 120);
        let mut canonical: Room = serde_json::from_value(serde_json::to_value(&actor)?)?;
        canonical
            .join(
                "late".into(),
                "LATE01".into(),
                &token(),
                crate::features::rooms::state::AdmissionKind::Player,
                0,
            )
            .unwrap();
        canonical.approve("late", 0).unwrap();
        assert!(canonical.adopt_round(&actor, "round-test"));
        let members = canonical.snapshot(Role::Host, 0).players.len();
        assert_eq!(members, 3, "checkpoint must not overwrite concurrent admission");

        actor.set_locked(true);
        assert!(canonical.adopt_round(&actor, "round-test"));
        assert!(!canonical.snapshot(Role::Host, 0).locked);
        assert!(!canonical.adopt_round(&actor, "other-round"));
        Ok(())
    }

    #[laravel::test(app = crate::testing::create_without_database)]
    async fn no_input_realtime_round_is_deterministic_and_hidden_until_finalized() -> laravel::Result<()> {
        let now = now_ms();
        let mut room = Room::new("TEST".into(), str::uuid7().to_string(), &token(), now / 1_000 + 120);
        for index in 0..2 {
            room.join(
                format!("player-{index}"),
                format!("PAIR{index:02}"),
                &token(),
                crate::features::rooms::state::AdmissionKind::Player,
                now,
            )
            .unwrap();
            room.approve(&format!("player-{index}"), now).unwrap();
        }
        room.start_round("pulse-dash", "round-test".into(), now - 500, 1)
            .unwrap();
        let ends_at = room.realtime_round_at(now).unwrap().ends_at;
        let completed = room.completed_results(Role::Host, ends_at).unwrap();
        assert_eq!(completed.len(), 1);
        let json = serde_json::to_value(&completed[0]).unwrap();
        assert_eq!(json["outcome"]["scores"][0]["score"], 0);
        assert_eq!(json["outcome"]["scores"][1]["score"], 0);
        let hidden = room.snapshot_filtered(Role::Host, ends_at, None);
        assert!(hidden.completed_round.is_none());
        let allow = room.completion_round(ends_at).unwrap();
        let visible = room.snapshot_filtered(Role::Host, ends_at, Some(&allow));
        assert!(visible.completed_round.is_some());
        Ok(())
    }

    #[laravel::test(app = crate::testing::create_without_database)]
    async fn terminal_actor_flush_scores_exact_fast_tap_taps_and_records_completion() -> laravel::Result<()> {
        let (room, _) = room_with_round("fast-tap", 2, 12_550, 120);
        let key = storage::key("TEST")?;
        assert!(storage::create(&key, &room).await?);
        let generation = room.instance().to_owned();
        let subscription = ensure("TEST", "round-test").await?.expect("actor hub");
        let mut signals = subscription.signals.subscribe();
        let latest = subscription.latest;
        publish_input("TEST", "round-test", &generation, "player-0", 1, 0).await?;
        let accepted = wait_signal(&mut signals, |signal| match signal {
            Signal::Ack {
                admission,
                sequence: 1,
                accepted,
                ..
            } if admission == "player-0" => Some(*accepted),
            _ => None,
        })
        .await;
        assert!(accepted);
        wait_signal(&mut signals, |signal| matches!(signal, Signal::End).then_some(())).await;
        let end = latest.borrow().as_ref().map(Arc::clone).expect("terminal snapshot");
        assert!(storage::finalized("TEST", "round-test").await?);
        let terminal = storage::read(&key).await?.unwrap();
        let result = terminal.completed_results(Role::Host, now_ms()).unwrap();
        assert_eq!(result.len(), 1);
        let json = serde_json::to_value(&result[0]).unwrap();
        let scores = json["outcome"]["scores"].as_array().unwrap();
        assert_eq!(scores[0]["score"], 1);
        assert_eq!(scores[1]["score"], 0);
        assert_eq!(
            serde_json::to_value(end.snapshot(Role::Host, now_ms())).unwrap()["completed_round"],
            json
        );
        Ok(())
    }
}
