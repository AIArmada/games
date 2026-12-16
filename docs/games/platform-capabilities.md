# Game platform capability map

Mandatory for any agent designing, creating or changing a game. This is the shared technical inventory and decision guide, not a requirement to use every technology. Choose the combination that makes the best game for its intended players. Read live main, current manifests, locks and the relevant skills before writing code. Record actual availability and evidence; the handbook and PR ledger are not substitutes for runtime verification. The platform lead owns shared infrastructure; game agents own their cartridge.

## 1. Foundation and runtime

| Capability | Current contract and use | Where to learn |
|---|---|---|
| Laravel Rust 0.4.0 / Rust | Native async HTTP, typed validation, routes, auth, middleware, configuration, migrations, health, queues and broadcasting; use native APIs, not PHP assumptions. | [Framework policy](../engineering/laravel-rust.md), Cargo.lock, src/app.rs, installed crate docs |
| PostgreSQL 19 only | Durable transactional relational state, UUIDv7, UTC timestamps, JSONB where appropriate, constraints, indexes, SQL analytics and full-text search when justified. Current tables are users, sessions and framework cache/jobs; not a game result store. Native tokio-postgres driver. | [PostgreSQL 19 manual](https://www.postgresql.org/docs/19/), [release notes](https://www.postgresql.org/docs/19/release-19.html), [database skill](../../.agents/skills/database-and-models/SKILL.md), [operations](../engineering/operations.md) |
| Redis 8 | Transient room authority, exact-value atomic Lua CAS, fixed TTL, distributed admission/rate limits, socket reservations, fenced realtime owner leases, round checkpoints and shared cache. Native Redis API. One in-memory owner for active realtime simulation; no per-frame database writes. | [Room hardening](../engineering/room-hardening.md), [Redis documentation](https://redis.io/docs/latest/), src/features/rooms/storage.rs |
| React 19 / Inertia 3 / TypeScript / Tailwind 4 / Vite Plus | Hosted application shell, lazy game entrypoints, input/UI state, responsive layout and localization. UI SDK is the shared headless interface foundation on this branch; follow the installed version-matched skill and public component docs. Verify actual availability and CI on the checked-out revision. | [Inertia skill](../../.agents/skills/inertia-frontend/SKILL.md), resources/js, package.json, package-lock.json |
| Browser rules | Device-only cartridges may use TypeScript with direct rules tests. Rust/WASM supports shared logic and is required for device modes alongside party. Pure deterministic local rules, explicit input/time/seed/state, native and shipped WASM tests, cartridge-only compiler dependency boundary. Browser scores are untrusted. | [Cartridge contract](cartridge.md), [Number Trail](../../games/number-trail) |
| DOM / Three.js | Declare dom for DOM/CSS/Canvas 2D or webgl2 for lazy Three.js or another reviewed WebGL2 engine. Continuous 3D adapts rendering cost to frame time. Bevy is an isolated measured engine candidate, not a catalog runtime. | [Three.js guide](../engineering/threejs-games.md), [engine probe](../../benchmarks/engine-comparison), [Skyline Sprint](../../games/skyline-sprint) |

PostgreSQL 19 capabilities to consider when an approved shared feature needs durable data: relational joins, transactions, row locking, uniqueness/check constraints, native UUIDv7, JSONB/GIN indexes, window functions/ranking, full-text search, partitions/materialized views where justified by actual scale, and EXPLAIN ANALYZE for query validation. Review 19-specific behavior and release notes (including plan advice and concurrent repack) before relying on it. Optional extensions must be provisioned and verified first. No cartridge direct connection, credentials or per-frame writes. Durable results, public rankings, family records, achievements and aggregate analytics require approved policy and separate owner feature; do not use PostgreSQL simply because it exists.

## 2. Network and authoritative gameplay

| Capability | Use and boundary |
|---|---|
| Native Laravel Reverb + Laravel Echo/Pusher | Private authorized room/admission invalidations after mutation; use the canonical channel authorization and runtime endpoint/CSP. No client broadcast events, sensitive payloads or gameplay frame broadcasts; gameplay uses the dedicated authenticated round WebSocket. |
| HTTP commands/snapshots | Authenticated lifecycle/admission and turn-based/timed input; per-player sequences, immutable round IDs, server time and bounded retry/reconciliation. Realtime input uses the round socket only. |
| Realtime round WebSocket (A-015, accepted) | Single-owner fixed-step actor, Redis-fenced checkpoints and cross-process Pub/Sub; admission-scoped role-filtered frames, bounded socket/message budgets, reconnect/clock sync and interpolation. No continuous HTTP or SSE fallback. Full runtime and sustained release qualification passed at eac7260 (CI 49105286277); no production-capacity or real WAN claim. |
| Pulse Dash continuous input | Reference for fixed 50 ms ticks, 400 ms server-timed steering lease, physical source ownership, immediate changes, held heartbeat, explicit neutral, rejection/backpressure and bounded reconnect through shared RealtimeSocket. Do not predict authoritative scores or trust client timestamps. |
| Private room admission | Host-approved pairing codes, invite links and local QR, distinct host/player/display credentials, guest privacy, revocation, lock, expiry and cleanup. Room code is not authorization. |
| Party Director | Server-managed short playlists, frozen participants, timing/breaks, competitive/cooperative/team outcomes, cancellation and completed-round projection. No automatic durable recording. |
| Multiple processes/recovery | Shared Redis authority, same hosted room for local separate devices and remote clients. Existing cross-process, Redis interruption and Reverb reconnect tests; no LAN-only server or recurring polling. |

Read [multiplayer](../architecture/multiplayer.md), [realtime](../engineering/realtime.md), [multiplayer skill](../../.agents/skills/develop-multiplayer-game/SKILL.md), [security](../engineering/security.md), [Pulse Dash](../../games/pulse-dash), [Fast Tap](../../games/fast-tap), [Brain Battle](../../games/brain-battle). Use current manifest and generated dispatch in build.rs. Gameplay rules remain pure, bounded and deterministic; do not perform external IO inside round transitions.

## 3. Player experience and devices

| Capability | Design opportunities |
|---|---|
| Solo and local same-device | Direct no-account play, simultaneous duel or pass-and-play, independent rule state, replay and local-only checkpoints. Use actual declared modes; do not submit local scores as authoritative. |
| Hosted private party | Separate-device competitive, cooperative or team challenges across same Wi-Fi or remote networks. Maximum eight approved players in current room contract; inspect roster requirements per game. |
| Big screen and displays | Host presentation/fullscreen, optional visible-presentation screen wake lock, native fullscreen lifecycle cleanup and viewport fallback, independently authorized read-only display clients, phone controllers; responsive shared screen. Physical TVs, projectors and casting qualification remain open. |
| Keyboard, touch, pointer, gamepad | Use shared local input/held-input/gamepad routing and declared capabilities; no stuck controls. Design for readable focus, non-color/audio-only cues, reduced motion, readable responsive UI, per-client capability gating and accessible alternative controls. |
| EN/MS internationalization | Locale separate from country, identity and jurisdiction; translations/content owned by cartridge, Unicode and future RTL support. Initial English/Malay is not universal language coverage. |
| Browser-only offline | Installed public offline library and standalone portable HTML trials where verified. No room authority, external asset requests or server result submission offline. License notices and offline cold reload tests required. |
| Audio/3D/lifecycle | Browser user-gesture audio policy, disposal of timers/listeners, renderer resources, loading/error boundaries, replay/pause as appropriate, lazy WASM/asset chunks. Measure on real devices; no global engine bundle. |

Use [quick start](quick-start.md), [design skill](../../.agents/skills/design-game/SKILL.md), [game rules](../../.agents/rules/games.md), and current catalog. Validate the per-mode manifest fields: players, runtime, renderer, inputs, topology, display, timing, relationship, authority and result eligibility. No inventing enum values or declaring unsupported modes.

## 4. Available framework capabilities, not activated product features

| Service | How an approved shared feature may use it |
|---|---|
| Sessions, native auth, model policies, typed input | Native Google OAuth/OIDC sign-in and registration for portal accounts; guest room admission stays separate. No cartridge login or private auth. See [Google authentication](../engineering/google-auth.md). |
| Database/Redis queues, SQS, scheduler, durable workflows | Asynchronous notifications, expensive content processing and durable orchestration after a real requirement. Database queue default in template; CI sync; SQS/provider configuration retained, not proof of deployed workers. Do not queue simulation frames. |
| File storage, mail, SMS and telemetry | Laravel local/cloud storage, configurable mail/SMS, tracing/OTel/Sentry hooks. Check installed features, configuration, permission, privacy and operational evidence. No new provider or background data collection by game agents. |
| Inertia SSR, deployment and CDN | Existing supported build/release and configuration options, optional SSR requires actual qualification. Staging/production and regional performance remain gated. |

Read installed Laravel Rust guides for these APIs, [operations](../engineering/operations.md) and [security](../engineering/security.md). These are capabilities to evaluate for the design, not invitations to create unused scaffolding. If a shared feature is missing, record the user benefit and minimum contract, coordinate a separate platform PR and keep the cartridge within its approved boundary.

## 5. Verification and workflow

Use independent cartridge discovery, runtime-specific rule tests, version progression, boundary checks, typechecking, actual hosted browser journey, party/recovery and offline verification as applicable. Full locked CI verifies PostgreSQL 19, Redis 8, real Reverb, two app processes, native authority and realtime WebSocket, restore and packaged release where required. Read [verification](../engineering/verification.md), [build and release](../engineering/build-release.md), [submission checklist](submission.md). Select a [delivery tier](cartridge.md#delivery-tiers) for startup and inclusive total gzip per mode. Players install individual games from the offline library. Measure startup/frame/interaction performance rather than assuming a language or engine guarantees it. Human playtest, physical devices and actual production network are separate acceptance gates.

## 6. Required design/PR capability selection

For every game or substantial change, include a short table: capability/mode, use or exclude or shared gap, player benefit/reason, owning existing contract/reference, and planned or actual verification. Evaluate sections 1–5 even when many entries are not relevant. Prefer the smallest useful set. Example: a solo Sudoku puzzle can use WASM, accessible DOM/Three.js, local checkpoint and offline trial without Redis, PostgreSQL writes or multiplayer. A family race can use private hosted room, authoritative continuous rules, round WebSocket, shared display and local renderers without durable records. Do not make new persistence, accounts, matchmaking, analytics or transport assumptions.

Blocked or not certified: durable accounts/results/retention (#58), leaderboard (#61), demographic analytics (#62), longer asynchronous sessions and tournaments, staging (#24), actual regional network, sustained scale, physical accessibility and independent agent qualification (#60). See [roadmap](../ROADMAP.md) and [handover](../HANDOVER.md). No backward compatibility, legacy paths, leftovers or backfill. Never reset or migrate live data without explicit authorization.
