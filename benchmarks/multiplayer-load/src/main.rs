use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use futures_util::StreamExt;
use serde_json::Value;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::TcpStream;
use tokio::time::Instant;

type BenchResult<T> = Result<T, Box<dyn std::error::Error + Send + Sync>>;

#[derive(Clone, Debug)]
struct Config {
    base_url: String,
    rooms: usize,
    players: usize,
    hz: u64,
    duration_secs: u64,
    redis_url: Option<String>,
}

fn usage() -> ! {
    eprintln!(
        "usage: multiplayer-load [--base-url URL] [--rooms N] [--players N] [--hz N] [--duration-secs N] [--redis-url URL]\n\
         defaults: --base-url http://127.0.0.1:8000 --rooms 20 --players 8 --hz 10 --duration-secs 8\n\
         env equivalents: MULTIPLAYER_LOAD_BASE_URL, MULTIPLAYER_LOAD_ROOMS, MULTIPLAYER_LOAD_PLAYERS, MULTIPLAYER_LOAD_HZ, MULTIPLAYER_LOAD_DURATION_SECS, MULTIPLAYER_LOAD_REDIS_URL"
    );
    std::process::exit(2);
}

fn parse_config() -> Config {
    let mut config = Config {
        base_url: std::env::var("MULTIPLAYER_LOAD_BASE_URL").unwrap_or_else(|_| "http://127.0.0.1:8000".to_owned()),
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
    input_status: Mutex<HashMap<u16, u64>>,
    sse_status: Mutex<HashMap<u16, u64>>,
    frames: AtomicU64,
    keepalives: AtomicU64,
    streams_held: AtomicUsize,
    streams_peak: AtomicUsize,
    streams_converged: AtomicUsize,
    max_live_gap_ms: AtomicU64,
}

impl Stats {
    fn record_input(&self, status: u16, latency: Duration) {
        *self.input_status.lock().unwrap().entry(status).or_default() += 1;
        self.latencies_ms.lock().unwrap().push(latency.as_secs_f64() * 1_000.0);
    }

    fn record_sse_open(&self, status: u16) {
        *self.sse_status.lock().unwrap().entry(status).or_default() += 1;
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
}

impl BenchClient {
    fn new(base_url: &str, room_index: usize) -> BenchResult<Self> {
        let source = std::net::IpAddr::V4(std::net::Ipv4Addr::new(127, 0, 0, (room_index + 2) as u8));
        Ok(Self {
            http: reqwest::Client::builder().local_address(source).build()?,
            base_url: base_url.to_owned(),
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

    async fn start_round(&self, code: &str, host: &Admission) -> BenchResult<(String, i64, i64)> {
        let response = self
            .authenticated(
                reqwest::Method::POST,
                &format!("/api/rooms/{code}/rounds/fast-tap"),
                host,
            )
            .send()
            .await?;
        let body = self.json(response).await?;
        let round_id = body["round"]["id"].as_str().ok_or("start missing round.id")?.to_owned();
        let starts_at = body["round"]["starts_at"].as_i64().ok_or("start missing starts_at")?;
        let server_now = body["server_now_ms"].as_i64().ok_or("start missing server_now_ms")?;
        Ok((round_id, starts_at, server_now))
    }

    async fn input(
        &self,
        code: &str,
        round_id: &str,
        admission: &Admission,
        sequence: u32,
        stats: &Stats,
    ) -> BenchResult<Option<u32>> {
        let started = Instant::now();
        let response = self
            .authenticated(
                reqwest::Method::POST,
                &format!("/api/rooms/{code}/rounds/{round_id}/inputs/{sequence}/0"),
                admission,
            )
            .send()
            .await;
        let response = match response {
            Ok(response) => response,
            Err(error) => {
                stats.record_input(0, started.elapsed());
                return Err(error.into());
            }
        };
        let status = response.status().as_u16();
        let body = response.text().await;
        stats.record_input(status, started.elapsed());
        let body = body?;
        if status != 200 {
            return Ok(None);
        }
        let ack: Value = serde_json::from_str(&body)?;
        if ack["sequence"].as_u64() != Some(u64::from(sequence))
            || ack["revision"].as_u64().is_none()
            || ack.get("round").is_some()
        {
            return Err("invalid realtime acknowledgement".into());
        }
        let score = ack["score"].as_u64().ok_or("acknowledgement missing score")?;
        if score > u64::from(sequence) {
            return Err("score exceeds sequence".into());
        }
        Ok(Some(score as u32))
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

async fn stream_task(
    http: reqwest::Client,
    config: Config,
    code: String,
    round_id: String,
    admission: Admission,
    stats: Arc<Stats>,
) -> BenchResult<Value> {
    let request = http
        .get(format!("{}/api/rooms/{code}/rounds/{round_id}/frames", config.base_url))
        .timeout(Duration::from_secs(18))
        .header("accept", "text/event-stream")
        .header("x-party-admission", &admission.channel)
        .header("cookie", &admission.cookie);
    let response = match request.send().await {
        Ok(response) => response,
        Err(error) => {
            stats.record_sse_open(0);
            return Err(error.into());
        }
    };
    let status = response.status().as_u16();
    stats.record_sse_open(status);
    if status != 200 {
        return Err(format!("SSE returned {status}").into());
    }
    if !response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| value.starts_with("text/event-stream"))
    {
        return Err("invalid SSE content type".into());
    }
    stats.stream_opened();
    let result: BenchResult<Value> = async {
        let mut buffer = Vec::new();
        let mut stream = response.bytes_stream();
        let mut previous = None;
        let mut last = None;
        let mut live_frames = 0;
        let mut last_live_clock = None;
        let mut max_live_gap = 0;
        while let Some(chunk) = stream.next().await {
            buffer.extend_from_slice(&chunk?);
            while let Some(end) = buffer.windows(2).position(|pair| pair == b"\n\n") {
                let frame = std::str::from_utf8(&buffer[..end])?;
                if frame.starts_with(':') {
                    stats.keepalives.fetch_add(1, Ordering::Relaxed);
                } else {
                    let data = frame
                        .strip_prefix("event: update\ndata: ")
                        .ok_or("invalid SSE frame")?;
                    let snapshot: Value = serde_json::from_str(data)?;
                    let revision = snapshot["revision"].as_u64().ok_or("missing SSE revision")?;
                    let clock = snapshot["server_now_ms"].as_i64().ok_or("missing SSE clock")?;
                    if snapshot["code"].as_str() != Some(code.as_str())
                        || snapshot["channel"].as_str() != Some(admission.channel.as_str())
                        || snapshot["round"]["id"].as_str() != Some(round_id.as_str())
                        || previous.is_some_and(|(rev, time)| revision < rev || clock < time)
                    {
                        return Err("invalid SSE identity or ordering".into());
                    }
                    previous = Some((revision, clock));
                    let starts = snapshot["round"]["starts_at"].as_i64().ok_or("missing round start")?;
                    let live_end = starts + (config.duration_secs * 1_000) as i64;
                    if (starts..=live_end).contains(&clock) {
                        let gap = clock - last_live_clock.unwrap_or(starts);
                        max_live_gap = max_live_gap.max(gap);
                        last_live_clock = Some(clock);
                        live_frames += 1;
                    }
                    stats.frames.fetch_add(1, Ordering::Relaxed);
                    last = Some(snapshot);
                }
                buffer.drain(..end + 2);
            }
            if buffer.len() > 128 * 1024 {
                return Err("oversized SSE frame".into());
            }
        }
        if !buffer.is_empty() {
            return Err("incomplete SSE frame".into());
        }
        let last = last.ok_or("SSE returned no snapshots")?;
        let clock = last["server_now_ms"].as_i64().ok_or("missing final SSE clock")?;
        let end = last["round"]["ends_at"].as_i64().ok_or("missing round end")?;
        if clock < end {
            return Err("SSE ended before the terminal snapshot".into());
        }
        let starts = last["round"]["starts_at"].as_i64().ok_or("missing round start")?;
        let live_end = starts + (config.duration_secs * 1_000) as i64;
        max_live_gap = max_live_gap.max(live_end - last_live_clock.unwrap_or(starts));
        stats.max_live_gap_ms.fetch_max(max_live_gap as u64, Ordering::Relaxed);
        let gap_limit = (2_000 / config.hz).max(500) as i64;
        if live_frames == 0 || max_live_gap > gap_limit {
            return Err(format!("SSE live frame gap {max_live_gap}ms exceeds {gap_limit}ms or no live data").into());
        }
        Ok(last)
    }
    .await;
    stats.stream_closed();
    result
}

async fn run_room(config: Config, stats: Arc<Stats>, index: usize) -> BenchResult<()> {
    let client = Arc::new(BenchClient::new(&config.base_url, index)?);
    let (code, host) = client
        .create_room()
        .await
        .map_err(|e| format!("room {index}: create: {e}"))?;
    let result = run_room_inner(&config, client.clone(), stats, &code, &host).await;
    client.close_room(&code, &host).await;
    result.map_err(|e| format!("room {index}: {e}").into())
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
    let (round_id, starts_at, server_now) = client.start_round(code, host).await?;

    let mut stream_handles = Vec::new();
    for admission in std::iter::once(host.clone()).chain(players.iter().map(|(admission, _)| admission.clone())) {
        stream_handles.push(tokio::spawn(stream_task(
            client.http.clone(),
            config.clone(),
            code.to_owned(),
            round_id.clone(),
            admission,
            stats.clone(),
        )));
    }

    let wait_ms = starts_at - server_now;
    if wait_ms > 0 {
        tokio::time::sleep(Duration::from_millis(wait_ms as u64)).await;
    }
    let start = Instant::now();
    let period = Duration::from_secs_f64(1.0 / config.hz as f64);
    let ticks = (config.duration_secs * config.hz) as u32;
    let mut input_handles = Vec::new();
    for (admission, id) in &players {
        let client = client.clone();
        let stats = stats.clone();
        let code = code.to_owned();
        let round_id = round_id.clone();
        let admission = admission.clone();
        let id = id.clone();
        input_handles.push(tokio::spawn(async move {
            let mut sequence = 0;
            let mut score = 0;
            let mut failed = false;
            for tick in 0..ticks {
                stats.scheduled.fetch_add(1, Ordering::Relaxed);
                let scheduled_at = start + period * tick;
                tokio::time::sleep_until(scheduled_at).await;
                let lag = Instant::now().saturating_duration_since(scheduled_at);
                if lag >= period {
                    stats.skipped.fetch_add(1, Ordering::Relaxed);
                    continue;
                }
                stats.schedule_lag_ms.lock().unwrap().push(lag.as_secs_f64() * 1_000.0);
                match client.input(&code, &round_id, &admission, tick + 1, &stats).await {
                    Ok(Some(next)) if next >= score => {
                        sequence = tick + 1;
                        score = next;
                        stats.accepted.fetch_add(1, Ordering::Relaxed);
                    }
                    Ok(_) => failed = true,
                    Err(error) => {
                        eprintln!("input failed: {error}");
                        failed = true;
                    }
                }
            }
            (id, sequence, score, failed)
        }));
    }
    let mut expected = Vec::new();
    let mut failed = false;
    for handle in input_handles {
        match handle.await {
            Ok((id, sequence, score, input_failed)) => {
                expected.push((id, sequence, score));
                failed |= input_failed || sequence == 0;
            }
            Err(error) => {
                eprintln!("input task failed: {error}");
                failed = true;
            }
        }
    }
    for handle in stream_handles {
        match handle.await {
            Ok(Ok(snapshot)) => {
                let Some(scores) = snapshot["round"]["scores"].as_array() else {
                    failed = true;
                    continue;
                };
                if scores.len() != expected.len()
                    || !expected.iter().all(|(id, sequence, score)| {
                        scores.iter().any(|entry| {
                            entry["id"].as_str() == Some(id.as_str())
                                && entry["sequence"].as_u64() == Some(u64::from(*sequence))
                                && entry["score"].as_u64() == Some(u64::from(*score))
                        })
                    })
                {
                    failed = true;
                } else {
                    stats.streams_converged.fetch_add(1, Ordering::Relaxed);
                }
            }
            Ok(Err(error)) => {
                eprintln!("SSE observer failed: {error}");
                failed = true;
            }
            Err(error) => {
                eprintln!("SSE task failed: {error}");
                failed = true;
            }
        }
    }
    if failed {
        return Err("input or SSE convergence qualification failed".into());
    }
    Ok(())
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
    latencies.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let p50 = percentile(&latencies, 50.0);
    let p95 = percentile(&latencies, 95.0);
    let p99 = percentile(&latencies, 99.0);
    let input_status = stats.input_status.lock().unwrap().clone();
    let sse_status = stats.sse_status.lock().unwrap().clone();
    let total_inputs: u64 = input_status.values().sum();
    let planned = config.rooms as u64 * config.players as u64 * config.hz * config.duration_secs;
    let scheduled = stats.scheduled.load(Ordering::Relaxed);
    let skipped = stats.skipped.load(Ordering::Relaxed);
    let accepted = stats.accepted.load(Ordering::Relaxed);
    let streams_expected = (config.rooms * (config.players + 1)) as u64;
    let streams_opened = sse_status.get(&200).copied().unwrap_or_default();
    let streams_converged = stats.streams_converged.load(Ordering::Relaxed) as u64;
    let mut schedule_lag = stats.schedule_lag_ms.lock().unwrap().clone();
    schedule_lag.sort_by(f64::total_cmp);
    let schedule_p99 = percentile(&schedule_lag, 99.0);
    let qualified = failures == 0
        && scheduled == planned
        && skipped == 0
        && total_inputs == planned
        && accepted == planned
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
            Some(serde_json::json!({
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
        total_inputs
    );
    println!("input_latency_ms p50={p50:.2} p95={p95:.2} p99={p99:.2}");
    println!(
        "planned={planned} scheduled={scheduled} attempted={total_inputs} skipped={skipped} accepted={accepted} schedule_lag_p99_ms={schedule_p99:.2} qualified={qualified}"
    );
    println!("input_status_counts {}", format_counts(&input_status));
    println!("sse_open_status_counts {}", format_counts(&sse_status));
    println!(
        "sse_streams_peak={} frames={} keepalives={}",
        stats.streams_peak.load(Ordering::Relaxed),
        stats.frames.load(Ordering::Relaxed),
        stats.keepalives.load(Ordering::Relaxed)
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
        serde_json::json!({
            "config": {
                "base_url": config.base_url,
                "rooms": config.rooms,
                "players_per_room": config.players,
                "hz": config.hz,
                "duration_secs": config.duration_secs,
            },
            "elapsed_secs": elapsed.as_secs_f64(),
            "rooms_failed": failures,
            "inputs": total_inputs,
            "planned": planned,
            "scheduled": scheduled,
            "skipped": skipped,
            "accepted": accepted,
            "failed_inputs": total_inputs - accepted,
            "schedule_lag_p99_ms": schedule_p99,
            "qualified": qualified,
            "input_latency_ms": { "p50": p50, "p95": p95, "p99": p99 },
            "input_status_counts": input_status,
            "sse_open_status_counts": sse_status,
            "sse_streams_peak": stats.streams_peak.load(Ordering::Relaxed),
            "sse_streams_converged": streams_converged,
            "sse_max_live_gap_ms": stats.max_live_gap_ms.load(Ordering::Relaxed),
            "sse_frames": stats.frames.load(Ordering::Relaxed),
            "sse_keepalives": stats.keepalives.load(Ordering::Relaxed),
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
}
