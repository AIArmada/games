use std::time::{Duration, Instant};

use axum::extract::ws::{CloseFrame, Message, WebSocket, WebSocketUpgrade};
use laravel::config::Section;
use laravel::context::Context;
use laravel::prelude::*;
use laravel::{redis, task};
use tokio::sync::broadcast;

use super::actor::{self, Signal, Subscription};
use super::credential::{self, Credential};
use super::limits::Action;
use super::rounds::realtime_party;
use super::state::{Role, Room, Snapshot};
use super::{now_ms, storage};

const RESERVATION_MS: i64 = 20_000;
const RENEW_PERIOD: Duration = Duration::from_secs(5);
const WATCHDOG: Duration = Duration::from_secs(1);
const STALL_RECOVERY: Duration = Duration::from_secs(3);
const STALL_CLOSE: Duration = Duration::from_secs(10);
const END_GRACE_MS: i64 = 5_000;
const MAX_MESSAGE_BYTES: usize = 256;
const MAX_MESSAGES_PER_SECOND: u32 = 60;
const MAX_RESERVATION_TTL_MS: i64 = 7_200_000;
const MAX_STREAMS: u32 = 10_000;

#[derive(Clone, Section)]
struct StreamLimits {
    #[env("ROOM_MAX_STREAMS", default = 512)]
    max_streams: u32,
}

fn max_streams() -> laravel::Result<u32> {
    let maximum = laravel::config().section::<StreamLimits>().max_streams;
    if maximum == 0 || maximum > MAX_STREAMS {
        return Err(laravel::abort(503));
    }
    Ok(maximum)
}

const RESERVE: &str = r#"
local time = redis.call('TIME')
local now = tonumber(time[1]) * 1000 + math.floor(tonumber(time[2]) / 1000)
local score = redis.call('ZSCORE', KEYS[1], ARGV[1])
if score and tonumber(score) >= now then return 0 end
local expired = redis.call('ZRANGEBYSCORE', KEYS[1], '-inf', now - 1, 'LIMIT', 0, tonumber(ARGV[6]))
for _, member in ipairs(expired) do
    redis.call('HDEL', KEYS[2], member)
    redis.call('ZREM', KEYS[1], member)
end
if redis.call('ZRANGEBYSCORE', KEYS[1], '-inf', now - 1, 'LIMIT', 0, 1)[1] then return 0 end
if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[2]) then return 0 end
redis.call('ZADD', KEYS[1], now + tonumber(ARGV[3]), ARGV[1])
redis.call('HSET', KEYS[2], ARGV[1], ARGV[4])
redis.call('PEXPIRE', KEYS[1], ARGV[5])
redis.call('PEXPIRE', KEYS[2], ARGV[5])
return 1
"#;
const RENEW: &str = r#"
local time = redis.call('TIME')
local now = tonumber(time[1]) * 1000 + math.floor(tonumber(time[2]) / 1000)
local score = redis.call('ZSCORE', KEYS[1], ARGV[1])
if not score or tonumber(score) < now then return 0 end
if redis.call('HGET', KEYS[2], ARGV[1]) ~= ARGV[2] then return 0 end
redis.call('ZADD', KEYS[1], 'XX', now + tonumber(ARGV[3]), ARGV[1])
redis.call('PEXPIRE', KEYS[1], ARGV[4])
redis.call('PEXPIRE', KEYS[2], ARGV[4])
return 1
"#;
const RELEASE: &str = r#"
if redis.call('HGET', KEYS[2], ARGV[1]) ~= ARGV[2] then return 0 end
redis.call('ZREM', KEYS[1], ARGV[1])
redis.call('HDEL', KEYS[2], ARGV[1])
return 1
"#;

fn reservation_key() -> String {
    format!("{}:party:frame-reservations", storage::namespace())
}

fn reservation_tokens() -> String {
    format!("{}:party:frame-reservation-tokens", storage::namespace())
}

#[derive(Clone)]
struct Reservation {
    member: String,
    token: String,
}

impl Reservation {
    async fn acquire(channel: &str, round: &str) -> laravel::Result<Self> {
        let member = format!("{channel}:{round}");
        let token = laravel::str::random(48);
        let accepted: i64 = redis::default_connection()?
            .eval(RESERVE)
            .key(reservation_key())
            .key(reservation_tokens())
            .arg(&member)
            .arg(max_streams()?)
            .arg(RESERVATION_MS)
            .arg(&token)
            .arg(MAX_RESERVATION_TTL_MS)
            .arg(MAX_STREAMS)
            .await?;
        if accepted != 1 {
            return Err(laravel::abort(429));
        }
        Ok(Self { member, token })
    }

    async fn renew(&self) -> laravel::Result<bool> {
        let renewed: i64 = redis::default_connection()?
            .eval(RENEW)
            .key(reservation_key())
            .key(reservation_tokens())
            .arg(&self.member)
            .arg(&self.token)
            .arg(RESERVATION_MS)
            .arg(MAX_RESERVATION_TTL_MS)
            .await?;
        Ok(renewed == 1)
    }

    async fn release(self) {
        let _ = self.release_inner().await;
    }

    async fn release_inner(&self) -> laravel::Result<bool> {
        let released: i64 = redis::default_connection()?
            .eval(RELEASE)
            .key(reservation_key())
            .key(reservation_tokens())
            .arg(&self.member)
            .arg(&self.token)
            .await?;
        Ok(released == 1)
    }
}

fn required_origin(request: &Request) -> laravel::Result<()> {
    let expected = request.origin();
    let mut origins = request.headers().get_all("origin").iter();
    let origin = origins.next().ok_or_else(|| laravel::abort(403))?;
    if origins.next().is_some() || origin.to_str().ok() != Some(expected.as_str()) {
        return Err(laravel::abort(403));
    }
    Ok(())
}

fn selected_channel(request: &Request) -> Option<String> {
    let mut headers = request.headers().get_all("sec-websocket-protocol").iter();
    let header = headers.next()?.to_str().ok()?;
    if headers.next().is_some() {
        return None;
    }
    let mut protocols = header.split(',').map(str::trim);
    let channel = protocols.next()?;
    if protocols.next().is_some() || !credential::valid_channel(channel) {
        return None;
    }
    Some(channel.to_owned())
}

fn current_round(snapshot: &Snapshot, id: &str) -> bool {
    snapshot.role != "pending"
        && snapshot
            .round
            .as_ref()
            .is_some_and(|round| round.id == id && realtime_party(round.game))
}

#[derive(serde::Deserialize)]
#[serde(tag = "t", rename_all = "lowercase", deny_unknown_fields)]
enum ClientMessage {
    Input {
        seq: u32,
        value: u32,
    },
    Ping {
        at: i64,
    },
    Resume {
        #[serde(rename = "lastSeq")]
        last_seq: u32,
    },
}

const SEND_TIMEOUT: Duration = Duration::from_secs(5);

fn json(message: serde_json::Value) -> Message {
    Message::Text(message.to_string().into())
}

/// Send one frame with a hard deadline. A socket that cannot accept a frame within the timeout is
/// replaced through the normal close path rather than stalling revocation and actor delivery.
async fn send(socket: &mut WebSocket, message: Message) -> bool {
    tokio::time::timeout(SEND_TIMEOUT, socket.send(message))
        .await
        .is_ok_and(|result| result.is_ok())
}

async fn close(socket: &mut WebSocket, code: u16, reason: &str) {
    let _ = tokio::time::timeout(
        SEND_TIMEOUT,
        socket.send(Message::Close(Some(CloseFrame {
            code,
            reason: reason.into(),
        }))),
    )
    .await;
}

/// Canonical welcome classification: a missing role is a revocation (4403); a valid admission
/// whose exact round is no longer current is superseded (4409). Generation changes are handled
/// by the caller as 4403 before this classification.
fn welcome_close(room: &Room, credential: &Credential, at: i64, id: &str) -> Option<u16> {
    let Some(role) = credential.role(room, at) else {
        return Some(4403);
    };
    if !current_round(&room.snapshot(role, at), id) {
        return Some(4409);
    }
    None
}

/// Adopt the initial watch room only when it belongs to the generation admitted at the
/// handshake. A watch room from any other generation is rejected before it can authorize or
/// project a frame for this socket.
fn adopt_initial_room(
    initial: Option<std::sync::Arc<Room>>,
    admitted: Room,
    admitted_generation: &str,
) -> Option<std::sync::Arc<Room>> {
    match initial {
        Some(room) if room.instance() == admitted_generation => Some(room),
        Some(_) => None,
        None => Some(std::sync::Arc::new(admitted)),
    }
}

/// Project a non-terminal frame. While the authoritative terminal checkpoint is pending, the
/// projection time clamps to the final live instant so no provisional completion, next playlist
/// round or terminal score can leak before the fenced finalization.
fn projection(room: &Room, role: Role, at: i64, ends_at: i64) -> Snapshot {
    room.snapshot_filtered(role, at.min(ends_at - 1), None)
}

/// Project the terminal frame at the round's fixed end, never at the later wall-clock time a
/// socket happens to (re)connect. Only the exact completed round is terminal; a later round's
/// result must never be served as this round's end.
fn terminal_snapshot(room: &Room, role: Role, id: &str, ends_at: i64) -> Option<Snapshot> {
    let snapshot = room.snapshot_filtered(role, ends_at, Some(id));
    (snapshot
        .completed_round
        .as_ref()
        .is_some_and(|completed| completed.id == id))
    .then_some(snapshot)
}

fn own(state: &Snapshot) -> Option<(&str, u32)> {
    let id = state.own_id.as_deref()?;
    let score = state.round.as_ref()?.scores.iter().find(|score| score.id == id)?;
    Some((id, score.sequence))
}

pub(super) async fn open(
    Params((code, id)): Params<(String, String)>,
    upgrade: WebSocketUpgrade,
    request: Request,
) -> laravel::Result<Response> {
    required_origin(&request)?;
    let channel = selected_channel(&request).ok_or_else(|| laravel::abort(403))?;
    let credential = Credential::from_channel(&request, &channel).ok_or_else(|| laravel::abort(404))?;
    let key = storage::key(&code)?;
    if !storage::valid_round(&id) {
        return Err(laravel::abort(404));
    }
    let room = storage::read(&key).await?.ok_or_else(|| laravel::abort(404))?;
    let at = now_ms();
    let role = credential.role(&room, at).ok_or_else(|| laravel::abort(404))?;
    Action::Read.enforce(&room.channel(role)).await?;
    let state = room.snapshot(role, at);
    if !current_round(&state, &id) {
        return Err(laravel::abort(404));
    }
    let round = state.round.as_ref().expect("current round checked");
    if at >= round.ends_at {
        return Err(laravel::abort(404));
    }
    let ends_at = round.ends_at;

    let reservation = Reservation::acquire(&state.channel, &id).await?;
    let subscription = match actor::ensure(&code, &id).await {
        Ok(Some(subscription)) => subscription,
        Ok(None) => {
            reservation.release().await;
            return Err(laravel::abort(404));
        }
        Err(error) => {
            reservation.release().await;
            return Err(error);
        }
    };
    let context = Context::current();
    let failed = reservation.clone();
    let failed_context = context.clone();
    let socket = upgrade
        .protocols([channel])
        .max_message_size(MAX_MESSAGE_BYTES)
        .max_frame_size(MAX_MESSAGE_BYTES)
        .on_failed_upgrade(move |_error| {
            let failed = failed.clone();
            let cleanup = async move { failed.release().await };
            match failed_context {
                Some(context) => {
                    task::spawn(context.scope(cleanup));
                }
                None => {
                    task::spawn(cleanup);
                }
            }
        })
        .on_upgrade(move |socket| async move {
            let run = run(Session {
                code,
                id,
                room,
                credential,
                ends_at,
                socket,
                reservation,
                subscription,
            });
            match context {
                Some(context) => context.scope(run).await,
                None => run.await,
            }
        });
    Ok(Response::from_http(socket))
}

struct Session {
    code: String,
    id: String,
    room: Room,
    credential: Credential,
    ends_at: i64,
    socket: WebSocket,
    reservation: Reservation,
    subscription: Subscription,
}

async fn run(session: Session) {
    let Session {
        code,
        id,
        room,
        credential,
        ends_at,
        mut socket,
        reservation,
        subscription,
    } = session;
    let admitted_generation = room.instance().to_owned();
    let mut latest = subscription.latest.clone();
    let mut signals = subscription.signals.subscribe();
    let initial = latest.borrow().as_ref().map(std::sync::Arc::clone);
    let Some(mut current) = adopt_initial_room(initial, room, &admitted_generation) else {
        close(&mut socket, 4403, "round superseded").await;
        reservation.release().await;
        return;
    };
    let mut last_frame = Instant::now();
    let mut recovery_attempted = false;
    let mut renewal = tokio::time::interval(RENEW_PERIOD);
    renewal.tick().await;
    let mut watchdog = tokio::time::interval(WATCHDOG);
    watchdog.tick().await;

    // Recheck the newest authoritative room after the upgrade. A revocation or round end that
    // raced the handshake must close before any welcome snapshot is sent. The canonical read
    // also catches a room deleted or replaced after the handshake, which the watch cache may lag.
    let key = match storage::key(&code) {
        Ok(key) => key,
        Err(_) => {
            close(&mut socket, 4403, "round superseded").await;
            reservation.release().await;
            return;
        }
    };
    let at;
    match storage::read(&key).await {
        Ok(Some(canonical)) if canonical.instance() == admitted_generation.as_str() => {
            if storage::finalized(&code, &id).await.unwrap_or(false) {
                // The marker may have landed after the canonical read above; reload the
                // committed room so the terminal projection uses canonical state, not watch.
                // An already-admitted socket may receive that exact old terminal at the fixed
                // end even after a later round has started; a revoked admission or a changed
                // generation still closes before any terminal projection.
                match storage::read(&key).await {
                    Ok(Some(committed)) if committed.instance() == admitted_generation.as_str() => {
                        let at = now_ms();
                        let Some(role) = credential.role(&committed, at) else {
                            close(&mut socket, 4403, "admission revoked").await;
                            reservation.release().await;
                            return;
                        };
                        if at < ends_at {
                            close(&mut socket, 1012, "terminal frame unavailable").await;
                            reservation.release().await;
                            return;
                        }
                        let Some(snapshot) = terminal_snapshot(&committed, role, &id, ends_at) else {
                            close(&mut socket, 1012, "terminal frame unavailable").await;
                            reservation.release().await;
                            return;
                        };
                        let _ = send(
                            &mut socket,
                            json(serde_json::json!({ "t": "end", "snapshot": snapshot })),
                        )
                        .await;
                        close(&mut socket, 1000, "round complete").await;
                        reservation.release().await;
                        return;
                    }
                    Ok(_) => {
                        close(&mut socket, 4403, "round superseded").await;
                        reservation.release().await;
                        return;
                    }
                    Err(error) => {
                        laravel::report(error);
                        close(&mut socket, 1011, "transport unavailable").await;
                        reservation.release().await;
                        return;
                    }
                }
            } else {
                at = now_ms();
                // Admission and round identity are canonical. A higher simulation revision in the
                // watch cache must never resurrect a revoked admission or a superseded round.
                if let Some(code) = welcome_close(&canonical, &credential, at, &id) {
                    let reason = if code == 4403 {
                        "admission revoked"
                    } else {
                        "round superseded"
                    };
                    close(&mut socket, code, reason).await;
                    reservation.release().await;
                    return;
                }
                if canonical.revision() >= current.revision() {
                    current = std::sync::Arc::new(canonical);
                }
            }
        }
        Ok(_) => {
            close(&mut socket, 4403, "round superseded").await;
            reservation.release().await;
            return;
        }
        Err(error) => {
            laravel::report(error);
            close(&mut socket, 1011, "transport unavailable").await;
            reservation.release().await;
            return;
        }
    }
    let Some(role) = credential.role(&current, at) else {
        close(&mut socket, 4403, "admission revoked").await;
        reservation.release().await;
        return;
    };
    let welcome = projection(&current, role, at, ends_at);
    // Immutable admission identity from the authenticated welcome. Ack signals broadcast to
    // every socket in the process; prefiltering on this ID avoids a full role reauthorization
    // and projection on every unrelated recipient (host, displays, other players).
    let own_admission = welcome.own_id.clone();
    let mut last_revision = welcome.revision;
    if !current_round(&welcome, &id) {
        close(&mut socket, 4409, "round superseded").await;
        reservation.release().await;
        return;
    }
    if at >= ends_at {
        close(&mut socket, 1012, "terminal frame unavailable").await;
        reservation.release().await;
        return;
    }
    if !send(
        &mut socket,
        json(serde_json::json!({ "t": "welcome", "snapshot": welcome })),
    )
    .await
    {
        reservation.release().await;
        return;
    }

    let mut window = Instant::now();
    let mut messages = 0u32;

    'connection: loop {
        tokio::select! {
            biased;
            signal = signals.recv() => {
                match signal {
                    Ok(Signal::End) => {
                        recover_connection(&mut socket, &key, &code, &id, &credential, &admitted_generation, ends_at)
                            .await;
                        break 'connection;
                    }
                    Ok(Signal::Close(reason)) => {
                        close(&mut socket, reason.code(), reason.message()).await;
                        break 'connection;
                    }
                    Ok(Signal::Ack {
                        admission,
                        sequence,
                        accepted,
                        retry_after_ms,
                    }) if own_admission.as_deref() == Some(admission.as_str()) => {
                        let at = now_ms();
                        let Some(role) = credential.role(&current, at) else {
                            close(&mut socket, 4403, "admission revoked").await;
                            break 'connection;
                        };
                        if own(&projection(&current, role, at, ends_at)).is_some_and(|(id, _)| id == admission) {
                            ack(&mut socket, sequence, accepted, retry_after_ms).await;
                        }
                    }
                    Ok(Signal::Ack { .. }) => continue,
                    Err(broadcast::error::RecvError::Lagged(_)) => {
                        recover_connection(&mut socket, &key, &code, &id, &credential, &admitted_generation, ends_at)
                            .await;
                        break 'connection;
                    }
                    Err(broadcast::error::RecvError::Closed) => break 'connection,
                }
            }
            message = socket.recv() => {
                let Some(message) = message else { break };
                let Ok(message) = message else { break };
                let text = match message {
                    Message::Text(text) => text,
                    Message::Close(_) => break,
                    Message::Ping(_) | Message::Pong(_) => {
                        if window.elapsed() >= Duration::from_secs(1) {
                            window = Instant::now();
                            messages = 0;
                        }
                        messages += 1;
                        if messages > MAX_MESSAGES_PER_SECOND {
                            close(&mut socket, 1008, "message rate exceeded").await;
                            break;
                        }
                        continue;
                    }
                    Message::Binary(_) => {
                        close(&mut socket, 1003, "text messages only").await;
                        break;
                    }
                };
                if text.len() > MAX_MESSAGE_BYTES {
                    close(&mut socket, 1009, "message too large").await;
                    break;
                }
                if window.elapsed() >= Duration::from_secs(1) {
                    window = Instant::now();
                    messages = 0;
                }
                messages += 1;
                if messages > MAX_MESSAGES_PER_SECOND {
                    close(&mut socket, 1008, "message rate exceeded").await;
                    break;
                }
                let Ok(message) = serde_json::from_str::<ClientMessage>(&text) else {
                    close(&mut socket, 1008, "invalid message").await;
                    break;
                };
                match message {
                    ClientMessage::Ping { at: client } => {
                        let pong = serde_json::json!({
                            "t": "pong",
                            "at": client,
                            "server_now_ms": now_ms(),
                        });
                        if !send(&mut socket, json(pong)).await {
                            break;
                        }
                    }
                    ClientMessage::Input { seq, value } => {
                        let at = now_ms();
                        let Some(role) = credential.role(&current, at) else {
                            close(&mut socket, 4403, "admission revoked").await;
                            break;
                        };
                        let projection = projection(&current, role, at, ends_at);
                        let Some((admission, _)) = own(&projection) else {
                            ack(&mut socket, seq, false, None).await;
                            continue;
                        };
                        if projection.role != "player" || at >= ends_at {
                            ack(&mut socket, seq, false, None).await;
                            continue;
                        }
                        if let Err(error) = actor::publish_input(
                            &code,
                            &id,
                            &admitted_generation,
                            admission,
                            seq,
                            value,
                        )
                        .await
                        {
                            laravel::report(error);
                            close(&mut socket, 1011, "transport unavailable").await;
                            break;
                        }
                    }
                    ClientMessage::Resume { last_seq } => {
                        let at = now_ms();
                        let Some(role) = credential.role(&current, at) else {
                            close(&mut socket, 4403, "admission revoked").await;
                            break;
                        };
                        let snapshot = projection(&current, role, at, ends_at);
                        let accepted = own(&snapshot).is_some_and(|(_, sequence)| sequence >= last_seq);
                        if snapshot.revision >= last_revision {
                            last_revision = snapshot.revision;
                            if !send(
                                &mut socket,
                                json(serde_json::json!({ "t": "frame", "snapshot": snapshot })),
                            )
                            .await
                            {
                                break;
                            }
                        }
                        ack(&mut socket, last_seq, accepted, None).await;
                    }
                }
            }
            changed = latest.changed() => {
                if changed.is_err() {
                    break 'connection;
                }
                let Some(room) = latest.borrow_and_update().as_ref().map(std::sync::Arc::clone) else {
                    continue;
                };
                if room.revision() < last_revision {
                    continue;
                }
                if room.instance() != admitted_generation.as_str() {
                    close(&mut socket, 4403, "round superseded").await;
                    break 'connection;
                }
                let at = now_ms();
                let Some(role) = credential.role(&room, at) else {
                    close(&mut socket, 4403, "admission revoked").await;
                    break 'connection;
                };
                let snapshot = projection(&room, role, at, ends_at);
                if !current_round(&snapshot, &id) {
                    close(&mut socket, 4409, "round superseded").await;
                    break 'connection;
                }
                last_revision = snapshot.revision;
                current = room;
                last_frame = Instant::now();
                recovery_attempted = false;
                if !send(
                    &mut socket,
                    json(serde_json::json!({ "t": "frame", "snapshot": snapshot })),
                )
                .await
                {
                    break 'connection;
                }
            }
            _ = renewal.tick() => {
                match reservation.renew().await {
                    Ok(true) => {}
                    Ok(false) => {
                        close(&mut socket, 1012, "reservation expired").await;
                        break 'connection;
                    }
                    Err(error) => {
                        laravel::report(error);
                        close(&mut socket, 1011, "transport unavailable").await;
                        break 'connection;
                    }
                }
            }
            _ = watchdog.tick() => {
                let at = now_ms();
                if at >= ends_at + END_GRACE_MS {
                    recover_connection(&mut socket, &key, &code, &id, &credential, &admitted_generation, ends_at)
                        .await;
                    break 'connection;
                }
                if subscription.is_closed() {
                    close(&mut socket, 1012, "frame stream stalled").await;
                    break 'connection;
                }
                if last_frame.elapsed() >= STALL_CLOSE {
                    close(&mut socket, 1012, "frame stream stalled").await;
                    break 'connection;
                }
                if at < ends_at && last_frame.elapsed() >= STALL_RECOVERY && !recovery_attempted {
                    recovery_attempted = true;
                    match actor::ensure(&code, &id).await {
                        Ok(replacement) => {
                            if subscription.recovery_requires_close(replacement.as_ref()) {
                                close(&mut socket, 1012, "frame stream stalled").await;
                                break 'connection;
                            }
                        }
                        Err(error) => {
                            laravel::report(error);
                            close(&mut socket, 1012, "frame stream stalled").await;
                            break 'connection;
                        }
                    }
                }
            }
        }
    }

    reservation.release().await;
}

async fn ack(socket: &mut WebSocket, sequence: u32, accepted: bool, retry_after_ms: Option<u32>) {
    let mut message = serde_json::json!({
        "t": "ack",
        "seq": sequence,
        "accepted": accepted,
    });
    if let Some(delay) = retry_after_ms {
        message["retry_after_ms"] = serde_json::json!(delay);
    }
    let _ = send(socket, json(message)).await;
}

async fn recover_connection(
    socket: &mut WebSocket,
    key: &str,
    code: &str,
    id: &str,
    credential: &Credential,
    generation: &str,
    ends_at: i64,
) {
    let finalized = match storage::finalized(code, id).await {
        Ok(finalized) => finalized,
        Err(error) => {
            laravel::report(error);
            close(socket, 1011, "transport unavailable").await;
            return;
        }
    };
    let room = match storage::read(key).await {
        Ok(Some(room)) if room.instance() == generation => room,
        Ok(_) => {
            close(socket, 4403, "admission revoked").await;
            return;
        }
        Err(error) => {
            laravel::report(error);
            close(socket, 1011, "transport unavailable").await;
            return;
        }
    };
    let at = now_ms();
    let Some(role) = credential.role(&room, at) else {
        close(socket, 4403, "admission revoked").await;
        return;
    };
    if finalized && let Some(snapshot) = terminal_snapshot(&room, role, id, ends_at) {
        let _ = send(socket, json(serde_json::json!({ "t": "end", "snapshot": snapshot }))).await;
        close(socket, 1000, "round complete").await;
        return;
    }
    if !current_round(&room.snapshot(role, at), id) {
        close(socket, 4409, "round superseded").await;
    } else {
        close(socket, 1012, "transport resync required").await;
    }
}

#[cfg(test)]
mod tests {
    use super::super::actor::CloseReason;
    use super::*;

    fn tiny_streams() -> laravel::Application {
        crate::testing::configure_without_database()
            .with_env("ROOM_MAX_STREAMS", "4")
            .create()
    }

    async fn seed_reservation(member: &str, token: &str, limit: u32) -> laravel::Result<i64> {
        redis::default_connection()?
            .eval(RESERVE)
            .key(reservation_key())
            .key(reservation_tokens())
            .arg(member)
            .arg(limit)
            .arg(RESERVATION_MS)
            .arg(token)
            .arg(MAX_RESERVATION_TTL_MS)
            .arg(MAX_STREAMS)
            .await
    }

    async fn expire_reservation(member: &str) -> laravel::Result<i64> {
        redis::default_connection()?
            .command("ZADD")
            .arg(reservation_key())
            .arg("XX")
            .arg("CH")
            .arg(0)
            .arg(member)
            .await
    }

    async fn reservation_members() -> laravel::Result<Vec<String>> {
        redis::default_connection()?
            .command("ZRANGE")
            .arg(reservation_key())
            .arg(0)
            .arg(-1)
            .await
    }

    async fn reservation_token_fields() -> laravel::Result<Vec<String>> {
        redis::default_connection()?
            .command("HKEYS")
            .arg(reservation_tokens())
            .await
    }

    async fn reservation_token(member: &str) -> laravel::Result<Option<String>> {
        redis::default_connection()?
            .command("HGET")
            .arg(reservation_tokens())
            .arg(member)
            .await
    }

    fn sorted(mut values: Vec<String>) -> Vec<String> {
        values.sort();
        values
    }

    #[laravel::test(app = tiny_streams)]
    async fn duplicate_admission_round_reservations_are_denied_and_release_is_reliable() -> laravel::Result<()> {
        let first = Reservation::acquire("admission-0", "round-0").await?;
        assert!(Reservation::acquire("admission-0", "round-0").await.is_err());
        Reservation::acquire("admission-0", "round-1").await?;
        Reservation::acquire("admission-1", "round-0").await?;
        Reservation::acquire("admission-2", "round-0").await?;
        assert!(Reservation::acquire("overflow", "round-0").await.is_err());
        assert!(first.renew().await?);
        for key in [reservation_key(), reservation_tokens()] {
            let ttl: i64 = redis::default_connection()?.command("PTTL").arg(key).await?;
            assert!(ttl > MAX_RESERVATION_TTL_MS - 5_000 && ttl <= MAX_RESERVATION_TTL_MS);
        }
        first.release().await;
        Reservation::acquire("overflow", "round-0").await?;
        let key = reservation_key();
        let count: u32 = redis::default_connection()?.command("ZCARD").arg(&key).await?;
        assert_eq!(count, 4);
        let _: i64 = redis::default_connection()?.command("DEL").arg(&key).await?;
        Ok(())
    }

    #[laravel::test(app = tiny_streams)]
    async fn expired_and_lost_reservations_do_not_hold_capacity_or_steal_a_replacement() -> laravel::Result<()> {
        let stale = Reservation::acquire("admission-0", "round-0").await?;
        let key = reservation_key();
        let changed: i64 = redis::default_connection()?
            .command("ZADD")
            .arg(&key)
            .arg("XX")
            .arg("CH")
            .arg(0)
            .arg("admission-0:round-0")
            .await?;
        assert_eq!(changed, 1);
        let replacement = Reservation::acquire("admission-0", "round-0").await?;
        assert!(!stale.renew().await?, "an expired owner cannot renew");
        assert!(
            !stale.release_inner().await?,
            "an expired owner cannot release the replacement"
        );
        assert!(replacement.renew().await?);
        assert!(replacement.release_inner().await?);
        stale.release().await;
        assert!(Reservation::acquire("admission-0", "round-0").await.is_ok());
        let _: i64 = redis::default_connection()?.command("DEL").arg(&key).await?;
        Ok(())
    }

    #[laravel::test(app = tiny_streams)]
    async fn expired_reservations_above_the_current_limit_are_removed_from_both_keys() -> laravel::Result<()> {
        let mut expired: Vec<(String, String)> = Vec::new();
        for index in 0..6 {
            let member = format!("admission-{index}:round-0");
            let token = format!("expired-token-{index}");
            assert_eq!(seed_reservation(&member, &token, 6).await?, 1);
            expired.push((member, token));
        }
        let seeded_members: Vec<String> = expired.iter().map(|(member, _)| member.clone()).collect();
        assert_eq!(sorted(reservation_members().await?), sorted(seeded_members.clone()));
        assert_eq!(sorted(reservation_token_fields().await?), sorted(seeded_members));
        for (member, token) in &expired {
            assert_eq!(expire_reservation(member).await?, 1);
            assert_eq!(reservation_token(member).await?, Some(token.clone()));
        }

        let current = Reservation::acquire("admission-new", "round-0").await?;
        let members = reservation_members().await?;
        let fields = reservation_token_fields().await?;
        assert_eq!(members.len(), 1);
        assert_eq!(fields.len(), 1);
        assert_eq!(sorted(members.clone()), vec![current.member.clone()]);
        assert_eq!(sorted(fields.clone()), vec![current.member.clone()]);
        assert_eq!(sorted(members), sorted(fields));
        let count: i64 = redis::default_connection()?
            .command("ZCARD")
            .arg(reservation_key())
            .await?;
        assert_eq!(count, 1);
        assert_eq!(reservation_token(&current.member).await?, Some(current.token.clone()));
        for (member, _) in &expired {
            assert_eq!(reservation_token(member).await?, None);
        }
        assert!(current.renew().await?);
        for key in [reservation_key(), reservation_tokens()] {
            let _: i64 = redis::default_connection()?.command("DEL").arg(&key).await?;
        }
        Ok(())
    }

    #[laravel::test(app = tiny_streams)]
    async fn denied_expired_request_is_removed_from_both_keys_without_bypassing_capacity() -> laravel::Result<()> {
        let mut live: Vec<(String, String)> = Vec::new();
        for index in 0..4 {
            let member = format!("live-{index}:round-0");
            let token = format!("live-token-{index}");
            assert_eq!(seed_reservation(&member, &token, 5).await?, 1);
            live.push((member, token));
        }
        let requested = "requested:round-0".to_string();
        let stale_token = "requested-token".to_string();
        assert_eq!(seed_reservation(&requested, &stale_token, 5).await?, 1);
        assert_eq!(expire_reservation(&requested).await?, 1);

        match Reservation::acquire("requested", "round-0").await {
            Ok(_) => panic!("the current limit of four admits no replacement while four are live"),
            Err(error) => assert_eq!(error.status(), StatusCode::TOO_MANY_REQUESTS),
        }
        let live_members: Vec<String> = live.iter().map(|(member, _)| member.clone()).collect();
        let members = reservation_members().await?;
        let fields = reservation_token_fields().await?;
        assert_eq!(members.len(), 4);
        assert_eq!(fields.len(), 4);
        assert_eq!(sorted(members.clone()), sorted(live_members.clone()));
        assert_eq!(sorted(fields.clone()), sorted(live_members.clone()));
        assert_eq!(sorted(members), sorted(fields));
        let count: i64 = redis::default_connection()?
            .command("ZCARD")
            .arg(reservation_key())
            .await?;
        assert_eq!(count, 4);
        assert_eq!(reservation_token(&requested).await?, None);
        for (member, token) in &live {
            assert_eq!(reservation_token(member).await?, Some(token.clone()));
        }

        let released = Reservation {
            member: live[0].0.clone(),
            token: live[0].1.clone(),
        };
        assert!(released.release_inner().await?);
        let replacement = Reservation::acquire("requested", "round-0").await?;
        let stale = Reservation {
            member: requested.clone(),
            token: stale_token,
        };
        assert!(!stale.renew().await?, "an expired owner cannot renew its replacement");
        assert!(
            !stale.release_inner().await?,
            "an expired owner cannot release its replacement"
        );
        assert_eq!(reservation_token(&requested).await?, Some(replacement.token.clone()));
        assert!(replacement.renew().await?);
        assert!(replacement.release_inner().await?);
        assert_eq!(reservation_token(&requested).await?, None);

        let remaining: Vec<String> = live[1..].iter().map(|(member, _)| member.clone()).collect();
        assert_eq!(sorted(reservation_members().await?), sorted(remaining.clone()));
        assert_eq!(sorted(reservation_token_fields().await?), sorted(remaining));
        for (member, token) in &live[1..] {
            assert_eq!(reservation_token(member).await?, Some(token.clone()));
        }
        for key in [reservation_key(), reservation_tokens()] {
            let _: i64 = redis::default_connection()?.command("DEL").arg(&key).await?;
        }
        Ok(())
    }

    fn pulse_room(at: i64) -> (Room, Credential, String) {
        let mut room = Room::new(
            "TEST".into(),
            laravel::str::uuid7().to_string(),
            &laravel::str::random(48),
            at / 1_000 + 600,
        );
        let guest = laravel::str::random(48);
        room.join(
            "player-0".into(),
            "PAIR00".into(),
            &guest,
            crate::features::rooms::state::AdmissionKind::Player,
            at - 10_000,
        )
        .unwrap();
        room.approve("player-0", at - 10_000).unwrap();
        room.join(
            "player-1".into(),
            "PAIR01".into(),
            &laravel::str::random(48),
            crate::features::rooms::state::AdmissionKind::Player,
            at - 10_000,
        )
        .unwrap();
        room.approve("player-1", at - 10_000).unwrap();
        room.start_round("pulse-dash", "round-test".into(), at - 10_000, 1)
            .unwrap();
        let channel = room.channel(crate::features::rooms::state::Role::Member(0));
        (room, Credential::for_test(channel, guest), "round-test".into())
    }

    #[test]
    fn welcome_classification_splits_revocation_from_round_supersession() {
        let at = 1_800_000_000_000;
        let (mut room, credential, id) = pulse_room(at);
        assert_eq!(welcome_close(&room, &credential, at, &id), None);
        assert_eq!(
            welcome_close(&room, &credential, at, "other-round"),
            Some(4409),
            "valid admission, wrong round: superseded transport, admission preserved"
        );
        room.remove("player-0").unwrap();
        assert_eq!(
            welcome_close(&room, &credential, at, &id),
            Some(4403),
            "revoked admission: authorization lost"
        );
        assert_eq!(CloseReason::RoundSuperseded.code(), 4409);
        assert_eq!(CloseReason::Revoked.code(), 4403);
        assert_eq!(CloseReason::RoomClosed.code(), 4403);
        assert_eq!(CloseReason::LeaseLost.code(), 1012);
    }

    #[test]
    fn canonical_revocation_fails_welcome_validation_even_with_a_newer_watch_room() {
        let at = 1_800_000_000_000;
        let (mut canonical, credential, id) = pulse_room(at);
        let mut watch: Room = serde_json::from_value(serde_json::to_value(&canonical).unwrap()).unwrap();
        watch.raise_revision(canonical.revision() + 100);
        assert_eq!(welcome_close(&canonical, &credential, at, &id), None);
        canonical.remove("player-0").unwrap();
        assert_eq!(
            welcome_close(&canonical, &credential, at, &id),
            Some(4403),
            "a canonical revocation must fail closed regardless of watch revision"
        );
        assert_eq!(
            welcome_close(&watch, &credential, at, &id),
            None,
            "the stale watch room still believes the admission exists; canonical state governs"
        );
        assert_eq!(welcome_close(&watch, &credential, at, "other-round"), Some(4409));
    }

    #[test]
    fn projections_clamp_to_the_live_round_until_the_terminal_checkpoint() {
        let at = 1_800_000_000_000;
        let (room, credential, id) = pulse_room(at);
        let role = credential.role(&room, at).unwrap();
        let ends_at = room.round_view_by_id(&id, at).unwrap().ends_at;
        for probe in [ends_at, ends_at + 60_000] {
            let snapshot = projection(&room, role, probe, ends_at);
            assert_eq!(snapshot.round.as_ref().unwrap().id, id);
            assert!(
                snapshot.completed_round.is_none(),
                "no provisional completion may leak before the fenced terminal checkpoint"
            );
        }
        let terminal = room.snapshot_filtered(role, ends_at, Some(&id));
        assert_eq!(terminal.completed_round.as_ref().unwrap().id, id);
    }

    #[test]
    fn initial_watch_generation_and_fresh_welcome_expiry_are_rechecked() {
        let at = 1_800_000_000_000;
        let (room, credential, id) = pulse_room(at);
        let admitted_generation = room.instance().to_owned();
        let clone_room = |room: &Room| -> Room { serde_json::from_value(serde_json::to_value(room).unwrap()).unwrap() };

        let same_watch = std::sync::Arc::new(clone_room(&room));
        let adopted = adopt_initial_room(Some(same_watch.clone()), clone_room(&room), &admitted_generation)
            .expect("same-generation watch room is adopted");
        assert!(std::sync::Arc::ptr_eq(&adopted, &same_watch));

        let (other_room, _, _) = pulse_room(at);
        assert_ne!(other_room.instance(), admitted_generation.as_str());
        assert!(
            adopt_initial_room(
                Some(std::sync::Arc::new(other_room)),
                clone_room(&room),
                &admitted_generation
            )
            .is_none(),
            "a watch room from another generation must be rejected before adoption"
        );

        let admitted = adopt_initial_room(None, clone_room(&room), &admitted_generation)
            .expect("the admitted room is used when no watch room exists");
        assert_eq!(admitted.instance(), admitted_generation.as_str());

        assert_eq!(welcome_close(&room, &credential, at, &id), None);
        let expires_at = room.expires_at * 1_000;
        assert!(credential.role(&room, expires_at - 1).is_some());
        assert!(credential.role(&room, expires_at).is_none());
        assert_eq!(
            welcome_close(&room, &credential, expires_at, &id),
            Some(4403),
            "authorization must be evaluated at the fresh time after canonical reads"
        );
    }

    #[test]
    fn terminal_snapshot_at_fixed_end_keeps_the_exact_old_playlist_round() {
        let at = 1_800_000_000_000;
        let mut room = Room::new(
            "TEST".into(),
            laravel::str::uuid7().to_string(),
            &laravel::str::random(48),
            at / 1_000 + 600,
        );
        let guest = laravel::str::random(48);
        room.join(
            "player-0".into(),
            "PAIR00".into(),
            &guest,
            crate::features::rooms::state::AdmissionKind::Player,
            at - 10_000,
        )
        .unwrap();
        room.approve("player-0", at - 10_000).unwrap();
        room.join(
            "player-1".into(),
            "PAIR01".into(),
            &laravel::str::random(48),
            crate::features::rooms::state::AdmissionKind::Player,
            at - 10_000,
        )
        .unwrap();
        room.approve("player-1", at - 10_000).unwrap();
        room.start_playlist(
            &crate::features::rooms::director::PlaylistOptions {
                minutes: 1,
                break_seconds: 5,
                games: "fast-tap".into(),
            },
            "playlist".into(),
            at,
            7,
        )
        .unwrap();

        let schedule = room.realtime_schedule(at);
        assert!(schedule.len() >= 2);
        let (first_id, first_starts) = schedule[0].clone();
        let (second_id, second_starts) = schedule[1].clone();
        let first_ends_at = room.round_view_by_id(&first_id, first_starts).unwrap().ends_at;
        let second_ends_at = room.round_view_by_id(&second_id, second_starts).unwrap().ends_at;
        assert!(
            second_starts >= first_ends_at + 5_000,
            "the next round starts only after the previous end plus the break"
        );

        let channel = room.channel(crate::features::rooms::state::Role::Member(0));
        let credential = Credential::for_test(channel, guest);
        let after_second = second_ends_at + 1_000;
        let role = credential
            .role(&room, after_second)
            .expect("the approved admission remains valid at the later wall-clock time");
        let terminal = terminal_snapshot(&room, role, &first_id, first_ends_at)
            .expect("the finalized exact round must be available at its fixed end");
        assert_eq!(terminal.completed_round.as_ref().unwrap().id, first_id);
        assert_ne!(terminal.completed_round.as_ref().unwrap().id, second_id);
        let later = room.snapshot_filtered(role, after_second, Some(&first_id));
        assert!(
            later
                .completed_round
                .as_ref()
                .is_none_or(|completed| completed.id != first_id),
            "projecting at the later wall-clock time must not replace the fixed-end terminal"
        );

        assert_eq!(
            welcome_close(&room, &credential, second_starts, &first_id),
            Some(4409),
            "without a finalized terminal, the superseded round stays closed as nonfinal"
        );
        room.remove("player-0").unwrap();
        assert!(credential.role(&room, after_second).is_none());
        assert_eq!(welcome_close(&room, &credential, after_second, &first_id), Some(4403));
    }

    #[test]
    fn only_the_exact_public_channel_subprotocol_is_accepted() {
        assert!(credential::valid_channel(
            "rooms.PLAY.0193fced-4f35-7000-8000-000000000001.host"
        ));
        assert!(!credential::valid_channel("party.v1"));
        assert!(!credential::valid_channel("rooms.PLAY.instance.host"));
    }
}
