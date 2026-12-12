use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use futures_util::StreamExt;
use serde_json::Value;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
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
    input_status: Mutex<HashMap<u16, u64>>,
    sse_status: Mutex<HashMap<u16, u64>>,
    frames: AtomicU64,
    keepalives: AtomicU64,
    streams_held: AtomicUsize,
    streams_peak: AtomicUsize,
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

    async fn input(&self, code: &str, round_id: &str, admission: &Admission, sequence: u32) -> BenchResult<u16> {
        let response = self
            .authenticated(
                reqwest::Method::POST,
                &format!("/api/rooms/{code}/rounds/{round_id}/inputs/{sequence}/0"),
                admission,
            )
            .send()
            .await?;
        let status = response.status().as_u16();
        let _ = response.text().await;
        Ok(status)
    }

    async fn input_timed(&self, code: &str, round_id: &str, admission: &Admission, sequence: u32, stats: &Stats) {
        let started = Instant::now();
        match self.input(code, round_id, admission, sequence).await {
            Ok(status) => stats.record_input(status, started.elapsed()),
            Err(_) => stats.record_input(0, started.elapsed()),
        }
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
    base_url: String,
    code: String,
    round_id: String,
    admission: Admission,
    stats: Arc<Stats>,
) {
    let request = http
        .get(format!("{base_url}/api/rooms/{code}/rounds/{round_id}/frames"))
        .header("accept", "text/event-stream")
        .header("x-party-admission", &admission.channel)
        .header("cookie", &admission.cookie);
    let response = match request.send().await {
        Ok(response) => response,
        Err(_) => {
            stats.record_sse_open(0);
            return;
        }
    };
    let status = response.status().as_u16();
    stats.record_sse_open(status);
    if status != 200 {
        let _ = response.text().await;
        return;
    }
    stats.stream_opened();
    let mut buffer = String::new();
    let mut stream = response.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let Ok(chunk) = chunk else { break };
        buffer.push_str(&String::from_utf8_lossy(&chunk));
        while let Some(end) = buffer.find("\n\n") {
            let frame = buffer[..end].to_owned();
            buffer.drain(..end + 2);
            if frame.starts_with(':') {
                stats.keepalives.fetch_add(1, Ordering::Relaxed);
            } else if frame.starts_with("event:") || frame.starts_with("data:") {
                stats.frames.fetch_add(1, Ordering::Relaxed);
            }
        }
        if buffer.len() > 256 * 1024 {
            break;
        }
    }
    stats.stream_closed();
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
        players.push(admission);
    }
    let (round_id, starts_at, server_now) = client.start_round(code, host).await?;

    let mut stream_handles = Vec::new();
    for admission in std::iter::once(host.clone()).chain(players.iter().cloned()) {
        stream_handles.push(tokio::spawn(stream_task(
            client.http.clone(),
            client.base_url.clone(),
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
    let stop = Instant::now() + Duration::from_secs(config.duration_secs);
    let mut input_handles = Vec::new();
    for admission in &players {
        let client = client.clone();
        let stats = stats.clone();
        let code = code.to_owned();
        let round_id = round_id.clone();
        let admission = admission.clone();
        let hz = config.hz;
        input_handles.push(tokio::spawn(async move {
            let mut ticker = tokio::time::interval(Duration::from_millis(1_000 / hz.max(1)));
            ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            let mut sequence = 0u32;
            loop {
                ticker.tick().await;
                if Instant::now() >= stop {
                    break;
                }
                sequence += 1;
                client.input_timed(&code, &round_id, &admission, sequence, &stats).await;
            }
        }));
    }
    for handle in input_handles {
        let _ = handle.await;
    }
    for handle in &stream_handles {
        handle.abort();
    }
    for handle in stream_handles {
        let _ = handle.await;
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

async fn redis_total_commands(redis_url: &str) -> BenchResult<u64> {
    let rest = redis_url
        .strip_prefix("redis://")
        .ok_or("redis url must start with redis://")?;
    let (authority, _db) = match rest.split_once('/') {
        Some((authority, _)) => (authority, ()),
        None => (rest, ()),
    };
    let (password, hostport) = match authority.rsplit_once('@') {
        Some((userinfo, hostport)) => {
            let password = userinfo.split(':').nth(1).unwrap_or_default().to_owned();
            (password, hostport.to_owned())
        }
        None => (String::new(), authority.to_owned()),
    };
    let addr = if hostport.contains(':') {
        hostport
    } else {
        format!("{hostport}:6379")
    };
    let mut stream = TcpStream::connect(&addr).await?;
    if !password.is_empty() {
        stream.write_all(format!("AUTH {password}\r\n").as_bytes()).await?;
        read_line(&mut stream).await?;
    }
    stream.write_all(b"INFO stats\r\n").await?;
    let mut buffer = Vec::new();
    let deadline = Instant::now() + Duration::from_secs(3);
    while Instant::now() < deadline {
        let mut chunk = [0u8; 4096];
        match tokio::time::timeout(Duration::from_millis(500), stream.read(&mut chunk)).await {
            Ok(Ok(0)) => break,
            Ok(Ok(read)) => {
                buffer.extend_from_slice(&chunk[..read]);
                let text = String::from_utf8_lossy(&buffer);
                if let Some(pos) = text.find("total_commands_processed:") {
                    let rest = &text[pos + "total_commands_processed:".len()..];
                    let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
                    if !digits.is_empty() && rest[digits.len()..].starts_with("\r\n") {
                        return Ok(digits.parse()?);
                    }
                }
            }
            _ => break,
        }
    }
    Err("INFO stats response missing total_commands_processed".into())
}

async fn read_line(stream: &mut TcpStream) -> BenchResult<()> {
    let mut buffer = [0u8; 128];
    let _ = tokio::time::timeout(Duration::from_secs(2), stream.read(&mut buffer)).await;
    Ok(())
}

#[tokio::main(flavor = "multi_thread")]
async fn main() -> BenchResult<()> {
    let config = parse_config();
    let stats = Arc::new(Stats::default());
    let redis_before = match &config.redis_url {
        Some(url) => Some(redis_total_commands(url).await?),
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
        Some(url) => Some(redis_total_commands(url).await?),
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
    let redis_report = match (redis_before, redis_after) {
        (Some(before), Some(after)) => {
            let delta = after.saturating_sub(before);
            let ops_per_sec = delta as f64 / elapsed.as_secs_f64().max(0.001);
            Some(serde_json::json!({
                "total_commands_delta": delta,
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
            "input_latency_ms": { "p50": p50, "p95": p95, "p99": p99 },
            "input_status_counts": input_status,
            "sse_open_status_counts": sse_status,
            "sse_streams_peak": stats.streams_peak.load(Ordering::Relaxed),
            "sse_frames": stats.frames.load(Ordering::Relaxed),
            "sse_keepalives": stats.keepalives.load(Ordering::Relaxed),
            "redis": redis_report,
        })
    );
    if failures > 0 {
        return Err(format!("{failures} room(s) failed setup").into());
    }
    Ok(())
}
