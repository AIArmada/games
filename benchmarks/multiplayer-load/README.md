# Multiplayer load benchmark

Standalone Tokio harness (not part of the app binary or workspace) that
measures the hosted room hot path: the per-room SSE hub, revision-gated
frames, the numeric Redis CAS, and per-room input serialization.

Each simulated room creates a host and players, approves them, starts a
Fast Tap realtime round, opens one SSE frame stream per admission
(host included), and sends paced inputs at a fixed per-player rate for
the configured duration. Streams and inputs share the production
admission, rate-limit, and reservation rules.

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
| `--base-url` | `http://127.0.0.1:8000` | App server base URL |
| `--rooms` | 20 | Concurrent rooms (1–200) |
| `--players` | 8 | Approved players per room, host excluded (1–8) |
| `--hz` | 10 | Offered input rate per player (1–20; Fast Tap rejects taps closer than 35 ms) |
| `--duration-secs` | 8 | Input window per room (1–9; within the 10 s Fast Tap play window after its 3 s countdown) |
| `--redis-url` | unset | Optional `redis://…` URL; samples `INFO stats commandstats` before/after and reports total and per-command deltas, ops/sec and ops/sec/room |

Every flag also accepts a `MULTIPLAYER_LOAD_*` environment equivalent
(`MULTIPLAYER_LOAD_BASE_URL`, `MULTIPLAYER_LOAD_ROOMS`, …).

## Reported metrics

- Input latency p50/p95/p99 in ms (target: p99 < 25 ms), plus p99 scheduling lateness.
- Planned, scheduled, attempted, skipped, accepted and failed input counts.
- Every successful input must return an exact sequence, revision and authoritative score. Every SSE observer must reach a valid terminal snapshot whose scores and sequences match the acknowledged commands. During the offered input window each observer must also receive live data without a gap above max(500 ms, two offered input periods).
- The process exits nonzero if any room, input, SSE stream, convergence check, workload completeness check or the p99 target fails. Report JSON is still emitted.
- HTTP status counts for inputs and SSE opens (targets: zero `503` CAS
  exhaustion, zero `429` reservation-cap rejections).
- Peak concurrent SSE streams held, data frames and keep-alive comments
  received.
- Redis `total_commands_processed` and per-command call deltas, ops/sec and ops/sec/room
  when `--redis-url` is given. Global counters include unrelated clients and Lua command calls;
  use a dedicated instance for comparable runs (a namespace alone cannot isolate counters).

The final line is `REPORT_JSON=…` with the same values machine-readable.

## Sizing notes

- Default load offers 20 × 8 × 10 = 1600 inputs/s across 180 streams,
  under the default 512 stream reservations and per-admission limits.
- Server admission budgets are deployment-wide: `ROOM_CREATE_PER_MINUTE`
  (default 60) and `ROOM_JOIN_PER_MINUTE` (default 300) bound how many
  rooms/joins one benchmark burst can create in the first minute. Raise
  them on the benchmark server for larger runs.
- Production route throttles are per source IP (create 10/min, join
  20/min, stream opens 108/min, input 320/s), so each simulated room
  binds a distinct loopback source address (`127.0.0.x`). This keeps
  the benchmark measuring server throughput rather than single-IP
  abuse ceilings; real clients behind one NAT remain subject to those
  ceilings. Requires a platform that routes the loopback /8 locally
  (Linux does).
- The CI sustained-load profile runs this strict workload against the packaged release and publishes the log. Default CI compiles and tests the standalone harness without asserting noisy runner tail latency.
- Numbers from one local server on one host are a bounded
  qualification, not a production capacity or WAN claim.
