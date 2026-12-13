use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use laravel::str;
use laravel::stream::StreamExt;
use laravel::{redis, task};
use serde::{Deserialize, Serialize};
use tokio::sync::{broadcast, mpsc};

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
const BACKFILL_EVERY: u64 = 10;
const INDEX_BATCH: u32 = 64;
const ROOM_SCAN: u32 = 512;

static SWEEPS: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
pub(super) enum CloseReason {
    Revoked,
    LeaseLost,
    RoomClosed,
    RoundSuperseded,
}

impl CloseReason {
    fn code(self) -> u16 {
        match self {
            Self::LeaseLost => 1012,
            Self::Revoked | Self::RoomClosed | Self::RoundSuperseded => 4403,
        }
    }

    fn message(self) -> &'static str {
        match self {
            Self::Revoked => "admission revoked",
            Self::LeaseLost => "realtime owner restarted",
            Self::RoomClosed => "room closed",
            Self::RoundSuperseded => "round ended",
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

impl RelayOut {
    fn epoch(&self) -> &str {
        match self {
            Self::Frame { epoch, .. } | Self::Ack { epoch, .. } | Self::End { epoch, .. } | Self::Close { epoch, .. } => {
                epoch
            }
        }
    }
}

/// What a socket task receives after its process accepted the current owner epoch.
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
    hub.closed.store(true);
    let mut hubs = hubs().lock().unwrap_or_else(|error| error.into_inner());
    if hubs
        .get(&(code.to_owned(), round.to_owned()))
        .is_some_and(|current| Arc::ptr_eq(current, hub))
    {
        hubs.remove(&(code.to_owned(), round.to_owned()));
    }
}

pub(super) fn subscribe(code: &str, round: &str) -> Option<broadcast::Receiver<OutEvent>> {
    let hubs = hubs().lock().unwrap_or_else(|error| error.into_inner());
    hubs.get(&(code.to_owned(), round.to_owned())).map(|hub| {
        hub.touch();
        hub.tx.subscribe()
    })
}

/// Index every realtime round the host just started so the cross-process sweep can run and
/// finish it even when no socket is connected.
pub(super) async fn index_room(code: &str, room: &Room, now: i64) -> laravel::Result<()> {
    let entries: Vec<_> = room
        .realtime_schedule(now)
        .into_iter()
        .map(|(round, starts_at)| (format!("{code}:{round}"), starts_at))
        .collect();
    storage::index_rounds(&entries).await
}

/// Wake any owner for this room generation after a lifecycle mutation.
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

/// Ensure an owner (or at least a subscriber) exists for the current realtime round.
pub(super) async fn ensure(code: &str, round: &str) -> laravel::Result<()> {
    let key = storage::key(code)?;
    if !storage::valid_round(round) {
        return Err(laravel::abort(404));
    }
    let room = storage::read(&key).await?.ok_or_else(|| laravel::abort(404))?;
    let at = now_ms();
    let Some(view) = room.round_view_by_id(round, at) else {
        return Ok(());
    };
    if !realtime_party(view.game) {
        return Ok(());
    }
    let member = format!("{code}:{round}");
    if storage::finalized(code, round).await? {
        storage::remove_index(&member).await?;
        return Ok(());
    }
    let generation = room.instance().to_owned();
    let (hub, created) = hub_for(code, round, &generation);
    if hub.owner.load(Ordering::SeqCst) {
        return Ok(());
    }

    let lease = storage::lease_key(code, round)?;
    let token = str::random(48);
    if !storage::acquire_lease(&lease, &token, LEASE_TTL_MS).await? {
        return Ok(());
    }
    hub.owner.store(true, Ordering::SeqCst);
    hub.touch();
    if created {
        hub.closed.store(false, Ordering::SeqCst);
    }
    task::spawn(run_owner(
        hub,
        key,
        code.to_owned(),
        round.to_owned(),
        generation,
        token,
        room,
        view.ends_at,
    ));
    Ok(())
}

async fn run_relay(hub: Arc<Hub>, code: String, round: String, generation: String) {
    let result = relay_loop(hub.clone(), &code, &round, &generation).await;
    if let Err(error) = result {
        laravel::report(error);
    }
    unregister(&code, &round, &hub);
}

async fn relay_loop(
    hub: Arc<Hub>,
    code: &str,
    round: &str,
    generation: &str,
) -> laravel::Result<()> {
    let channel = storage::output_channel(code, round)?;
    let mut messages = redis::default_connection()?.subscribe(channel).await?;
    let mut epoch: Option<String> = None;
    log_epoch(hub.tx.receiver_count(), round);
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
        if message.epoch() != epoch.as_deref().unwrap_or_default() {
            // A new owner may only replace the accepted epoch while it holds the shared lease.
            match storage::lease_holder(code, round).await {
                Ok(Some(holder)) if holder == message.epoch() => {
                    epoch = Some(message.epoch().to_owned());
                }
                _ => continue,
            }
        }
        let event = match message {
            RelayOut::Frame { room, .. } => OutEvent::Frame(Arc::new(room)),
            RelayOut::Ack {
                admission,
                sequence,
                accepted,
                retry_after_ms,
                ..
            } => OutEvent::Ack {
                admission,
                sequence,
                accepted,
                retry_after_ms,
            },
            RelayOut::End { room, .. } => OutEvent::End(Arc::new(room)),
            RelayOut::Close { reason, .. } => OutEvent::Close(reason),
        };
        let is_close = matches!(event, OutEvent::Close(_) | OutEvent::End(_));
        hub.touch();
        let _ = hub.tx.send(event);
        if is_close {
            return Ok(());
        }
        let _ = generation;
    }
}

fn log_epoch(_receivers: usize, _round: &str) {}

struct Owner {
    hub: Arc<Hub>,
    key: String,
    code: String,
    round: String,
    generation: String,
    token: String,
    ends_at: i64,
    room: Room,
    storage_rev: u64,
    rate: HashMap<String, (i64, u32)>,
}

impl Owner {
    fn member(&self) -> String {
        format!("{}:{}", self.code, self.round)
    }

    fn epoch(&self) -> &str {
        &self.token
    }

    async fn publish(&self, message: RelayOut) -> laravel::Result<()> {
        let channel = storage::output_channel(&self.code, &self.round)?;
        redis::default_connection()?.publish(&channel, message).await?;
        Ok(())
    }

    async fn holds_lease(&self) -> laravel::Result<bool> {
        let lease = storage::lease_key(&self.code, &self.round)?;
        Ok(storage::lease_holder_key(&lease).await?.as_deref() == Some(self.epoch()))
    }

    async fn publish_frame(&mut self) -> laravel::Result<bool> {
        if !self.holds_lease().await? {
            return Ok(false);
        }
        self.publish(RelayOut::Frame {
            epoch: self.token.clone(),
            room: self.room.clone_serialized()?,
        })
        .await?;
        Ok(true)
    }

    async fn ack(&self, admission: &str, sequence: u32, accepted: bool, retry_after_ms: Option<u32>) {
        let message = RelayOut::Ack {
            epoch: self.token.clone(),
            admission: admission.to_owned(),
            sequence,
            accepted,
            retry_after_ms,
        };
        if let Err(error) = self.publish(message).await {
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
        if accepted && !self.holds_lease().await? {
            // The publication above is fenced by the epoch check in the relay. The next
            // scheduled tick observes the lost lease and stops this owner.
        }
    }

    /// Reload canonical state, merge only this actor's round, fence the commit with the lease
    /// token, generation and storage revision, and adopt the refreshed membership.
    async fn checkpoint(&mut self) -> laravel::Result<Checkpoint> {
        for attempt in 0..3u64 {
            let Some(stored) = storage::version(&self.key).await? else {
                return Ok(Checkpoint::Closed);
            };
            if stored.generation != self.generation {
                return Ok(Checkpoint::Closed);
            }
            let mut merged = stored.room;
            if !merged.session_allows(&self.round, now_ms()) {
                return Ok(Checkpoint::Closed);
            }
            if !merged.adopt_round(&self.room, &self.round) {
                return Ok(Checkpoint::Closed);
            }
            if storage::fenced_replace(
                &self.key,
                &storage::lease_key(&self.code, &self.round)?,
                stored.rev,
                &self.generation,
                &self.token,
                &merged,
            )
            .await?
            {
                self.storage_rev = stored.rev + 1;
                self.room = merged;
                return Ok(Checkpoint::Committed);
            }
            task::sleep(Duration::from_millis(1 + attempt.min(4))).await;
        }
        Ok(Checkpoint::Conflict)
    }
}

enum Checkpoint {
    Committed,
    Closed,
    Conflict,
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
        storage_rev: 0,
        rate: HashMap::new(),
    };
    let outcome = owner_loop(&mut owner).await;
    if let Err(error) = outcome {
        laravel::report(error);
        let _ = owner
            .publish(RelayOut::Close {
                epoch: owner.token.clone(),
                reason: CloseReason::LeaseLost,
            })
            .await;
    }
    hub.owner.store(false, Ordering::SeqCst);
    *hub.inputs.lock().unwrap_or_else(|error| error.into_inner()) = None;
    if let Ok(lease) = storage::lease_key(&owner.code, &owner.round) {
        let _ = storage::release_lease(&lease, &owner.token).await;
    }
    unregister(&owner.code, &owner.round, &hub);
}

async fn owner_loop(owner: &mut Owner) -> laravel::Result<()> {
    let (tx, mut commands) = mpsc::channel(INPUT_QUEUE);
    *owner.hub.inputs.lock().unwrap_or_else(|error| error.into_inner()) = Some(tx.clone());
    {
        let hub = owner.hub.clone();
        let code = owner.code.clone();
        let round = owner.round.clone();
        let generation = owner.generation.clone();
        let output = storage::output_channel(&code, &round)?;
        task::spawn(async move { inbox(hub, code, round, generation, output).await });
    }

    match owner.checkpoint().await? {
        Checkpoint::Committed => {}
        Checkpoint::Closed => {
            let _ = owner
                .publish(RelayOut::Close {
                    epoch: owner.token.clone(),
                    reason: CloseReason::RoomClosed,
                })
                .await;
            return Ok(());
        }
        Checkpoint::Conflict => {
            let _ = owner
                .publish(RelayOut::Close {
                    epoch: owner.token.clone(),
                    reason: CloseReason::LeaseLost,
                })
                .await;
            return Ok(());
        }
    }

    if !owner.publish_frame().await? {
        let _ = owner
            .publish(RelayOut::Close {
                epoch: owner.token.clone(),
                reason: CloseReason::LeaseLost,
            })
            .await;
        return Ok(());
    }

    let mut tick = tokio::time::interval(TICK);
    tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    tick.tick().await;
    let mut checkpoint = tokio::time::interval(CHECKPOINT);
    checkpoint.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    checkpoint.tick().await;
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
                if owner.checkpoint.is_some() {
                    // Kept for readability of the select arm below.
                }
                if !owner.publish_frame().await? {
                    let _ = owner.publish(RelayOut::Close {
                        epoch: owner.token.clone(),
                        reason: CloseReason::LeaseLost,
                    }).await;
                    return Ok(());
                }
            }
            Some(command) = commands.recv() => match command {
                Command::Input { admission, sequence, value } => owner.input(&admission, sequence, value).await?,
                Command::Control => {}
            },
            _ = checkpoint.tick() => {
                match owner.checkpoint().await? {
                    Checkpoint::Committed => {}
                    Checkpoint::Closed => {
                        let _ = owner.publish(RelayOut::Close {
                            epoch: owner.token.clone(),
                            reason: CloseReason::RoomClosed,
                        }).await;
                        return Ok(());
                    }
                    Checkpoint::Conflict => {
                        let _ = owner.publish(RelayOut::Close {
                            epoch: owner.token.clone(),
                            reason: CloseReason::LeaseLost,
                        }).await;
                        return Ok(());
                    }
                }
            }
            _ = renew.tick() => {
                let lease = storage::lease_key(&owner.code, &owner.round)?;
                if !storage::renew_lease(&lease, &owner.token, LEASE_TTL_MS).await? {
                    let _ = owner.publish(RelayOut::Close {
                        epoch: owner.token.clone(),
                        reason: CloseReason::LeaseLost,
                    }).await;
                    return Ok(());
                }
            }
        }
    }
}

async fn finish(owner: &mut Owner) -> laravel::Result<()> {
    owner.room.tick(&owner.round, owner.ends_at);
    match owner.checkpoint().await? {
        Checkpoint::Committed => {}
        Checkpoint::Closed => {
            let _ = owner
                .publish(RelayOut::Close {
                    epoch: owner.token.clone(),
                    reason: CloseReason::RoomClosed,
                })
                .await;
            return Ok(());
        }
        Checkpoint::Conflict => {
            let _ = owner
                .publish(RelayOut::Close {
                    epoch: owner.token.clone(),
                    reason: CloseReason::LeaseLost,
                })
                .await;
            return Ok(());
        }
    }
    storage::finalize(&owner.code, &owner.round).await?;
    storage::remove_index(&owner.member()).await?;
    realtime::notify(owner.room.active_channels()).await;
    if owner.holds_lease().await? {
        owner
            .publish(RelayOut::End {
                epoch: owner.token.clone(),
                room: owner.room.clone_serialized()?,
            })
            .await?;
    }
    Ok(())
}

async fn inbox(
    hub: Arc<Hub>,
    code: String,
    round: String,
    generation: String,
    output: String,
) {
    let channel = match storage::input_channel(&code, &round) {
        Ok(channel) => channel,
        Err(error) => {
            laravel::report(error);
            return;
        }
    };
    let mut messages = match redis::default_connection()?.subscribe(channel).await {
        Ok(messages) => messages,
        Err(error) => {
            laravel::report(error);
            return;
        }
    };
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
        let (admission, sequence) = match &command {
            Command::Input {
                admission, sequence, ..
            } => (admission, *sequence),
            Command::Control => {
                let sender = hub
                    .inputs
                    .lock()
                    .unwrap_or_else(|error| error.into_inner())
                    .clone();
                if let Some(sender) = sender {
                    let _ = sender.try_send(Command::Control);
                }
                continue;
            }
        };
        let sender = hub
            .inputs
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .clone();
        let Some(sender) = sender else {
            return;
        };
        if sender.try_send(command).is_err() {
            let message = RelayOut::Ack {
                epoch: String::new(),
                admission: admission.clone(),
                sequence,
                accepted: false,
                retry_after_ms: Some(100),
            };
            let _ = redis::default_connection()
                .and_then(|connection| Ok(connection))
                .map(|connection| connection.publish(&output, message));
        }
    }
}

/// Run every due realtime round's actor, even when no socket is connected. Called by the
/// application tick and directly by tests.
pub async fn sweep() -> laravel::Result<()> {
    let round = SWEEPS.fetch_add(1, Ordering::Relaxed);
    for member in storage::due_rounds(INDEX_BATCH).await? {
        let Some((code, round)) = member.split_once(':') else {
            continue;
        };
        if let Err(error) = ensure(code, round).await {
            if error.is_server_error() {
                laravel::report(error);
            }
        }
    }
    if round.is_multiple_of(BACKFILL_EVERY) {
        for key in storage::active_rooms(ROOM_SCAN).await? {
            let Some(code) = key.rsplit(':').next() else {
                continue;
            };
            let Ok(room) = storage::read(&key).await else {
                continue;
            };
            let Some(room) = room else {
                continue;
            };
            let at = now_ms();
            let _ = index_room(code, &room, at).await;
            if let Some(view) = room.round_view_by_id(&room.current_round_id(at).unwrap_or_default(), at) {
                let _ = view;
            }
        }
    }
    Ok(())
}
