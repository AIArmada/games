# Architecture decision record

Decisions below are adopted direction unless marked proposed or pending. Revisit with measured evidence and record replacement; no legacy paths kept merely because a decision changes.

| ID | Decision | Rationale / status |
|---|---|---|
| A-001 | Global from day one, launch Malaysia | English/Malay first; locale, country, culture and legal market separate |
| A-002 | Rust backbone, technology-agnostic presentation | Reusable Rust/WASM rules/server, engine per game/device; no zero-JS dogma |
| A-003 | Laravel Rust 0.3 native framework, React/Inertia shell | Preserve verified foundation; Rust UI framework not benchmarked, no mandatory React rendering inside all games |
| A-004 | Conventional feature ownership; no branded directory | Single state owner, pure contracts, discovery; no speculative framework or compatibility shims |
| A-005 | PostgreSQL 19 only, shared Redis 8 transient authority | Owner-selected baseline; native UUIDv7/UTC/JSONB where appropriate, actual service version gates in CI and independent production qualification |
| A-006 | Guest-first, private rooms with host approval | Code locator not authentication, bounded state and no public chat |
| A-007 | Manifest-discovered independent lazy cartridges | No hand-maintained catalog/test list; no global engine bundle |
| A-008 | First Fast Tap HTTP party | Demonstrated server-authoritative flow; latency fairness not certified; realtime transport pending |
| A-009 | Bevy evaluated first for substantial games | ECS/plugins/shared Rust assessed; same-scene browser evidence favors Three.js for first production 3D candidate; no engine imposed |
| A-010 | CI proof + human/device review | Main CI verifies actual browser flows; compile alone is not gameplay or release certification |
| A-011 | Stacked work when expensive run active | PR #2 based on foundation to avoid cancelling Bevy; explicit integration and no unrequested merge |
| A-012 | No child behavioral ads; parent commerce only | Proposed monetization unapproved; legal/safety gate |
| A-013 | Repository-first handover | Stable roadmap, evidence SHA and actual PRs, no chat dependency |
| A-014 | Public leaderboards, aggregate first-party analytics | Owner-approved objectives; [policy and activation gates](../product/competition-and-analytics.md); no public child profiles, untrusted scores, individual child profiling or durable guest identities |
| A-015 | Bidirectional WebSocket transport for `Timing::Realtime` party rounds | Accepted; replaces HTTP input + 20 Hz SSE (`stream.rs`) with single-owner in-memory tick actor (`actor.rs`) + authenticated WS (`ws.rs`) and Redis Pub/Sub cross-process relay; HTTP + Reverb remain canonical for lobby, admission, turn-based and timed rounds |

## Engine evidence 2026-12-04

Bevy 0.20.1 build at c314c79, [run 47367180499](https://github.com/AIArmada/games/actions/runs/47367180499): two pure rule tests pass, release WASM build and wasm-bindgen 0.2.130 pass, Chromium launches and advances through first four movement waits. Final movement wait times out (browser.mjs line 42); game rules stop movement as soon as final collectible is reached, so the center-position predicate is likely unreachable. Correct test to wait for actual 4/4 terminal outcome, not center. Verify rerun before claiming completion.

Raw probe_bg.wasm 75,745,270 bytes; gzip 10,460,747 bytes. JS glue 103,241 raw / 14,923 gzip bytes. Above proposed 5 MB initial transfer. No startup or frame metrics reported because journey failed. Release compile 3m38s, bindgen CLI compile 1m08s in that CI environment. Artifact [15856998121](https://github.com/AIArmada/games/actions/runs/47367180499/artifacts/15856998121) contains generated dependency lockfile and size evidence. Retrieve/review/commit lockfile; compare optimized WASM, feature set, wasm-opt and same-scene Three.js. CI software GPU not device benchmark. No production engine selection finalized.

Open decisions: final brand/domain, UI framework migration only if measured, exact realtime transport and credential design, hosting/deployment, locale expansion, content pipeline, SDK abstractions after consumers, pricing and monetization, legal jurisdiction/consent, target devices/reference network. No unapproved business assumptions coded as policy.

## Verified follow-up

[Engine probe 47369870494](https://github.com/AIArmada/games/actions/runs/47369870494) at 2224537 succeeded after the final-target assertion correction. Startup 837.2 ms on CI; browser animation-frame median 133.4 ms, p95 166.7 ms on software rendering. WASM gzip remains 10,460,747 bytes. No device performance certification; optimize and compare before production. PR #1 merged into main at 0651daeb81e3cf16fa36e5aa021de92cc6bc3914. PR #2 retargeted to main, independent CI passed at e6437af, combined verification required.

## Binaryen optimization evidence

[Engine run 47372914156](https://github.com/AIArmada/games/actions/runs/47372914156) at 87e26c5 passed. Binaryen 133 -Oz --strip-debug after wasm-bindgen: raw 75,745,270 -> 20,212,108 bytes; gzip 10,460,747 -> 6,552,113 bytes (37.36% smaller). Startup 919.5 ms, animation-frame median 133.3 ms, p95 150 ms under software GPU; no hardware claim. Gameplay and restart passed. The exact 519-package lockfile is committed and temporary artifact import removed; final locked-build CI passed at 29b8e2e. 5 MB target not met; further optimization and same-scene comparison required. This is a measured size win, not proof of better startup or physical-device performance.

## Same-scene comparison evidence

[Engine run 47378792144](https://github.com/AIArmada/games/actions/runs/47378792144) at 384ea14 passed both browser journeys and shared Rust WASM tests. Main CI 47378792222 passed. Chromium 141.0.7390.37, 1280x900, device scale 1, software WebGL, same geometry and movement rules, sequential local HTTP. Exact lighting and engine render defaults differ. Estimated gzip is the sum of Node gzip per actually requested resource, not network transfer; Python's separate WASM-only gzip uses different compression defaults.

| Metric | Bevy 0.20.1 optimized | Three.js 0.187.0 |
|---|---:|---:|
| Total raw resource bytes | 20,316,933 | 2,157,064 |
| Estimated total gzip bytes | 6,692,851 | 431,155 |
| Local browser startup ms | 940.96 | 166.24 |
| Animation frame median ms | 133.3 | 16.7 |
| Animation frame p95 ms | 150.1 | 16.7 |
| Completion/restart | Pass | Pass |

For this workload, Three.js's estimated compressed payload is 93.56% smaller, and startup is 5.66x faster. This does not prove universal superiority; single software-GPU run, no network shaping, mobile battery/memory or identical graphics fidelity. Prefer Three.js plus shared Rust/WASM for the first browser 3D cartridge candidate; use Bevy only where actual ECS/complexity benefits justify cost and device tests pass. Benchmark dependencies remain isolated; no production renderer added. Physical device and human playtest gates remain mandatory. No need to endlessly optimize Bevy solely to force a Rust renderer.

Owner decision (2026-12-07, #75): internet-first; separate-device gameplay uses hosted private rooms irrespective of location. No separate LAN-only infrastructure or consumer server distribution. Browser-only offline play is independent. #88 closed without merge; retain #84 runtime Reverb configuration solely for hosted deployment portability.

## Realtime gameplay transport cutover (A-015, accepted)

Continuous multiplayer rounds (`Timing::Realtime`) replace single-flight HTTP `POST` inputs and 20 Hz SSE (`GET /api/rooms/{code}/rounds/{id}/frames`) with a single authenticated bidirectional WebSocket route (`GET /api/rooms/{code}/rounds/{id}/ws`).

- **Authority & simulation**: One app process holds a short-TTL Redis owner lease per active realtime round, runs a fixed-step in-memory tick loop (20–30 Hz), applies bounded monotonic per-player inputs without per-input Redis CAS contention, and checkpoints state to Redis on start, 1 s intervals and authoritative completion.
- **Multi-process & privacy**: Non-owner processes relay inbound inputs and outbound snapshots over room-scoped Redis Pub/Sub; every socket projects role-specific `RoundView` payloads (never broadcasting private state over Reverb) and closes immediately on admission revocation or round deadline.
- **Zero-legacy cutover**: `src/features/rooms/stream.rs`, the SSE route and realtime HTTP input paths are removed; Pulse Dash and Fast Tap use the shared WebSocket. HTTP + content-free Reverb invalidations remain canonical for room lifecycle, admission, turn-based and timed rounds.
- **Recovery & resource safety**: The owner and its input subscription share a lifetime; readiness is broadcast through a watch channel. The bounded recovery index retains unfinished rounds, rotates due entries and reconciles expired unfinalized rounds. Discarded playlist rounds never block a new session. Lagged connections recover from fenced canonical state; supersession preserves admission, while revocation invalidates it.

Accepted 2026-12-13 on runtime head `eac7260edfea2f590591f92bc1a198a70445b4d1` after full [CI 49105286277](https://github.com/AIArmada/games/actions/runs/49105286277) and Round 3 re-audit. Sustained release qualification: 20 rooms × 8 players × 10 Hz × 8 s, 12,800/12,800 accepted inputs, 180/180 converged sockets, p99 acknowledgement latency 1.84 ms (limit 25 ms). This is bounded CI evidence, not a WAN, physical-device or production-capacity certification. Merge and deployment remain separate decisions.
