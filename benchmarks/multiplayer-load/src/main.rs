use std::collections::{BTreeMap, HashMap};
use std::net::{Ipv4Addr, SocketAddr};
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpSocket, TcpStream};
use tokio::time::Instant;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::{ClientRequestBuilder, Message};
use tokio_tungstenite::WebSocketStream;

type BenchResult<T> = Result<T, Box<dyn std::error::Error + Send + Sync>>;

const SEND_TIMEOUT: Duration = Duration::from_secs(5);
const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(10);
const CLOSE_DRAIN: Duration = Duration::from_secs(2);
const SESSION_GRACE: Duration = Duration::from_secs(15);
const COLLECT_GRACE: Duration = Duration::from_secs(18);

#[derive(Clone, Debug)]
struct Config {
    base_url: String,
    target: Target,
    rooms: usize,
    players: usize,
    hz: u64,
    duration_secs: u64,
    redis_url: Option<String>,
}

#[derive(Clone, Debug)]
struct Target {
    authority: String,
    origin: String,
}

fn target(base_url: &str) -> BenchResult<Target> {
    let authority = base_url
        .strip_prefix("http://")
        .ok_or("base URL must be a plain http:// origin; the loopback load harness binds one IPv4 source address")?;
    if authority.is_empty() || authority.contains('/') || authority.contains('@') {
        return Err("base URL must be an http:// origin without a path, query or userinfo".into());
    }
    Ok(Target {
        authority: authority.to_owned(),
        origin: format!("http://{authority}"),
    })
}

fn usage() -> ! {
    eprintln!(
        "usage: multiplayer-load [--base-url URL] [--rooms N] [--players N] [--hz N] [--duration-secs N] [--redis-url URL]\n\
         defaults: --base-url http://127.0.0.1:8000 --rooms 20 --players 8 --hz 10 --duration-secs 8\n\
         env equivalents: MULTIPLAYER_LOAD_BASE_URL, MULTIPLAYER_LOAD_ROOMS, MULTIPLAYER_LOAD_PLAYERS, MULTIPLAYER_LOAD_HZ, MULTIPLAYER_LOAD_DURATION_SECS, MULTIPLAYER_LOAD_REDIS_URL\n\
         base-url must be the plain http:// origin of a loopback app server (round WebSockets use source-bound IPv4 loopback)"
    );
    std::process::exit(2);
}

fn parse_config() -> Config {
    let mut config = Config {
        base_url: std::env::var("MULTIPLAYER_LOAD_BASE_URL").unwrap_or_else(|_| "http://127.0.0.1:8000".to_owned()),
        target: Target {
            authority: String::new(),
            origin: String::new(),
        },
        rooms: parse_env("MULTIPLAYER_LOAD_ROOMS", 20),
        players: parse_env("MULTIPLAYER_LOAD_PLAYERS", 8),
        hz: parse_env("MULTIPLAYER_LOAD_HZ", 10),
        duration_secs: parse_env("MULTIPLAYER_LOAD_DURATION_SECS", 8),
        redis_url: std::env::var("MULTIPLAYER_LOAD_REDIS_URL").ok(),
    };
    let mut args = std::env::args().skip(1).peekable();
    while let Some(arg) = args.next() {
        let (flag, inline) = match arg.split_once('=') {
            Some((flag, value)) => (flag.to_owned(), Some(value.to_owned())),
            None => (arg, None),
        };
        let mut value = |flag: &str| -> String {
            inline.clone().or_else(|| args.next()).unwrap_or_else(|| {
                eprintln!("missing value for {flag}");
                usage()
            })
        };
        match flag.as_str() {
            "--base-url" => config.base_url = value("--base-url"),
            "--rooms" => config.rooms = value("--rooms").parse().unwrap_or_else(|_| usage()),
            "--players" => config.players = value("--players").parse().unwrap_or_else(|_| usage()),
            "--hz" => config.hz = value("--hz").parse().unwrap_or_else(|_| usage()),
            "--duration-secs" => config.duration_secs = value("--duration-secs").parse().unwrap_or_else(|_| usage()),
            "--redis-url" => config.redis_url = Some(value("--redis-url")),
            "--help" | "-h" => usage(),
            other => {
                eprintln!("unknown flag {other}");
                usage()
            }
        }
    }
    if !(1..=200).contains(&config.rooms)
        || !(1..=8).contains(&config.players)
        || !(1..=20).contains(&config.hz)
        || !(1..=9).contains(&config.duration_secs)
    {
        eprintln!("rooms must be 1..=200, players 1..=8, hz 1..=20, duration-secs 1..=9 (Fast Tap play window)");
        usage();
    }
    config.base_url = config.base_url.trim_end_matches('/').to_owned();
    config.target = target(&config.base_url).unwrap_or_else(|error| {
        eprintln!("{error}");
        usage()
    });
    config
}

fn parse_env<T: std::str::FromStr>(name: &str, default: T) -> T {
    std::env::var(name)
        .ok()
        .and_then(|value| value.parse().ok())
        .unwrap_or(default)
}

#[derive(Default)]
struct Stats {
    latencies_ms: Mutex<Vec<f64>>,
    schedule_lag_ms: Mutex<Vec<f64>>,
    scheduled: AtomicU64,
    skipped: AtomicU64,
    accepted: AtomicU64,
    rejected: AtomicU64,
    socket_status: Mutex<HashMap<u16, u64>>,
    frames: AtomicU64,
    streams_held: AtomicUsize,
    streams_peak: AtomicUsize,
    streams_converged: AtomicUsize,
    max_live_gap_ms: AtomicU64,
}

impl Stats {
    fn record_ack(&self, latency: Duration, accepted: bool) {
        self.latencies_ms.lock().unwrap().push(latency.as_secs_f64() * 1_000.0);
        if accepted {
            self.accepted.fetch_add(1, Ordering::Relaxed);
        } else {
            self.rejected.fetch_add(1, Ordering::Relaxed);
        }
    }

    fn record_socket(&self, status: u16) {
        *self.socket_status.lock().unwrap().entry(status).or_default() += 1;
    }

    fn stream_opened(&self) {
        let held = self.streams_held.fetch_add(1, Ordering::Relaxed) + 1;
        self.streams_peak.fetch_max(held, Ordering::Relaxed);
    }

    fn stream_closed(&self) {
        self.streams_held.fetch_sub(1, Ordering::Relaxed);
    }
}

#[derive(Clone)]
struct Admission {
    channel: String,
    cookie: String,
}

struct BenchClient {
    http: reqwest::Client,
    base_url: String,
    source: Ipv4Addr,
}

impl BenchClient {
    fn new(base_url: &str, room_index: usize) -> BenchResult<Self> {
        let source = Ipv4Addr::new(127, 0, 0, u8::try_from(room_index + 2)?);
        Ok(Self {
            http: reqwest::Client::builder()
                .local_address(std::net::IpAddr::V4(source))
                .build()?,
            base_url: base_url.to_owned(),
            source,
        })
    }

    fn request(&self, method: reqwest::Method, path: &str) -> reqwest::RequestBuilder {
        self.http
            .request(method, format!("{}{path}", self.base_url))
            .timeout(Duration::from_secs(10))
            .header("accept", "application/json")
    }

    fn authenticated(&self, method: reqwest::Method, path: &str, admission: &Admission) -> reqwest::RequestBuilder {
        self.request(method, path)
            .header("x-party-admission", &admission.channel)
            .header("cookie", &admission.cookie)
    }

    async fn json(&self, response: reqwest::Response) -> BenchResult<Value> {
        let status = response.status();
        let text = response.text().await?;
        if !status.is_success() {
            return Err(format!("unexpected status {status}: {}", &text[..text.len().min(200)]).into());
        }
        Ok(serde_json::from_str(&text)?)
    }

    async fn create_room(&self) -> BenchResult<(String, Admission)> {
        let response = self.request(reqwest::Method::POST, "/api/rooms").send().await?;
        let headers = response.headers().clone();
        let body = self.json(response).await?;
        let code = body["code"].as_str().ok_or("create missing code")?.to_owned();
        let channel = body["room"]["channel"]
            .as_str()
            .ok_or("create missing channel")?
            .to_owned();
        let cookie = cookie_from(&headers)?;
        Ok((code, Admission { channel, cookie }))
    }

    async fn join_room(&self, code: &str) -> BenchResult<(Admission, String)> {
        let response = self
            .request(reqwest::Method::POST, &format!("/api/rooms/{code}/members"))
            .send()
            .await?;
        let headers = response.headers().clone();
        let body = self.json(response).await?;
        let id = body["room"]["own_id"].as_str().ok_or("join missing own_id")?.to_owned();
        let channel = body["room"]["channel"]
            .as_str()
            .ok_or("join missing channel")?
            .to_owned();
        let cookie = cookie_from(&headers)?;
        Ok((Admission { channel, cookie }, id))
    }

    async fn approve(&self, code: &str, host: &Admission, id: &str) -> BenchResult<()> {
        let response = self
            .authenticated(
                reqwest::Method::POST,
                &format!("/api/rooms/{code}/members/{id}/approval"),
                host,
            )
            .send()
            .await?;
        self.json(response).await?;
        Ok(())
    }

    async fn start_round(&self, code: &str, host: &Admission) -> BenchResult<Round> {
        let response = self
            .authenticated(
                reqwest::Method::POST,
                &format!("/api/rooms/{code}/rounds/fast-tap"),
                host,
            )
            .send()
            .await?;
        let body = self.json(response).await?;
        let id = body["round"]["id"].as_str().ok_or("start missing round.id")?.to_owned();
        let starts_at = body["round"]["starts_at"].as_i64().ok_or("start missing starts_at")?;
        let ends_at = body["round"]["ends_at"].as_i64().ok_or("start missing ends_at")?;
        let server_now = body["server_now_ms"].as_i64().ok_or("start missing server_now_ms")?;
        Ok(Round {
            id,
            starts_at,
            ends_at,
            server_now,
            anchor: Instant::now(),
        })
    }

    async fn room(&self, code: &str, host: &Admission) -> BenchResult<Value> {
        let response = self
            .authenticated(reqwest::Method::GET, &format!("/api/rooms/{code}"), host)
            .send()
            .await?;
        self.json(response).await
    }

    async fn close_room(&self, code: &str, host: &Admission) {
        let _ = self
            .authenticated(reqwest::Method::DELETE, &format!("/api/rooms/{code}"), host)
            .send()
            .await;
    }
}

fn cookie_from(headers: &reqwest::header::HeaderMap) -> BenchResult<String> {
    headers
        .get_all(reqwest::header::SET_COOKIE)
        .iter()
        .next()
        .and_then(|value| value.to_str().ok())
        .map(|value| value.split(';').next().unwrap_or_default().to_owned())
        .ok_or_else(|| "admission response missing cookie".into())
}

struct Round {
    id: String,
    starts_at: i64,
    ends_at: i64,
    server_now: i64,
    anchor: Instant,
}

impl Round {
    fn wall(&self, at: i64) -> Instant {
        self.anchor + Duration::from_millis(at.saturating_sub(self.server_now).max(0) as u64)
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Role {
    Host,
    Player,
}

impl Role {
    fn name(self) -> &'static str {
        match self {
            Self::Host => "host",
            Self::Player => "player",
        }
    }
}

struct Wire {
    role: Role,
    code: String,
    channel: String,
    own_id: Option<String>,
    round: String,
    starts_at: i64,
    ends_at: i64,
    live_end: i64,
    start_wall: Instant,
    deadline: Instant,
    period: Duration,
    ticks: u32,
    gap_limit_ms: u64,
    stats: Arc<Stats>,
}

struct Cadence {
    starts_at: i64,
    live_end: i64,
    last: Option<i64>,
    live_frames: u64,
    max_gap_ms: u64,
}

impl Cadence {
    fn new(starts_at: i64, live_end: i64) -> Self {
        Self {
            starts_at,
            live_end,
            last: None,
            live_frames: 0,
            max_gap_ms: 0,
        }
    }

    fn limit_ms(hz: u64) -> u64 {
        (2_000 / hz).max(500)
    }

    fn observe(&mut self, clock: i64) {
        if (self.starts_at..=self.live_end).contains(&clock) {
            let gap = clock.saturating_sub(self.last.unwrap_or(self.starts_at));
            self.max_gap_ms = self.max_gap_ms.max(gap as u64);
            self.last = Some(clock);
            self.live_frames += 1;
        }
    }

    fn finish(&mut self) {
        let gap = self.live_end.saturating_sub(self.last.unwrap_or(self.starts_at));
        self.max_gap_ms = self.max_gap_ms.max(gap as u64);
    }
}

struct SocketReport {
    role: Role,
    own_id: Option<String>,
    terminal: Option<Value>,
    closed: Option<u16>,
    failure: Option<String>,
    live_frames: u64,
    sequence: u32,
    observed_sequence: u32,
    observed_score: u32,
    attempted: u64,
    skipped: u64,
    accepted: u64,
    rejected: u64,
    scheduled: u64,
}

struct Session {
    ws: WebSocketStream<TcpStream>,
    wire: Wire,
    welcomed: bool,
    last_revision: u64,
    last_clock: i64,
    cadence: Cadence,
    terminal: Option<Value>,
    closed: Option<u16>,
    failure: Option<String>,
    in_flight: Option<(u32, Instant)>,
    tick: u32,
    sequence: u32,
    observed_sequence: u32,
    observed_score: u32,
    attempted: u64,
    skipped: u64,
    accepted: u64,
    rejected: u64,
    scheduled: u64,
    frames: u64,
}

impl Session {
    fn new(ws: WebSocketStream<TcpStream>, wire: Wire) -> Self {
        let cadence = Cadence::new(wire.starts_at, wire.live_end);
        Self {
            ws,
            wire,
            welcomed: false,
            last_revision: 0,
            last_clock: i64::MIN,
            cadence,
            terminal: None,
            closed: None,
            failure: None,
            in_flight: None,
            tick: 0,
            sequence: 0,
            observed_sequence: 0,
            observed_score: 0,
            attempted: 0,
            skipped: 0,
            accepted: 0,
            rejected: 0,
            scheduled: 0,
            frames: 0,
        }
    }

    async fn run(mut self) -> SocketReport {
        loop {
            if Instant::now() >= self.wire.deadline {
                self.fail("socket exceeded the terminal deadline");
                break;
            }
            if self.terminal.is_some() {
                if self.closed.is_some() || !self.drain_terminal().await {
                    break;
                }
                continue;
            }
            if self.wire.role == Role::Player && self.in_flight.is_none() && self.tick < self.wire.ticks {
                let due = self.wire.start_wall + self.wire.period * self.tick;
                if Instant::now() >= due {
                    self.scheduled += 1;
                    self.wire.stats.scheduled.fetch_add(1, Ordering::Relaxed);
                    let lag = Instant::now().saturating_duration_since(due);
                    if lag >= self.wire.period {
                        self.skipped += 1;
                        self.wire.stats.skipped.fetch_add(1, Ordering::Relaxed);
                        self.tick += 1;
                        continue;
                    }
                    self.wire
                        .stats
                        .schedule_lag_ms
                        .lock()
                        .unwrap()
                        .push(lag.as_secs_f64() * 1_000.0);
                    let sequence = self.tick + 1;
                    let payload = json!({ "t": "input", "seq": sequence, "value": 0 }).to_string();
                    let started = Instant::now();
                    match tokio::time::timeout(SEND_TIMEOUT, self.ws.send(Message::Text(payload.into()))).await {
                        Ok(Ok(())) => {}
                        Ok(Err(error)) => {
                            self.fail(format!("input send failed: {error}"));
                            break;
                        }
                        Err(_) => {
                            self.fail("input send timed out");
                            break;
                        }
                    }
                    self.in_flight = Some((sequence, started));
                    self.attempted += 1;
                    self.tick += 1;
                    continue;
                }
            }
            let wake = match (self.wire.role, self.in_flight.is_none(), self.tick < self.wire.ticks) {
                (Role::Player, true, true) => {
                    (self.wire.start_wall + self.wire.period * self.tick).min(self.wire.deadline)
                }
                _ => self.wire.deadline,
            };
            tokio::select! {
                biased;
                message = self.ws.next() => {
                    match message {
                        Some(Ok(message)) => {
                            if !self.on_message(message) {
                                break;
                            }
                        }
                        Some(Err(error)) => {
                            self.fail(format!("socket error: {error}"));
                            break;
                        }
                        None => {
                            self.fail("socket transport ended");
                            break;
                        }
                    }
                }
                _ = tokio::time::sleep_until(wake) => {}
            }
        }
        self.finish()
    }

    fn fail(&mut self, reason: impl Into<String>) {
        if self.failure.is_none() {
            self.failure = Some(reason.into());
        }
    }

    async fn drain_terminal(&mut self) -> bool {
        match tokio::time::timeout(CLOSE_DRAIN, self.ws.next()).await {
            Ok(Some(Ok(Message::Close(frame)))) => {
                self.closed = Some(frame.map_or(1005, |frame| frame.code.into()));
                true
            }
            Ok(Some(Ok(Message::Ping(_) | Message::Pong(_) | Message::Frame(_)))) => true,
            Ok(Some(Ok(Message::Text(text)))) => {
                // Late snapshots after the terminal frame are ignored but must still be well formed.
                serde_json::from_str::<Value>(text.as_str()).is_ok()
            }
            Ok(Some(Ok(Message::Binary(_)))) => {
                self.fail("server sent a binary message");
                false
            }
            Ok(Some(Err(error))) => {
                self.fail(format!("socket error while awaiting close: {error}"));
                false
            }
            Ok(None) => {
                self.fail("socket ended without a close frame");
                false
            }
            Err(_) => {
                self.fail("socket did not close after its terminal frame");
                false
            }
        }
    }

    fn on_message(&mut self, message: Message) -> bool {
        match message {
            Message::Text(text) => self.on_text(text.as_str()),
            Message::Close(frame) => {
                self.closed = Some(frame.map_or(1005, |frame| frame.code.into()));
                self.fail("socket closed before its terminal frame");
                false
            }
            Message::Ping(_) | Message::Pong(_) | Message::Frame(_) => true,
            Message::Binary(_) => {
                self.fail("server sent a binary message");
                false
            }
        }
    }

    fn on_text(&mut self, text: &str) -> bool {
        let value: Value = match serde_json::from_str(text) {
            Ok(value) => value,
            Err(error) => {
                self.fail(format!("invalid server message: {error}"));
                return false;
            }
        };
        match value["t"].as_str() {
            Some("welcome") => {
                if self.welcomed {
                    self.fail("duplicate welcome frame");
                    return false;
                }
                self.welcomed = true;
                self.on_snapshot(&value, false)
            }
            Some("frame") => {
                if !self.welcomed {
                    self.fail("frame received before welcome");
                    return false;
                }
                self.on_snapshot(&value, true)
            }
            Some("end") => {
                if !self.welcomed {
                    self.fail("terminal frame received before welcome");
                    return false;
                }
                if !self.on_snapshot(&value, false) {
                    return false;
                }
                match terminal(&value, &self.wire.round, self.wire.ends_at) {
                    Ok(snapshot) => self.terminal = Some(snapshot),
                    Err(reason) => {
                        self.fail(reason);
                        return false;
                    }
                }
                true
            }
            Some("ack") => self.on_ack(&value),
            Some("pong") => true,
            _ => {
                self.fail("unknown server message");
                false
            }
        }
    }

    fn on_snapshot(&mut self, value: &Value, cadence: bool) -> bool {
        let Some(snapshot) = value.get("snapshot") else {
            self.fail("snapshot message missing snapshot");
            return false;
        };
        let revision = snapshot["revision"].as_u64();
        let clock = snapshot["server_now_ms"].as_i64();
        let (Some(revision), Some(clock)) = (revision, clock) else {
            self.fail("snapshot missing revision or clock");
            return false;
        };
        if revision < self.last_revision || clock < self.last_clock {
            self.fail("snapshot revision or clock regressed");
            return false;
        }
        if snapshot["code"].as_str() != Some(self.wire.code.as_str())
            || snapshot["channel"].as_str() != Some(self.wire.channel.as_str())
            || snapshot["role"].as_str() != Some(self.wire.role.name())
            || snapshot["round"]["id"].as_str() != Some(self.wire.round.as_str())
            || snapshot["round"]["game"].as_str() != Some("fast-tap")
        {
            self.fail("snapshot identity does not match the admission");
            return false;
        }
        match (self.wire.role, &self.wire.own_id) {
            (Role::Player, Some(own_id)) => {
                if snapshot["own_id"].as_str() != Some(own_id.as_str()) {
                    self.fail("player snapshot own_id changed");
                    return false;
                }
                if let Some(score) = snapshot["round"]["scores"].as_array().and_then(|scores| {
                    scores
                        .iter()
                        .find(|score| score["id"].as_str() == Some(own_id.as_str()))
                }) {
                    let (Some(sequence), Some(score)) = (score["sequence"].as_u64(), score["score"].as_u64()) else {
                        self.fail("own score missing sequence or score");
                        return false;
                    };
                    let sequence = u32::try_from(sequence).unwrap_or(u32::MAX);
                    let score = u32::try_from(score).unwrap_or(u32::MAX);
                    if sequence < self.observed_sequence || score < self.observed_score {
                        self.fail("own score regressed");
                        return false;
                    }
                    self.observed_sequence = sequence;
                    self.observed_score = score;
                } else {
                    self.fail("player snapshot missing own score");
                    return false;
                }
            }
            (Role::Host, _) => {
                if !snapshot["own_id"].is_null() {
                    self.fail("host snapshot exposed an own_id");
                    return false;
                }
            }
            (Role::Player, None) => {
                self.fail("player session missing own_id");
                return false;
            }
        }
        self.last_revision = revision;
        self.last_clock = clock;
        self.frames += 1;
        if cadence {
            self.cadence.observe(clock);
        }
        true
    }

    fn on_ack(&mut self, value: &Value) -> bool {
        let (Some(sequence), Some(accepted)) = (value["seq"].as_u64(), value["accepted"].as_bool()) else {
            self.fail("ack missing seq or accepted");
            return false;
        };
        let Some((expected, started)) = self.in_flight.take() else {
            self.fail("unexpected acknowledgement");
            return false;
        };
        if u64::from(expected) != sequence {
            self.fail("acknowledgement sequence does not match the in-flight input");
            return false;
        }
        self.wire.stats.record_ack(started.elapsed(), accepted);
        if accepted {
            self.accepted += 1;
            self.sequence = expected;
        } else {
            self.rejected += 1;
        }
        true
    }

    fn finish(mut self) -> SocketReport {
        self.cadence.finish();
        if self.terminal.is_some() && self.in_flight.is_some() {
            self.fail("terminal frame arrived with an unacknowledged input");
        }
        if self.terminal.is_none() {
            self.fail("socket closed before its terminal frame");
        }
        if self.terminal.is_some() && self.closed != Some(1000) {
            self.fail(format!("expected normal close 1000, received {:?}", self.closed));
        }
        if self.cadence.live_frames == 0 {
            self.fail("observer received no live frames");
        }
        if self.cadence.max_gap_ms > self.wire.gap_limit_ms {
            self.fail(format!(
                "observer live frame gap {}ms exceeds {}ms",
                self.cadence.max_gap_ms, self.wire.gap_limit_ms
            ));
        }
        self.wire.stats.frames.fetch_add(self.frames, Ordering::Relaxed);
        self.wire
            .stats
            .max_live_gap_ms
            .fetch_max(self.cadence.max_gap_ms, Ordering::Relaxed);
        SocketReport {
            role: self.wire.role,
            own_id: self.wire.own_id.clone(),
            terminal: self.terminal.clone(),
            closed: self.closed,
            failure: self.failure.clone(),
            live_frames: self.cadence.live_frames,
            sequence: self.sequence,
            observed_sequence: self.observed_sequence,
            observed_score: self.observed_score,
            attempted: self.attempted,
            skipped: self.skipped,
            accepted: self.accepted,
            rejected: self.rejected,
            scheduled: self.scheduled,
        }
    }
}

async fn open_socket(
    target: &Target,
    source: Ipv4Addr,
    code: &str,
    round: &str,
    admission: &Admission,
) -> BenchResult<WebSocketStream<TcpStream>> {
    let address = tokio::net::lookup_host(&target.authority)
        .await?
        .find(SocketAddr::is_ipv4)
        .ok_or("benchmark target must resolve to an IPv4 address")?;
    let stream = tokio::time::timeout(HANDSHAKE_TIMEOUT, async {
        let socket = TcpSocket::new_v4()?;
        socket.bind(SocketAddr::new(source.into(), 0))?;
        let stream = socket.connect(address).await?;
        stream.set_nodelay(true)?;
        Ok::<TcpStream, std::io::Error>(stream)
    })
    .await??;
    let uri = format!("ws://{}/api/rooms/{code}/rounds/{round}/ws", target.authority).parse()?;
    let request = ClientRequestBuilder::new(uri)
        .with_header("Origin", target.origin.clone())
        .with_header("Cookie", admission.cookie.clone())
        .with_sub_protocol(admission.channel.clone())
        .into_client_request()?;
    let (ws, response) =
        tokio::time::timeout(HANDSHAKE_TIMEOUT, tokio_tungstenite::client_async(request, stream)).await??;
    if response.status() != 101 {
        return Err(format!("WebSocket upgrade returned {}", response.status()).into());
    }
    let selected = response
        .headers()
        .get("sec-websocket-protocol")
        .and_then(|value| value.to_str().ok());
    if selected != Some(admission.channel.as_str()) {
        return Err(format!("subprotocol {:?} was not the selected admission channel", selected).into());
    }
    Ok(ws)
}

async fn run_room(config: Config, stats: Arc<Stats>, index: usize) -> BenchResult<()> {
    let client = Arc::new(BenchClient::new(&config.base_url, index)?);
    let (code, host) = client
        .create_room()
        .await
        .map_err(|error| format!("room {index}: create: {error}"))?;
    let result = run_room_inner(&config, client.clone(), stats, &code, &host).await;
    client.close_room(&code, &host).await;
    result.map_err(|error| format!("room {index}: {error}").into())
}

struct Participant {
    admission: Admission,
    own_id: Option<String>,
    role: Role,
}

async fn run_room_inner(
    config: &Config,
    client: Arc<BenchClient>,
    stats: Arc<Stats>,
    code: &str,
    host: &Admission,
) -> BenchResult<()> {
    let mut players = Vec::new();
    for _ in 0..config.players {
        let (admission, id) = client.join_room(code).await?;
        client.approve(code, host, &id).await?;
        players.push((admission, id));
    }
    let round = client.start_round(code, host).await?;
    let start_wall = round.wall(round.starts_at);
    let live_end = round.starts_at + (config.duration_secs * 1_000) as i64;
    let ends_wall = round.wall(round.ends_at);
    let deadline = ends_wall + SESSION_GRACE;
    let collect_deadline = ends_wall + COLLECT_GRACE;
    let period = Duration::from_secs_f64(1.0 / config.hz as f64);
    let ticks = u32::try_from(config.duration_secs * config.hz)?;
    let mut participants: Vec<Participant> = Vec::with_capacity(config.players + 1);
    participants.push(Participant {
        admission: host.clone(),
        own_id: None,
        role: Role::Host,
    });
    for (admission, id) in &players {
        participants.push(Participant {
            admission: admission.clone(),
            own_id: Some(id.clone()),
            role: Role::Player,
        });
    }

    let mut sockets = Vec::with_capacity(participants.len());
    for participant in &participants {
        match open_socket(&config.target, client.source, code, &round.id, &participant.admission).await {
            Ok(socket) => {
                stats.record_socket(101);
                stats.stream_opened();
                sockets.push((participant, socket));
            }
            Err(error) => {
                stats.record_socket(0);
                return Err(format!("WebSocket open failed: {error}").into());
            }
        }
    }

    let mut handles = Vec::with_capacity(sockets.len());
    for (participant, socket) in sockets {
        let wire = Wire {
            role: participant.role,
            code: code.to_owned(),
            channel: participant.admission.channel.clone(),
            own_id: participant.own_id.clone(),
            round: round.id.clone(),
            starts_at: round.starts_at,
            ends_at: round.ends_at,
            live_end,
            start_wall,
            deadline,
            period,
            ticks,
            gap_limit_ms: Cadence::limit_ms(config.hz),
            stats: stats.clone(),
        };
        let session_stats = stats.clone();
        handles.push(tokio::spawn(async move {
            let report = Session::new(socket, wire).run().await;
            session_stats.stream_closed();
            report
        }));
    }

    let mut reports = Vec::with_capacity(handles.len());
    for handle in handles {
        match tokio::time::timeout_at(collect_deadline, handle).await {
            Ok(Ok(report)) => reports.push(report),
            Ok(Err(error)) => return Err(format!("socket task failed: {error}").into()),
            Err(_) => return Err("socket task exceeded the terminal deadline".into()),
        }
    }

    let canonical = client.room(code, host).await?;
    if canonical["server_now_ms"]
        .as_i64()
        .is_none_or(|clock| clock < round.ends_at)
    {
        return Err("canonical read predates the round end".into());
    }
    let expected = normalized_scores(&canonical)?;
    let expected_streams = u64::try_from(participants.len())?;

    for report in &reports {
        if let Some(failure) = &report.failure {
            return Err(format!("{} observer failed: {failure}", report.role.name()).into());
        }
        if report.closed != Some(1000) {
            return Err(format!(
                "{} observer closed with {:?} instead of 1000",
                report.role.name(),
                report.closed
            )
            .into());
        }
        let terminal = report
            .terminal
            .as_ref()
            .ok_or_else(|| format!("{} observer missing terminal frame", report.role.name()))?;
        if normalized_scores(terminal)? != expected {
            return Err(format!(
                "{} observer terminal scores diverged from canonical state",
                report.role.name()
            )
            .into());
        }
        if let Some(own_id) = &report.own_id {
            let (sequence, score) = *expected
                .get(own_id)
                .ok_or_else(|| format!("player {own_id} missing from canonical scores"))?;
            if report.attempted != report.accepted + report.rejected {
                return Err(format!("player {own_id} has an unacknowledged input").into());
            }
            if report.accepted != u64::from(ticks)
                || report.rejected != 0
                || report.skipped != 0
                || report.scheduled != u64::from(ticks)
            {
                return Err(format!(
                    "player {own_id} offered {} scheduled={} attempted={} skipped={} accepted={} rejected={}",
                    ticks, report.scheduled, report.attempted, report.skipped, report.accepted, report.rejected
                )
                .into());
            }
            if report.sequence != sequence {
                return Err(format!(
                    "player {own_id} final accepted sequence {} does not match canonical {sequence}",
                    report.sequence
                )
                .into());
            }
            if report.observed_sequence > sequence {
                return Err(format!("player {own_id} observed a sequence beyond the canonical terminal").into());
            }
            if report.observed_score > score {
                return Err(format!("player {own_id} observed a score beyond the canonical terminal").into());
            }
            if score > u32::try_from(report.accepted)? {
                return Err(format!("player {own_id} canonical score exceeds its acknowledged taps").into());
            }
            if report.live_frames == 0 {
                return Err(format!("player {own_id} observed no live frames").into());
            }
        } else if report.attempted != 0 || report.accepted != 0 {
            return Err("host observer submitted inputs".into());
        }
        stats.streams_converged.fetch_add(1, Ordering::Relaxed);
    }
    if u64::try_from(reports.len())? != expected_streams {
        return Err(format!("converged {} observers but expected {expected_streams}", reports.len()).into());
    }
    Ok(())
}

fn terminal(value: &Value, round: &str, ends_at: i64) -> Result<Value, &'static str> {
    let snapshot = value.get("snapshot").ok_or("terminal frame missing snapshot")?;
    let clock = snapshot["server_now_ms"]
        .as_i64()
        .ok_or("terminal frame missing its snapshot clock")?;
    if clock < ends_at {
        return Err("terminal frame predates the round end");
    }
    let completed = &snapshot["completed_round"];
    if completed["id"].as_str() != Some(round) {
        return Err("terminal frame missing the completed round marker");
    }
    if completed["game"].as_str() != Some("fast-tap") {
        return Err("terminal frame completed a different game");
    }
    Ok(snapshot.clone())
}

fn normalized_scores(value: &Value) -> BenchResult<BTreeMap<String, (u32, u32)>> {
    let scores = value["round"]["scores"]
        .as_array()
        .ok_or("snapshot missing round scores")?;
    let mut normalized = BTreeMap::new();
    for entry in scores {
        let id = entry["id"].as_str().ok_or("score missing id")?.to_owned();
        let sequence = u32::try_from(entry["sequence"].as_u64().ok_or("score missing sequence")?)?;
        let score = u32::try_from(entry["score"].as_u64().ok_or("score missing score")?)?;
        normalized.insert(id, (sequence, score));
    }
    Ok(normalized)
}

fn percentile(sorted: &[f64], percent: f64) -> f64 {
    if sorted.is_empty() {
        return 0.0;
    }
    let rank = ((percent / 100.0) * sorted.len() as f64).ceil() as usize;
    sorted[rank.saturating_sub(1).min(sorted.len() - 1)]
}

fn format_counts(counts: &HashMap<u16, u64>) -> String {
    let mut entries: Vec<_> = counts.iter().collect();
    entries.sort_by_key(|(status, _)| **status);
    entries
        .iter()
        .map(|(status, count)| format!("{status}:{count}"))
        .collect::<Vec<_>>()
        .join(" ")
}

struct RedisSnapshot {
    total: u64,
    commands: HashMap<String, u64>,
}

fn parse_redis_info(info: &str) -> BenchResult<RedisSnapshot> {
    let mut total = None;
    let mut commands = HashMap::new();
    for line in info.lines() {
        if let Some(value) = line.strip_prefix("total_commands_processed:") {
            total = Some(value.parse()?);
        } else if let Some((command, values)) = line.strip_prefix("cmdstat_").and_then(|line| line.split_once(':')) {
            let calls = values
                .split(',')
                .find_map(|value| value.strip_prefix("calls="))
                .ok_or("commandstats missing calls")?;
            commands.insert(command.to_owned(), calls.parse()?);
        }
    }
    Ok(RedisSnapshot {
        total: total.ok_or("INFO stats missing total_commands_processed")?,
        commands,
    })
}

async fn redis_snapshot(redis_url: &str) -> BenchResult<RedisSnapshot> {
    let rest = redis_url
        .strip_prefix("redis://")
        .ok_or("redis url must start with redis://")?;
    let authority = rest.split('/').next().ok_or("missing Redis authority")?;
    let (password, hostport) = match authority.rsplit_once('@') {
        Some((userinfo, hostport)) => {
            let password = userinfo.split_once(':').map_or("", |(_, password)| password);
            (password, hostport)
        }
        None => ("", authority),
    };
    let addr = if hostport.contains(':') {
        hostport.to_owned()
    } else {
        format!("{hostport}:6379")
    };
    tokio::time::timeout(Duration::from_secs(3), async {
        let mut stream = BufReader::new(TcpStream::connect(&addr).await?);
        if !password.is_empty() {
            stream
                .write_all(format!("*2\r\n$4\r\nAUTH\r\n${}\r\n{password}\r\n", password.len()).as_bytes())
                .await?;
            let mut response = String::new();
            stream.read_line(&mut response).await?;
            if response != "+OK\r\n" {
                return Err("Redis AUTH failed".into());
            }
        }
        stream.write_all(b"INFO stats commandstats\r\n").await?;
        let mut header = String::new();
        stream.read_line(&mut header).await?;
        let length: usize = header
            .strip_prefix('$')
            .ok_or("invalid Redis INFO response")?
            .trim_end()
            .parse()?;
        if length > 2 * 1024 * 1024 {
            return Err("oversized Redis INFO response".into());
        }
        let mut body = vec![0; length];
        stream.read_exact(&mut body).await?;
        let mut terminator = [0; 2];
        stream.read_exact(&mut terminator).await?;
        if terminator != *b"\r\n" {
            return Err("invalid Redis INFO terminator".into());
        }
        parse_redis_info(std::str::from_utf8(&body)?)
    })
    .await?
}

#[tokio::main(flavor = "multi_thread")]
async fn main() -> BenchResult<()> {
    let config = parse_config();
    let stats = Arc::new(Stats::default());
    let redis_before = match &config.redis_url {
        Some(url) => Some(redis_snapshot(url).await?),
        None => None,
    };
    let started = Instant::now();
    let mut handles = Vec::new();
    for index in 0..config.rooms {
        let config = config.clone();
        let stats = stats.clone();
        handles.push(tokio::spawn(async move { run_room(config, stats, index).await }));
    }
    let mut failures = 0usize;
    for handle in handles {
        match handle.await {
            Ok(Ok(())) => {}
            Ok(Err(error)) => {
                failures += 1;
                eprintln!("room failed: {error}");
            }
            Err(error) => {
                failures += 1;
                eprintln!("room task failed: {error}");
            }
        }
    }
    let elapsed = started.elapsed();
    let redis_after = match &config.redis_url {
        Some(url) => Some(redis_snapshot(url).await?),
        None => None,
    };
    let mut latencies = stats.latencies_ms.lock().unwrap().clone();
    latencies.sort_by(f64::total_cmp);
    let p50 = percentile(&latencies, 50.0);
    let p95 = percentile(&latencies, 95.0);
    let p99 = percentile(&latencies, 99.0);
    let socket_status = stats.socket_status.lock().unwrap().clone();
    let planned = config.rooms as u64 * config.players as u64 * config.hz * config.duration_secs;
    let scheduled = stats.scheduled.load(Ordering::Relaxed);
    let skipped = stats.skipped.load(Ordering::Relaxed);
    let accepted = stats.accepted.load(Ordering::Relaxed);
    let rejected = stats.rejected.load(Ordering::Relaxed);
    let streams_expected = (config.rooms * (config.players + 1)) as u64;
    let streams_opened = socket_status.get(&101).copied().unwrap_or_default();
    let streams_converged = stats.streams_converged.load(Ordering::Relaxed) as u64;
    let mut schedule_lag = stats.schedule_lag_ms.lock().unwrap().clone();
    schedule_lag.sort_by(f64::total_cmp);
    let schedule_p99 = percentile(&schedule_lag, 99.0);
    let qualified = failures == 0
        && scheduled == planned
        && skipped == 0
        && accepted == planned
        && rejected == 0
        && streams_opened == streams_expected
        && streams_converged == streams_expected
        && p99 < 25.0;
    let redis_report = match (redis_before, redis_after) {
        (Some(before), Some(after)) => {
            let delta = after.total.saturating_sub(before.total);
            let commands: HashMap<_, _> = after
                .commands
                .into_iter()
                .filter_map(|(name, calls)| {
                    let count = calls.saturating_sub(before.commands.get(&name).copied().unwrap_or_default());
                    (count > 0).then_some((name, count))
                })
                .collect();
            let ops_per_sec = delta as f64 / elapsed.as_secs_f64().max(0.001);
            Some(json!({
                "total_commands_delta": delta,
                "command_calls_delta": commands,
                "ops_per_sec": ops_per_sec,
                "ops_per_sec_per_room": ops_per_sec / config.rooms.max(1) as f64,
            }))
        }
        _ => None,
    };
    println!("multiplayer-load benchmark");
    println!(
        "base_url={} rooms={} players_per_room={} hz={} duration_secs={}",
        config.base_url, config.rooms, config.players, config.hz, config.duration_secs
    );
    println!(
        "elapsed_secs={:.3} rooms_failed={} inputs={}",
        elapsed.as_secs_f64(),
        failures,
        accepted + rejected
    );
    println!("input_ack_latency_ms p50={p50:.2} p95={p95:.2} p99={p99:.2}");
    println!(
        "planned={planned} scheduled={scheduled} attempted={} skipped={skipped} accepted={accepted} rejected={rejected} schedule_lag_p99_ms={schedule_p99:.2} qualified={qualified}",
        accepted + rejected
    );
    println!("ws_open_status_counts {}", format_counts(&socket_status));
    println!(
        "ws_streams_peak={} converged={} frames={} max_live_gap_ms={}",
        stats.streams_peak.load(Ordering::Relaxed),
        streams_converged,
        stats.frames.load(Ordering::Relaxed),
        stats.max_live_gap_ms.load(Ordering::Relaxed)
    );
    if let Some(report) = &redis_report {
        println!(
            "redis_commands_delta={} ops_per_sec={} ops_per_sec_per_room={:.2}",
            report["total_commands_delta"],
            report["ops_per_sec"].as_f64().unwrap_or(0.0),
            report["ops_per_sec_per_room"].as_f64().unwrap_or(0.0)
        );
    }
    println!(
        "REPORT_JSON={}",
        json!({
            "config": {
                "base_url": config.base_url,
                "rooms": config.rooms,
                "players_per_room": config.players,
                "hz": config.hz,
                "duration_secs": config.duration_secs,
            },
            "transport": "websocket",
            "elapsed_secs": elapsed.as_secs_f64(),
            "rooms_failed": failures,
            "inputs": accepted + rejected,
            "planned": planned,
            "scheduled": scheduled,
            "skipped": skipped,
            "accepted": accepted,
            "rejected": rejected,
            "schedule_lag_p99_ms": schedule_p99,
            "qualified": qualified,
            "input_ack_latency_ms": { "p50": p50, "p95": p95, "p99": p99 },
            "ws_open_status_counts": socket_status,
            "ws_streams_peak": stats.streams_peak.load(Ordering::Relaxed),
            "ws_streams_converged": streams_converged,
            "ws_max_live_gap_ms": stats.max_live_gap_ms.load(Ordering::Relaxed),
            "ws_frames": stats.frames.load(Ordering::Relaxed),
            "redis": redis_report,
        })
    );
    if !qualified {
        return Err("multiplayer workload did not meet correctness, completeness or p99 qualification".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn redis_info_reports_total_and_individual_commands() {
        let snapshot = parse_redis_info(
            "# Stats\r\ntotal_commands_processed:100\r\n# Commandstats\r\ncmdstat_hmget:calls=40,usec=100\r\ncmdstat_eval:calls=30,usec=10\r\n",
        )
        .unwrap();
        assert_eq!(snapshot.total, 100);
        assert_eq!(snapshot.commands["hmget"], 40);
        assert_eq!(snapshot.commands["eval"], 30);
        assert!(parse_redis_info("cmdstat_eval:calls=1").is_err());
    }

    #[test]
    fn percentiles_use_nearest_rank_and_expose_the_tail() {
        let values: Vec<_> = (1..=100).map(f64::from).collect();
        assert_eq!(percentile(&values, 50.0), 50.0);
        assert_eq!(percentile(&values, 99.0), 99.0);
        assert_eq!(percentile(&[], 99.0), 0.0);
    }

    #[test]
    fn target_accepts_only_a_plain_http_origin() {
        let origin = target("http://127.0.0.1:8000").unwrap();
        assert_eq!(origin.authority, "127.0.0.1:8000");
        assert_eq!(origin.origin, "http://127.0.0.1:8000");
        assert!(target("https://games.example").is_err());
        assert!(target("http://127.0.0.1:8000/api").is_err());
        assert!(target("http://user@127.0.0.1:8000").is_err());
    }

    #[test]
    fn cadence_tracks_live_gaps_and_bounds_the_tail() {
        let starts_at = 1_000;
        let live_end = 2_000;
        let mut cadence = Cadence::new(starts_at, live_end);
        cadence.observe(900);
        cadence.observe(2_500);
        cadence.observe(1_100);
        cadence.observe(1_350);
        cadence.finish();
        assert_eq!(cadence.live_frames, 2);
        assert_eq!(cadence.max_gap_ms, 650);
        assert_eq!(Cadence::limit_ms(10), 500);
        assert_eq!(Cadence::limit_ms(20), 500);
        assert_eq!(Cadence::limit_ms(4), 500);

        let mut starved = Cadence::new(starts_at, live_end);
        starved.finish();
        assert_eq!(starved.live_frames, 0);
        assert_eq!(starved.max_gap_ms, 1_000);
    }

    #[test]
    fn terminal_envelope_yields_the_inner_snapshot_for_convergence() {
        let player = "0193fced-4f35-7000-8000-000000000002";
        let round = "0193fced-4f35-7000-8000-000000000003";
        let envelope = json!({
            "t": "end",
            "snapshot": {
                "code": "PLAY",
                "revision": 42,
                "expires_at": 20_000,
                "role": "player",
                "channel": "rooms.PLAY.0193fced-4f35-7000-8000-000000000001.0193fced-4f35-7000-8000-000000000002",
                "locked": false,
                "players": [{ "id": player, "number": 1 }],
                "pending": [],
                "displays": [],
                "own_id": player,
                "pair": null,
                "round": {
                    "game": "fast-tap",
                    "id": round,
                    "starts_at": 1_000,
                    "ends_at": 11_000,
                    "next_refresh_at": null,
                    "scores": [{ "id": player, "number": 1, "score": 5, "sequence": 6 }],
                    "data": {}
                },
                "completed_round": {
                    "game": "fast-tap",
                    "game_version": "1.0.0",
                    "id": round,
                    "ends_at": 11_000,
                    "outcome": {
                        "relationship": "competitive",
                        "scores": [{ "id": player, "number": 1, "score": 5, "sequence": 6, "rank": 1 }]
                    }
                },
                "playlist": null,
                "server_now_ms": 11_010,
                "next_admission_expiry_at": null
            }
        });

        assert!(envelope["server_now_ms"].is_null());
        let snapshot = terminal(&envelope, round, 11_000).unwrap();
        assert_eq!(snapshot["server_now_ms"], 11_010);
        assert_eq!(snapshot["completed_round"]["id"], round);
        assert_eq!(normalized_scores(&snapshot).unwrap()[player], (6, 5));
        assert!(normalized_scores(&envelope).is_err());
        assert!(terminal(&envelope, "0193fced-4f35-7000-8000-000000000099", 11_000).is_err());
        assert!(terminal(&envelope, round, 11_011).is_err());

        let mut missing = envelope.clone();
        missing["snapshot"]["completed_round"] = Value::Null;
        assert!(terminal(&missing, round, 11_000).is_err());
        let mut other_game = envelope;
        other_game["snapshot"]["completed_round"]["game"] = json!("pulse-dash");
        assert!(terminal(&other_game, round, 11_000).is_err());
    }
}
