# Implementation status

## Browser game contracts

Device-only cartridges choose TypeScript or Rust/WASM rules. Hosted party authority stays in Rust. The renderer declares DOM or WebGL2 requirements independently of the engine. Skyline Sprint and Treasure Island use frame-time-based resolution changes. See the [cartridge contract](../games/cartridge.md), [playtest guide](../games/playtesting.md) and [verification](../engineering/verification.md) for tests and budgets.

## First vertical slice

- Laravel Rust starter, PostgreSQL, Inertia delivery shell.
- Catalog discovery at Cargo build time from games/*/game.json; lazy browser cartridge discovery via Vite glob.
- Fast Tap solo game, Rust rules compiled to WASM, local-only personal record and English/Malay UI.
- Memory Match second solo cartridge, independent Rust/WASM rules and bilingual UI.
- Brain Battle third solo cartridge, ten randomized bilingual questions, Rust/WASM rules, answer feedback and replay. Combined CI passed at 2788221, merged into main 6005c5f.
- The runtime catalog uses the same typed manifest as the build validator. Source-to-runtime manifest equality, discovered routes and authoritative party player ranges are checked by integration tests. Verified at `adce274e` by CI 47528531137 and merged #64.
- Native Rust rule tests are discovered from manifests into a single integration target; HTTP route tests cover every catalog entry. Cartridge-owned Node WASM contract tests are wired into CI. Native discovery verified on d6af909e, PR #11 merged. Build/test/list commands accept a game ID for targeted agent work.
- Chromium browser smoke journeys for all six solo games, screenshots, language switching and mobile-width layout wired into CI; certification depends on successful execution.
- Private room lobby: four-letter locator, high-entropy HttpOnly cookie credentials with SHA-256 digests, host-approved pairing, bounded membership, locking, removal, closure, expiry and per-route throttles. State uses the framework's native Redis API with atomic creation and exact-value compare-and-replace/delete. Real Redis is required for rooms in every environment; generic framework cache remains configurable. Verified at 3d96c38, CI 47484686248; merged PR #17.
- Browser host/player lobby, invitation link and locally generated QR code, tab-scoped public admission selectors and native Reverb/Echo admission notifications merged in PR #6; no recurring poll. Authenticated HTTP commands and coalesced snapshot reads remain. See handover for CI status.
- Fast Tap party round: host starts a three-second countdown and ten-second challenge; server computes scores from validated receipt times and per-player sequences using the same Rust rules as solo play. Phones send individual input commands, never scores. Room snapshots include a server clock and sorted scores.
- Native room state tests, HTTP lifecycle and authorization tests, and cross-browser-context approval/authorization/closure journeys wired into CI.
- Existing framework skills retained, platform/game rules and create-game skill added.

- Foundation main CI at 2224537 passed, including host/phone party journey. See [handover](../HANDOVER.md) for exact evidence.
- Independent Bevy 0.20.1 WebGL2 collect-challenge pilot and isolated benchmark workflow added; rules, release WASM build and actual Chromium completion/restart passed at 2224537. Gzip size 10.46 MB, startup 837.2 ms, software-GPU animation-frame median 133.4 ms and p95 166.7 ms. Binaryen optimization passed at 87e26c5 (6,552,113 gzip bytes, 37.36% reduction; startup 919.5 ms, median 133.3 ms, p95 150 ms on CI software rendering). Exact Cargo.lock committed and locked CI passed. Both engines passed same-scene Chromium comparison at 384ea14: Three.js 431,155 estimated gzip bytes vs Bevy 6,692,851, startup 166 vs 941 ms, median frame 16.7 vs 133.3 ms on software GPU. Three.js is preferred first 3D candidate; physical-device verification pending. The isolated benchmark remains outside the production catalog; Treasure Island uses Three.js in its own lazy-loaded cartridge.

- M-03 merged in PR #7: manifest-discovered party games, Fast Tap and timed server-authoritative Brain Battle, generic input/round routes, lazy UI, phase deadlines and private quiz answers; combined CI 47395644024 passed.

- G-04 merged in PR #8: Treasure Island solo 3D cartridge with Three.js 0.187.0, Rust/WASM authority, original procedural environment, keyboard/touch controls and pause/replay; combined CI 47397892686 passed. Physical device qualification remains.

- EN-01 browser ownership gate merged in PR #10 after full CI 47401338602 passed. Static source checks complement the separate production private-asset scan; they are not a runtime sandbox.
- Number Trail and the complete-source cartridge factory merged in PR #12; combined CI 47403683605 passed at 8ce1365, including native/WASM/browser and factory verification. Five solo games at that revision.

- M-01 pending-admission expiry merged in PR #13 at verified head 9cd86da (combined CI 47443167118). Browser-origin checks, body limits and CSP merged in PR #14 at 928d521; scoped rate budgets merged in PR #15 at 70470e6. HttpOnly cookie cutover merged in PR #16 at verified 002080d8 (CI 47483939314); atomic Redis authority merged PR #17 at 3d96c38 (CI 47484686248).

- Skyline Sprint advanced solo 3D racing trial merged in PR #19 at 37bf4e0c (CI 47486161032). Original coastal skyway, three rivals, Rust/WASM fixed-step driving, boost gates and hazards, Three.js chase camera, bilingual touch/keyboard UI and replay. Full CI passed, including real desktop/mobile Chromium; no public deployment or physical-device certification.

- PR #18 passed the bounded eight-player scoring/replay and actual process-crash/reconnect tests at 4ec58e00 (CI 47486094533); combined CI with Skyline Sprint passed 47486760279 at 651b42ca and merged. Observed p95 17.01 ms and primary crash recovery 329 ms in CI, not production SLOs.

- Browser admission hygiene and fixed capability lifetime verified 25f7a327, CI 47487325651; PR #20 merged.
- Party Director short automatic playlists, cumulative points, frozen roster and host cancellation verified 456202c0, CI 47488113094; PR #21 merged. Physical-device/human playtest and longer sessions/preferences remain open.
- Standalone offline Skyline Sprint HTML verified by actual offline Chromium at fc584b28, CI Rust job 145575720126; PR #22 verified at bea3f380 and merged; final artifact includes third-party notices. No public hosting claim.

- Global admission budgets verified at 49be954a, CI 47490329271; PR #23 merged.
- Sudoku Prism 3D solo cartridge implemented on feature/sudoku-prism-3d with seeded unique puzzles, three clue-count tiers, pencil notes, undo, optional hints, conflict checking, accessible projected 3D board controls and offline trial. PR #25 verified at e3950cfb and merged. Local resume verified 8d0cd8d0; PR #26 merged.

- Version-pinned multilingual multiplayer quiz content verified at 07772442, CI 47494554190; PR #27 merged.

- Bounded client snapshot recovery, HTTP deadlines, visibility refresh and ambiguous mutation reconciliation verified at e146dc55, CI 47495753902; PR #28 merged. Concurrent playlist load qualification implemented, CI pending.

## Not implemented or certified

- Production Reverb deployment/load certification, optimized high-frequency gameplay transport, further multiplayer games and durable records. The first Fast Tap controller uses bounded single-flight HTTP inputs; latency fairness and load capacity are not certified. Reverb invalidation is not a high-frequency game simulation transport. Review the HttpOnly cookie threat model and deploy with HTTPS, restrictive CSP and no third-party scripts; production and device verification remain pending.
- Further games, game SDK stabilization, adaptive graphics, family records, regional content, billing and safety controls for online play.
- Physical device benchmarks, independent review, human playtest and comprehensive enforcement/negative fixtures.
- Full Rust UI benchmarking. The existing React shell is an adapter; no framework is mandated for cartridges.
- Startup budget and device compatibility are not certified by a build or a WASM byte-size gate.

See [roadmap](../ROADMAP.md) and [handover](../HANDOVER.md) for current priorities and branch-specific state. QR rendering is implemented; scanning on physical devices is not yet verified.

## Current shared-platform checkpoint

See [current handover](../HANDOVER.md) for exact evidence through #57; the older milestone descriptions above are historical, not live pending statuses. Current platform includes compiler WASM ownership, per-client 3D capability gating, cartridge recovery, authoritative playlist feasibility, database restore rehearsal, clean release qualification, localized keyboard bypass and a staging browser harness verified locally. Live staging and durable result policy remain tracked in issues #24 and #58.

- Completed party round projections include the manifest game version; private round serialization rejects different or missing versions. Verified #65, with the version progression gate verified #66. No durable result storage or ranking activation.

- Atomic Redis room creation pause and read-only drain gate verified #67. Native Inertia HTML/JSON and stale asset-version reload preflight verified #68. No new adapter, durable storage or analytics activation.

- Compiled/emitted/served WASM identity verified #70; native development watcher verified #69; static glob options gate verified #71.

GP-01 first increment: host projection mode uses the existing host room and game stage, requests native fullscreen when supported, and falls back to a viewport-filling presentation. Host pairing/administration are not rendered in presentation mode; exit to approve or remove players. Full CI 47670043382 passed and #74 merged. This increment alone is not an independently authorized spectator device or a casting integration.

GP-01b: same-device two-player simultaneous duel implemented in Fast Tap with independent WASM rule instances and local input routing, pending CI. No server result submission or new dependencies.

Connectivity scope: same-device browser play and browser-only offline assets are independent of hosted private rooms. All separate-device play uses the hosted room regardless of proximity. No consumer LAN server or discovery feature is planned (owner correction 2026-12-07; #75, #88 closed).
