use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use laravel::str;
use laravel::stream::StreamExt;
use laravel::{redis, task};
use serde::{Deserialize, Serialize};
use tokio::sync::{broadcast, mpsc, Notify};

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
            Self::Revoked | Self::RoomClosed | Self::RoundSuperseded => 4403,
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
#[serde(tag = "t", rename_all = "lowercase", deny_unknown_fields)]
enum RelayOut {
    Frame {
        epoch: String,
        room: Room,
    },
    Ack {
        epoch: String,
        admission: String,
        sequence: u32,
        accepted: bool,
        retry_after_ms: Option<u32>,
    },
    End {
        epoch: String,
        room: Room,
    },
    Close {
        epoch: String,
        reason: CloseReason,
    },
}

/// What a socket task receives after its process accepted the current owner epoch.
#[derive(Clone)]
pub(super) enum OutEvent {
    Frame(Arc<Room>),
    Ack {
        admission: String,
        sequence: u32,
        accepted: bool,
        retry_after_ms: Option<u32>,
    },
    End(Arc<Room>),
    Close(CloseReason),
}

enum Command {
    Input {
        admission: String,
        sequence: u32,
        value: u32,
    },
    Control,
}

struct Hub {
    tx: broadcast::Sender<OutEvent>,
    owner: AtomicBool,
    closed: AtomicBool,
    ready: AtomicBool,
    ready_notify: Notify,
    expected_rev: AtomicU64,
    inputs: Mutex<Option<mpsc::Sender<Command>>>,
    last_used: Mutex<Instant>,
}

impl Hub {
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

    fn mark_ready(&self) {
        self.ready.store(true, Ordering::SeqCst);
        self.ready_notify.notify_one();
    }

    async fn wait_ready(&self) {
        if self.ready.load(Ordering::SeqCst) {
            return;
        }
        let _ = tokio::time::timeout(READY_TIMEOUT, self.ready_notify.notified()).await;
    }
}

type HubKey = (String, String);

fn hubs() -> &'static Mutex<HashMap<HubKey, Arc<Hub>>> {
    static HUBS: OnceLock<Mutex<HashMap<HubKey, Arc<Hub>>>> = OnceLock::new();
    HUBS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn hub_for(code: &str, round: &str, generation: &str) -> (Arc<Hub>, bool) {
    let key = (code.to_owned(), round.to_owned());
    let mut hubs = hubs().lock().unwrap_or_else(|error| error.into_inner());
    if let Some(hub) = hubs.get(&key) {
        hub.touch();
        return (hub.clone(), false);
    }
    let (tx, _) = broadcast::channel(BROADCAST_CAPACITY);
    let hub = Arc::new(Hub {
        tx,
        owner: AtomicBool::new(false),
        closed: AtomicBool::new(false),
        ready: AtomicBool::new(false),
        ready_notify: Notify::new(),
        expected_rev: AtomicU64::new(0),
        inputs: Mutex::new(None),
        last_used: Mutex::new(Instant::now()),
    });
    hubs.insert(key, hub.clone());
    let code = code.to_owned();
    let round = round.to_owned();
    let generation = generation.to_owned();
    task::spawn(run_relay(hub.clone(), code, round, generation));
    (hub, true)
}

fn unregister(code: &str, round: &str, hub: &Arc<Hub>) {
    hub.closed.store(true, Ordering::SeqCst);
    let mut hubs = hubs().lock().unwrap_or_else(|error| error.into_inner());
    let key = (code.to_owned(), round.to_owned());
    if hubs.get(&key).is_some_and(|current| Arc::ptr_eq(current, hub)) {
        hubs.remove(&key);
    }
}

pub(super) fn subscribe(code: &str, round: &str) -> Option<broadcast::Receiver<OutEvent>> {
    let hubs = hubs().lock().unwrap_or_else(|error| error.into_inner());
    hubs.get(&(code.to_owned(), round.to_owned())).map(|hub| {
        hub.touch();
        hub.tx.subscribe()
    })
}

/// Index every not-yet-ended realtime round in the room so the process sweep can start and
/// finish it even when no socket is connected.
pub(super) async fn index_room(code: &str, room: &Room, now: i64) -> laravel::Result<()> {
    let entries: Vec<_> = room
        .realtime_schedule(now)
        .into_iter()
        .map(|(round, starts_at)| (format!("{code}:{round}"), starts_at))
        .collect();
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
    if let Ok(connection) = redis::default_connection() {
        if let Err(error) = connection.publish(&channel, message).await {
            laravel::report(error);
        }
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

/// Ensure an owner (or at least a subscriber) exists for the current realtime round. Returns the
/// hub receiver once the local owner has subscribed to its input channel.
pub(super) async fn ensure(code: &str, round: &str) -> laravel::Result<Option<broadcast::Receiver<OutEvent>>> {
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
    if !realtime_party(view.game) {
        storage::remove_index(&member).await?;
        return Ok(None);
    }
    if storage::finalized(code, round).await? {
        storage::remove_index(&member).await?;
        return Ok(None);
    }
    let generation = room.instance().to_owned();
    let (hub, _) = hub_for(code, round, &generation);
    if hub.owner.load(Ordering::SeqCst) {
        hub.wait_ready().await;
        return Ok(subscribe(code, round));
    }

    let lease = storage::lease_key(code, round)?;
    let token = str::random(48);
    if !storage::acquire_lease(&lease, &token, LEASE_TTL_MS).await? {
        return Ok(subscribe(code, round));
    }
    storage::remove_index(&member).await?;
    hub.owner.store(true, Ordering::SeqCst);
    hub.closed.store(false, Ordering::SeqCst);
    hub.ready.store(false, Ordering::SeqCst);
    hub.touch();
    let mut seed = room;
    seed.raise_revision(storage::published_revision(code, round).await?.saturating_add(1));
    task::spawn(run_owner(
        hub.clone(),
        key,
        code.to_owned(),
        round.to_owned(),
        generation,
        token,
        seed,
        view.ends_at,
    ));
    hub.wait_ready().await;
    Ok(subscribe(code, round))
}

async fn run_relay(hub: Arc<Hub>, code: String, round: String, generation: String) {
    if let Err(error) = relay_loop(hub.clone(), &code, &round, &generation).await {
        laravel::report(error);
    }
    unregister(&code, &round, &hub);
}

async fn relay_loop(hub: Arc<Hub>, code: &str, round: &str, generation: &str) -> laravel::Result<()> {
    let channel = storage::output_channel(code, round)?;
    let _ = generation;
    let mut messages = redis::default_connection()?.subscribe(channel).await?;
    let mut last_revision = 0u64;
    loop {
        let message = tokio::select! {
            message = messages.next() => message,
            _ = task::sleep(Duration::from_secs(1)) => {
                if hub.closed.load(Ordering::SeqCst)
                    || (!hub.owner.load(Ordering::SeqCst) && hub.tx.receiver_count() == 0 && hub.idle())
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
        let (event, terminal) = match message {
            RelayOut::Frame { room, .. } => {
                if room.revision() < last_revision {
                    continue;
                }
                last_revision = room.revision();
                (OutEvent::Frame(Arc::new(room)), false)
            }
            RelayOut::Ack {
                admission,
                sequence,
                accepted,
                retry_after_ms,
                ..
            } => (
                OutEvent::Ack {
                    admission,
                    sequence,
                    accepted,
                    retry_after_ms,
                },
                false,
            ),
            RelayOut::End { room, .. } => {
                if room.revision() < last_revision {
                    continue;
                }
                last_revision = room.revision();
                (OutEvent::End(Arc::new(room)), true)
            }
            RelayOut::Close { reason, .. } => (OutEvent::Close(reason), true),
        };
        hub.touch();
        let _ = hub.tx.send(event);
        if terminal {
            return Ok(());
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
}

impl Owner {
    fn member(&self) -> String {
        format!("{}:{}", self.code, self.round)
    }

    async fn publish(&self, message: &RelayOut, revision: Option<u64>) -> laravel::Result<storage::Publish> {
        let payload = serde_json::to_string(message)?;
        storage::publish_fenced(
            &self.code,
            &self.round,
            &self.token,
            self.expected_rev,
            &payload,
            revision,
        )
        .await
    }

    async fn publish_frame(&self) -> laravel::Result<storage::Publish> {
        self.publish(
            &RelayOut::Frame {
                epoch: self.token.clone(),
                room: self.room.clone()?,
            },
            Some(self.room.revision()),
        )
        .await
    }

    async fn publish_end(&self) -> laravel::Result<storage::Publish> {
        self.publish(
            &RelayOut::End {
                epoch: self.token.clone(),
                room: self.room.clone()?,
            },
            Some(self.room.revision()),
        )
        .await
    }

    async fn publish_close(&self, reason: CloseReason) {
        let message = RelayOut::Close {
            epoch: self.token.clone(),
            reason,
        };
        if let Err(error) = self.publish(&message, None).await {
            laravel::report(error);
        }
    }

    async fn ack(&self, admission: &str, sequence: u32, accepted: bool, retry_after_ms: Option<u32>) {
        let message = RelayOut::Ack {
            epoch: self.token.clone(),
            admission: admission.to_owned(),
            sequence,
            accepted,
            retry_after_ms,
        };
        if let Err(error) = self.publish(&message, None).await {
            laravel::report(error);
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
            self.ack(admission, sequence, false, None).await;
            return;
        }
        if self.rate_limited(admission, at) {
            self.ack(admission, sequence, false, Some(250)).await;
            return;
        }
        let accepted = self.room.input_from(admission, &self.round, sequence, value, at);
        self.ack(admission, sequence, accepted, None).await;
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
                storage::fenced_finalize(
                    &self.key,
                    &lease,
                    stored.rev,
                    &self.generation,
                    &self.token,
                    &merged,
                    &self.code,
                    &self.round,
                    &self.member(),
                )
                .await?
            } else {
                storage::fenced_replace(
                    &self.key,
                    &lease,
                    stored.rev,
                    &self.generation,
                    &self.token,
                    &merged,
                )
                .await?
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

async fn run_owner(
    hub: Arc<Hub>,
    key: String,
    code: String,
    round: String,
    generation: String,
    token: String,
    room: Room,
    ends_at: i64,
) {
    let mut owner = Owner {
        hub: hub.clone(),
        key,
        code: code.clone(),
        round: round.clone(),
        generation,
        token,
        ends_at,
        room,
        expected_rev: 0,
        rate: HashMap::new(),
    };
    if let Err(error) = owner_loop(&mut owner).await {
        laravel::report(error);
        owner.publish_close(CloseReason::LeaseLost).await;
    }
    hub.owner.store(false, Ordering::SeqCst);
    *hub.inputs.lock().unwrap_or_else(|error| error.into_inner()) = None;
    if let Ok(lease) = storage::lease_key(&owner.code, &owner.round) {
        let _ = storage::release_lease(&lease, &owner.token).await;
    }
    unregister(&owner.code, &owner.round, &hub);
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

    let (tx, mut commands) = mpsc::channel(INPUT_QUEUE);
    *owner.hub.inputs.lock().unwrap_or_else(|error| error.into_inner()) = Some(tx.clone());
    {
        let hub = owner.hub.clone();
        let code = owner.code.clone();
        let round = owner.round.clone();
        let generation = owner.generation.clone();
        let token = owner.token.clone();
        task::spawn(async move { inbox(hub, code, round, generation, token).await });
    }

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

    loop {
        tokio::select! {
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
            Some(command) = commands.recv() => match command {
                Command::Input { admission, sequence, value } => owner.input(&admission, sequence, value).await,
                Command::Control => match owner.checkpoint(false).await? {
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
                },
            },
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
            _ = renew.tick() => {
                let lease = storage::lease_key(&owner.code, &owner.round)?;
                if !storage::renew_lease(&lease, &owner.token, LEASE_TTL_MS).await? {
                    owner.publish_close(CloseReason::LeaseLost).await;
                    return Ok(());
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
    if !matches!(owner.publish_end().await?, storage::Publish::Sent) {
        owner.publish_close(CloseReason::LeaseLost).await;
    }
    Ok(())
}

async fn inbox(
    hub: Arc<Hub>,
    code: String,
    round: String,
    generation: String,
    token: String,
) {
    let channel = match storage::input_channel(&code, &round) {
        Ok(channel) => channel,
        Err(error) => {
            laravel::report(error);
            return;
        }
    };
    let connection = match redis::default_connection() {
        Ok(connection) => connection,
        Err(error) => {
            laravel::report(error);
            return;
        }
    };
    let mut messages = match connection.subscribe(channel).await {
        Ok(messages) => messages,
        Err(error) => {
            laravel::report(error);
            return;
        }
    };
    hub.mark_ready();
    while let Some(message) = messages.next().await {
        if hub.closed.load(Ordering::SeqCst) {
            return;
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
        let sender = hub
            .inputs
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .clone();
        let Some(sender) = sender else {
            return;
        };
        if let Err(error) = sender.try_send(command) {
            if let mpsc::error::TrySendError::Full(Command::Input {
                admission, sequence, ..
            }) = error
            {
                let message = serde_json::json!({
                    "t": "ack",
                    "epoch": token,
                    "admission": admission,
                    "sequence": sequence,
                    "accepted": false,
                    "retry_after_ms": 100,
                })
                .to_string();
                let expected = hub.expected_rev.load(Ordering::SeqCst);
                let _ = storage::publish_fenced(&code, &round, &token, expected, &message, None).await;
            }
        }
    }
}

/// Start due realtime-round actors and reconcile live rooms after an owner process was lost.
/// Called by the application tick and directly by tests.
pub async fn sweep() -> laravel::Result<()> {
    let sequence = SWEEPS.fetch_add(1, Ordering::Relaxed);
    for member in storage::due_rounds(INDEX_BATCH).await? {
        let Some((code, round)) = member.split_once(':') else {
            continue;
        };
        if let Err(error) = ensure(code, round).await {
            laravel::report(error);
        }
    }
    if sequence.is_multiple_of(RECONCILE_EVERY) {
        reconcile().await?;
    }
    Ok(())
}

async fn reconcile() -> laravel::Result<()> {
    for key in storage::live_room_keys(LIVE_ROOM_SCAN).await? {
        let Some(code) = key.rsplit(':').next() else {
            continue;
        };
        let Some(room) = storage::read(&key).await? else {
            continue;
        };
        let at = now_ms();
        index_room(code, &room, at).await?;
        for (round, starts_at) in room.realtime_schedule(at) {
            if starts_at <= at && let Err(error) = ensure(code, &round).await {
                laravel::report(error);
            }
        }
    }
    Ok(())
}

impl Room {
    fn clone(&self) -> laravel::Result<Self> {
        Ok(serde_json::from_value(serde_json::to_value(self)?)?)
    }
}
