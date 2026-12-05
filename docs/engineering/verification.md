# Verification and evidence

## Local sequence

Use actual repository and version-matched framework docs; check git status, branch and SHA. Install Rust >=1.99 with rustfmt, clippy, wasm32-unknown-unknown and compatible Node (package.json), PostgreSQL and Redis/Valkey, npm ci. Room HTTP tests use isolated random namespaces against real Redis; no flush or in-memory room substitute. Configure .env without secrets committed; migrate test DB.

```sh
cargo fmt
npm run check:fix
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test
npm run games:test
npm run games:boundaries
npm run games:factory:test
npm run types:check
npm run check
npm run build
```

Run formatter before committing; never weaken checks to avoid a failure. A green run belongs to its exact tested commit. CI .github/workflows/ci.yml uses PostgreSQL 18 and Ubuntu 24.04 for Rust/browser due Playwright compatibility, separate frontend job; main CI performs formatting, Clippy, native/HTTP tests, WASM, TS, frontend checks, build and real Chromium. Engine probe is separate path-filtered workflow with its own crate. Pushes to same PR cancel previous runs; do not spam commits while an expensive useful run is executing. Use targeted tests then one coherent commit. For independent work use a separate worktree and branch, not separate PR for each file.

## Harness

Native rule tests are compiled through one generated integration test target from the same validated manifests. Run `cargo test --locked --test cartridge_rules` for all cartridges, or append `game_<slug_with_underscores>::` to scope. The HTTP play-route test iterates the actual catalog, so new games receive route coverage without a new central list.

Run actual server as in CI, /up health, real browser. Install Playwright 1.56.1 in a separate tools directory and Chromium (see workflow), set PLAYWRIGHT_MODULE to absolute index.mjs and BROWSER_BASE_URL to actual server. node tools/browser-smoke.mjs. The driver discovers cartridge-owned browser.test.mjs and party.test.mjs modules from manifests, opens each game through its catalog link, checks each actual gameplay journey, and separately exercises host/guest pairing, approval, refresh, unauthorized calls, generic game selection/switch/replay and closure. Run node tools/browser-smoke.mjs <slug> for a single solo journey. Optional cartridge party-assets.test.mjs files are discovered by tools/verify-party-assets.mjs after production build. Game-specific test logic stays in its owning cartridge. Solo Brain Battle merged in PR #2. PR #6 passed actual Reverb and shared Redis with two application processes; PR #7 extends the browser journey with host game switching and timed quiz, answer privacy, reload and final scores. Cargo fmt plus standalone rustfmt checks generated-dispatch cartridge sources. Screenshots are uploaded as browser-verification; failures capture evidence. Never inject fake state to pass a UI test. Read-only inspection is allowed as evidence. Use real keyboard/touch/clicks, stable ARIA and visible results. Cleanup only processes owned by test; artifacts survive cleanup. Physical phones/TV, Safari/Firefox and human playtest are not covered by Chromium emulation.

The frontend CI runs `npm run games:boundaries`: negative AST fixtures followed by the actual game and portal source scan. It rejects sibling cartridge imports, private platform imports, server assets and unauthorized discovery. Production asset exclusion remains a separate gate.

Factory tests reconstruct the actual Number Trail cartridge with generated metadata and WASM adapter, verify dry-run and no overwrite/leftovers, and reject incomplete or unsafe staged inputs. They run before the discovered WASM tests in frontend CI. The Rust build still enforces the full manifest contract.

Feature-map format for new journeys: Sub-features; How to get to it (user POV); Driving it with the harness; Gotchas. Launch, Doctor, Drive, Evidence, Cleanup, Helpers. Proposed agent CLI should expose actual commands, --help, JSON where useful and dry-run for destructive operations; do not document nonexistent commands as runnable.

## Performance gates (targets, not measured)

Initial cartridge compressed cold transfer <=5 MB where practical (report shell cache and actual payload separately); <=5s join good conditions; <=30s landing to playable, target <3s lightweight game startup on defined broadband; 60FPS desired, 30FPS minimum on reference budget Android; regional p95 RTT <=100ms on defined conditions, separate input-display. Measure frame median/p95, memory/CPU/GPU, battery 15-minute play, network, startup cold/warm and teardown. Optimize correctly: identify limiter, preserve correctness, alternate repeated runs, report median/spread, hardware/browser/network/resolution/asset hashes. Headless software GPU is not mobile evidence. Bevy raw/gzip first measurements in [decisions](../architecture/decisions.md). Compare same scene with Three.js, tune compile profile/feature set and measure wasm-opt; no performance promises from language.

## Evidence and release

Record SHA, branch, date, commands, actual pass/fail, links to exact CI/run/job/artifacts, environments and unverified claims. Include independent review of critical state/auth. Use property/fuzz tests for rules and protocol, concurrency tests for leases and DB transactions, formal model only where valuable (room state or payment/reconnect invariants); prove test catches violation and matches implementation. For release require relevant complete CI, real device checks, human playtest, privacy/security/content/accessibility review and measured performance. If any gate missing, label it pending, not passed. See [handover](../HANDOVER.md).

The shared smoke now runs eight concurrent clients through the complete Fast Tap scoring path across two servers, records latency samples in `browser-artifacts/room-load.json`, and asserts exact authoritative scores, not merely successful HTTP responses. After the main browser journey, CI terminates only its own server/Reverb processes and invokes `ROOM_RECOVERY_EXECUTABLE="$PWD/target/debug/games" node tools/room-recovery-smoke.mjs` using the same built assets and isolated local Redis. It checks real Reverb outage and app-process crash/restart, restores admitted browser tabs, and records timings/logs in browser artifacts. Do not run against a shared or production environment; loopback ports 8000/8001/8080 must be free. Both metrics are observed CI smoke evidence, not production thresholds.

Portable trial verification: `npm run games:trial -- skyline-sprint` builds from the same cartridge source, single IIFE + CSS + inline WASM, exact script-hash CSP, initial 2 MiB HTML budget. `PLAYWRIGHT_MODULE=... node tools/trial-smoke.mjs skyline-sprint` opens the actual file URL with Chromium network offline and verifies real input, gate, boost, finish, locale and replay, no external request or page error. Upload verified artifact separately from browser logs. No server or public deployment implied; full CI remains required.

The portable bundle now enumerates the actual bundled npm module paths and the Tailwind stylesheet package to embed installed third-party license and notice text. Missing notice files fail the build. The offline Chromium test verifies required package notices alongside gameplay. Earlier artifact fc584b28 is a playable internal trial; final distribution requires the notice-bearing artifact.

Sudoku Prism: `npm run games:test -- sudoku`, `cargo test --locked --test cartridge_rules sudoku` (discovered native module), `node tools/browser-smoke.mjs sudoku`, `npm run games:trial -- sudoku` and `node tools/trial-smoke.mjs sudoku`. The generic trial runner executes the cartridge-owned `trial.test.mjs` plus shared offline-network, page-error and installed license checks. Actual Sudoku journeys solve the displayed puzzle with an independent test solver and use only player-facing controls; native tests count unique solutions to two and test all tiers. Device frame pacing and cultural/accessibility review remain human gates.

The two-server shared smoke additionally creates three isolated concurrent rooms with three approved players per room, starts 16-round Fast Tap playlists, plays three authoritative rounds in each and verifies all 216 inputs, sequence reset, replay/stale rejection, cumulative points, cross-room credential isolation and cancellation. It records observed p50/p95/max latency and elapsed time in `browser-artifacts/room-multiload.json`; this is a bounded ~50-second CI workload, not sustained production capacity or Redis failover certification. Runs on the existing CI-owned local processes, with no new service or dependency.

Sustained qualification: dispatch CI with `room_load_profile=sustained`, or use `ROOM_LOAD_PROFILE=sustained node tools/room-shared-smoke.mjs` against the isolated local two-server setup. Six concurrent rooms, four players per room, all 16 rounds played to natural completion (3,072 accepted inputs). Verifies exact final scores, finished/noncancelled state, stale input rejection and identical final playlist across nodes. Evidence is written to `browser-artifacts/room-sustained.json`. Default CI retains the three-room cancellation smoke. Sustained results remain pending until the opt-in run passes; not production capacity certification.

The `sustained-load` pull request label also selects the full sustained profile on PR CI; applying/removing labels triggers verification. This allows explicit qualification before merge without manual dispatch or increasing the default workload.

The sustained profile separates admissions into two waves: the initial eight-player smoke and first two sustained rooms consume at most 17 join attempts from the shared loopback IP; wait 61 seconds before admitting the remaining 16 players. This respects the existing 20/minute IP join throttle without changing production policy or gameplay concurrency.

Browser lifecycle gate: test-only ResizeObserver instrumentation records active canvas targets, checks a deliberately detached observed canvas is detected, then verifies each solo cartridge releases its canvas observers on actual same-document return to the catalog. It does not change production browser globals or game code. The observer gate does not prove disposal of all GPU memory, timers, listeners or audio resources; those remain separate lifecycle checks. No individual cartridge changes.

Shared cartridge recovery: when a lazy cartridge import fails or rendering throws, the solo and party boundaries expose a localized, explicit reload action with an unsaved-local-progress warning. Full page reload deliberately clears rejected module promises and fetches fresh application assets; no automatic reload or mutation replay. Party admissions use the existing reload/reconnect path. The Chromium recovery fixture blocks the real built Fast Tap entry chunk, checks the failure UI, unblocks it and uses the reload button to return to the actual playable game. This tests solo asset recovery; a separate party chunk outage remains unverified.

Device capability regression: Chromium launched with WebGL disabled must show the localized unsupported message before requesting the actual 3D game chunk; the same browser must still load a DOM cartridge via catalog navigation. A separate Malay context removes WebAssembly to exercise that failure path before any cartridge import. These are capability checks, not device frame-rate or GPU certification. Production probe creates a temporary WebGL 2 context and releases it when the loss extension is available.

Production asset gate: after `npm run build`, run `npm run games:budget`. It walks the actual Vite production manifest, checks that each discovered solo/party entry is outside the landing page's static dependency closure, rejects eagerly loaded WASM, deduplicates static chunk/CSS/asset dependencies, and includes emitted solo WASM. It enforces the existing 5 MiB initial cartridge gzip target on the incremental static payload beyond the catalog shell. Evidence includes raw/gzip bytes and file counts for the shell and every mode, uploaded as cartridge-asset-budget in frontend CI. This is a deterministic build-size estimate, not actual HTTP compression, runtime-triggered lazy downloads, device startup, memory or frame timing certification. Negative fixtures exercise eager imports, oversized assets and missing manifest entries. Existing game files unchanged.

Native coverage gate: both full CI and `npm run games:verify -- <slug>` require at least one actually passing native test for every declared cartridge mode. Test output is matched against stable generated module prefixes; skipped, ignored, missing, or similarly named sibling tests cannot satisfy the gate. Full CI captures the already executed native suite rather than rerunning it. This is a minimum execution gate, not a claim of adequate test coverage.

Room recovery retains invalidations received during exhausted retry cooldowns. They coalesce into one deferred snapshot at or after Retry-After, reset the bounded retry budget only after cooldown, and never initiate polling without an invalidation. Browser timers are clamped to their safe maximum and the deadline is rechecked before every deferred refresh. Recovery smoke injects one 429 with a real 31-second Retry-After, dispatches repeated online events, verifies no early reads and exactly one successful deferred refresh, and records timing. No mutation replay or admission changes.
