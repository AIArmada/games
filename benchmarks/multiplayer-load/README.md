# Multiplayer load benchmark

Standalone Tokio harness (not part of the app binary or workspace) that
measures the hosted room hot path over the A-015 realtime transport: the
authenticated per-round WebSocket upgrade, the per-admission stream
reservation, the fenced actor input/ack path over Redis Pub/Sub, the
20 Hz actor tick, and the namespaced Redis score commits.

Each simulated room creates a host and players over the HTTP admission
API, approves them, starts a Fast Tap realtime round, and opens one
persistent WebSocket per admission (host included). Every upgrade:

- binds a distinct loopback IPv4 source address (`127.0.0.x`) per room;
- sends the exact server `Origin`;
- selects the admission channel as `Sec-WebSocket-Protocol` and verifies
  the server echoed it;
- presents the admission's `HttpOnly` cookie from its `Set-Cookie`;
- verifies the `101` upgrade and the `welcome` snapshot identity.

Players then pace inputs at a fixed per-player rate with one input in
flight at a time: an input is sent only after the previous `ack`, a tick
that is already a full period late is skipped (never replayed), and the
process fails if any scheduled tick is skipped or rejected. Reads and
writes run concurrently on the same socket, so frames, acks and paced
sends interleave without blocking each other.

HTTP remains the admission and lifecycle transport (create, join,
approve, start, read, close). Realtime rounds reject HTTP inputs, so
scores can only be committed through the socket.

## Run

```sh
cargo build --release --manifest-path benchmarks/multiplayer-load/Cargo.toml
# Start the release server separately with its own Redis instance and namespace.
benchmarks/multiplayer-load/target/release/multiplayer-load \
  --base-url http://127.0.0.1:8000 --rooms 20 --players 8 --hz 10 \
  --duration-secs 8 --redis-url redis://127.0.0.1:6379/0
```

| Flag | Default | Meaning |
|---|---|---|
| `--base-url` | `http://127.0.0.1:8000` | Plain `http://` origin of the loopback app server; the harness upgrades its own TCP socket, so a TLS origin is rejected |
| `--rooms` | 20 | Concurrent rooms (1–200) |
| `--players` | 8 | Approved players per room, host excluded (1–8) |
| `--hz` | 10 | Offered input rate per player (1–20; Fast Tap rejects taps closer than 35 ms) |
| `--duration-secs` | 8 | Input window per room (1–9; within the 10 s Fast Tap play window after its 3 s countdown) |
| `--redis-url` | unset | Optional `redis://…` URL; samples `INFO stats commandstats` before/after and reports total and per-command deltas, ops/sec and ops/sec/room |

Every flag also accepts a `MULTIPLAYER_LOAD_*` environment equivalent
(`MULTIPLAYER_LOAD_BASE_URL`, `MULTIPLAYER_LOAD_ROOMS`, …).

## Reported metrics

- WebSocket acknowledgement latency p50/p95/p99 in ms (target: p99 < 25 ms),
  plus p99 scheduling lateness.
- Planned, scheduled, attempted, skipped, accepted and rejected input counts.
  Every accepted input is a real server `ack` for that exact sequence.
- Exact convergence: every observer's terminal frame (host and every player)
  must carry the same score/sequence map as the canonical HTTP room read at
  or after the round end, and each player's final accepted sequence must
  match that map. A player's score may legitimately trail its accepted
  sequence when server receipt spacing is under the 35 ms Fast Tap rule;
  scores must be monotonic in every observed frame and must not exceed the
  acknowledged tap count. No input may remain unacknowledged when the
  terminal frame arrives.
- Observer cadence: during the offered input window each observer must
  receive live frames without a clock gap above max(500 ms, two offered
  input periods).
- The process exits nonzero if any room, upgrade, input, ack, close,
  convergence check, cadence check, workload completeness check or the p99
  target fails. Report JSON is still emitted.
- WebSocket open status counts (target: every upgrade `101`), peak
  concurrent sockets held, converged observers, data frames and the
  maximum observer live-frame gap.
- Redis `total_commands_processed` and per-command call deltas, ops/sec and
  ops/sec/room when `--redis-url` is given. Global counters include
  unrelated clients and Lua command calls; use a dedicated instance for
  comparable runs (a namespace alone cannot isolate counters).

The final line is `REPORT_JSON=…` with the same values machine-readable.

## Sizing notes

- Default load offers 20 × 8 × 10 = 1600 inputs/s across 180 concurrent
  sockets (host plus eight players per room), under the default 512 stream
  reservations and per-admission limits. A single room holds
  `players + 1` reservations, so keep `rooms × (players + 1)` within
  `ROOM_MAX_STREAMS` (default 512) or raise it on the benchmark server.
- Server admission budgets are deployment-wide: `ROOM_CREATE_PER_MINUTE`
  (default 60) and `ROOM_JOIN_PER_MINUTE` (default 300) bound how many
  rooms/joins one benchmark burst can create in the first minute. Raise
  them on the benchmark server for larger runs.
- Production route throttles are per source IP (create 10/min, join
  20/min, stream opens 108/min), so each simulated room binds a distinct
  loopback source address (`127.0.0.x`) for both HTTP and WebSocket
  connections. This keeps the benchmark measuring server throughput rather
  than single-IP abuse ceilings; real clients behind one NAT remain subject
  to those ceilings. Requires a platform that routes the loopback /8
  locally (Linux does).
- The CI sustained-load profile runs this strict workload against the
  packaged release and publishes the log. Default CI compiles and tests the
  standalone harness without asserting noisy runner tail latency.
- Numbers from one local server on one host are a bounded qualification,
  not a production capacity or WAN claim.
