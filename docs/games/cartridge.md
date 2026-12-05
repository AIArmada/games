# Game development factory

## Current implemented cartridge contract

Create games/<neutral-kebab-slug>/game.json and thumbnail.svg. Solo or dual-mode games declare runtime=rust-wasm and own Game.tsx, rules.rs, wasm.rs, wasm.ts, wasm.test.mjs and browser.test.mjs. Party-only games declare runtime=rust-server, own the party entrypoints below, may have private Rust rule modules, and must not include solo or WASM entrypoints. Party-only cards link to the party lobby; their direct solo URL returns 404. Portable trials require solo mode. Existing Fast Tap and Memory Match are examples. Manifest id equals directory. version, modes, minPlayers/maxPlayers, runtime, renderer, inputs, translations.en/ms {title,description,category}. build/game_manifest.rs is the canonical typed build-time validator, invoked by build.rs: strict fields, stable slug, numeric major.minor.patch, unique supported modes and inputs, player ranges (solo-only exactly one; party-enabled minPlayers 1–8, maxPlayers 2–8, min <= max; these are approved guest counts for party, while solo always has one player), required English/Malay nonblank translations, supported runtime/renderer and all required source/entrypoint files. Additional locales can be added as content, but browser locale support is separate. Unknown fields and mismatched party entrypoints fail compilation. Rust negative fixture tests cover malformed manifests and missing/mismatched entrypoints. Runtime/renderer enums reflect implemented integrations; extend explicitly for a real new runtime, not speculative stubs. tools/cartridges.mjs verifies ID and WASM files. Vite glob loads Game.tsx on demand; thumbnails discovered separately. No manual catalog edits. Game receives locale via GameProps. Keep private implementation under its directory. Native rules tests are discovered by build.rs from every validated manifest and compiled into tests/cartridge_rules.rs; place #[cfg(test)] unit tests in the owning rules.rs. WASM tests are automatic. No per-game native test wrapper or route test registration is needed. Filter native rule tests with `cargo test --locked --test cartridge_rules game_fast_tap::` (module names are game_ plus slug with hyphens replaced by underscores). Each cartridge owns browser.test.mjs; party mode also requires party.test.mjs with named verifyStart({page, guest, hostRound, guestRound}) and default async gameplay verification. The start assertion is game-owned because some games hide scores until completion. The common browser harness discovers these from manifests, drives real UI, verifies round selection and reset, and handles catalog/room lifecycle. Party journeys run in ascending minimum guest count, with a separate approved browser context per guest, and receive `guests` (all player pages) and `guestRounds` (their corresponding start snapshots) in addition to the primary `guest` and `guestRound`. A cartridge's test must exercise its actual multiplayer rules and finish the round before returning. The shared runner removes additional guests before the common single-guest playlist checks and exercises a two-guest round with synchronized initial scores and revocation. Optional party-assets.test.mjs executes after asset build to enforce game-specific private content exclusion. Run `npm run games:verify -- <slug>` against a running, freshly built portal with Redis/Reverb for party games and Playwright available. It runs the selected cartridge's native rules/party tests, applicable WASM tests, then all declared browser modes; the complete CI remains required before merge. Run node tools/browser-smoke.mjs <slug> for scoped browser journeys against a running server, or omit slug for all solo and party journeys. No manual browser game list.

Browser ownership is checked by `npm run games:boundaries` (TypeScript AST, negative fixtures and actual source scan). A cartridge may import its own browser files, external packages and the explicit shared contracts/WASM loader. Cross-cartridge imports and platform internals are rejected. Only the platform discovery adapters may glob the public game, party and thumbnail entrypoints. Rust source, `server/` assets and `party-*.json` are server-only; test modules are excluded from browser imports and source symlinks are rejected. This static source check complements, not replaces, production private-asset scans and review; it is not a runtime sandbox or a Rust dependency checker.

### Generate a complete cartridge

Prepare a source directory outside `games/` containing real `Game.tsx`, `rules.rs`, `wasm.rs`, `wasm.test.mjs`, `browser.test.mjs`, `thumbnail.svg`, optional assets and party files as declared. Add a temporary `cartridge.json` with `manifest` metadata (all canonical manifest fields except generated `id` and `runtime`) and `wasmExports` for solo-capable games only (unique snake_case Rust export names in desired adapter order). For party-only source, omit `wasmExports` and supply the three party entrypoints plus thumbnail; no adapter is generated. The generator writes `game.json` and `wasm.ts`, stages and verifies required files, refuses existing slugs, and never publishes placeholder sources or copies the input spec. The canonical typed Rust build validator remains authoritative for manifest semantics.

```sh
npm run games:create -- number-trail /path/to/complete-source --dry-run
npm run games:create -- number-trail /path/to/complete-source
npm run games:factory:test
```

Number Trail is the first real generator consumer; factory tests reconstruct its source in a temporary directory and compare generated files. Run formatter, native/WASM tests, full CI and actual browser journeys after generation. The command does not claim gameplay or production certification.

Game development steps:
1. Define fun loop, win/loss, duration, age/accessibility, supported modes/inputs, difficulty, failure/replay and asset budgets.
2. Choose smallest runtime based on real requirements, Rust pure rules as useful; explicit seed/time/action/state, deterministic tests, no networking inside pure rules. Browser solo state and correct answers are public/untrusted; never reuse browser-only secrets for competitive play.
3. Define manifest and localization with neutral IDs. Add original or licensed thumbnail and assets; use SVG/HTML/Canvas for lightweight games; renderers isolated and lazy. No dependency on full 3D engine for simple games.
4. Implement loading/error/retry, actual play, results/replay, keyboard/touch as declared, focus/accessibility and cleanup of animation/timers/audio/GPU/listeners. No fake UI interactions or placeholder multiplayer labels. Keep game rules in Rust when practical, coarse WASM calls/typed contracts.
5. Native tests for state transitions, invalid input, boundaries, repeat and reset. WASM test actual exported artifact plus content validation. Real Chromium journey and physical-device/human playtest. Check byte size, cold/warm load, memory, frame timing and teardown. Update documentation and roadmap.
6. Review safety, cultural accuracy, source/license, translations, independent reviewer. Publish only through verified catalog; no silent incomplete production content.

Commands from root:
```sh
npm run games:list
npm run games:build -- fast-tap
npm run games:test -- memory-match
npm run games:test
cargo test
npm run check:fix
npm run types:check
npm run check
npm run build
```

## Party contract (M-03)

A manifest declaring party mode must own party.rs and Party.tsx; build.rs validates presence and generates typed Rust dispatch from the same discovered manifests, using stable slug serialization. Browser discovers lazy party UI via Vite glob. The party page receives only eligible catalog manifests and uses the common PartyStage for host game selection and server clock. No manually maintained game registry.

Server party.rs exposes PartyRound::new(id, now_ms, frozen_players, seed), TOTAL_DURATION_MS, active(now_ms), input(round_id, player_id, sequence, value, now_ms), and view(game, now_ms, viewer). View contains game slug, round identity, start/end times, next_refresh_at, scores and game-owned data; all inputs and private fields must be filtered by the cartridge. Use server-only content for competitive answers. The input value and sequence are interpreted by the selected game (Fast Tap value zero; Brain Battle question position and option). The room owns authorization, atomic Redis state, revisions, credentials, playlist scheduling and Reverb. Manifest player ranges for party-enabled cartridges describe the approved guest roster independently of solo mode; a game requiring two or more guests must declare that minimum. Manifest player ranges determine server-side eligibility for both manual and playlist games; the build generates the eligibility table and stable game identifiers. Party Director pins actual per-cartridge TOTAL_DURATION_MS, never invents a second registry or game-specific round implementation. The browser PartyProps supplies room, locale, estimated server time and onInput; do not implement independent sockets or credentials. Use next_refresh_at only for meaningful server phase boundaries, not background polling.

## Future SDK (proposed, do not create unused abstractions)

Versioned manifest with mode-specific device/player/input capabilities, locales/content packs, lifecycle init/start/pause/resume/finish/dispose, semantic action mapping, deterministic game clock, network/storage/assets/localization/audio/accessibility/results/entitlements, explicit sandbox permissions and performance budgets. Typed game-specific payloads, server-only logic excluded from browser. Native and WASM shared crates where real consumers exist. Independently loaded engines, optional quality settings WebGL2 baseline, WebGPU when tested, reduced-motion and accessible alternatives. Unsupported device states must be honest, not broken games. Active sessions pin the rules/content version for correctness; no indefinite compatibility code.

## Content and assets

Separate language from region/culture; stable semantic question/option IDs, correct answer authority not client in competitive games. Regional pack review for cultural accuracy, age fit, translations and licensing. Keep original asset source or provenance (creator/tool/license, allowed use, attribution, revisions), file/hash, poly count/rig/animations, dimensions, quality variants and size. Shared assets only after actual reuse. Optimize glTF/GLB, WebP/AVIF, audio, textures; measure. No third-party trackers or asset services receiving child data. Human playtest is essential: a passing test can prove mechanics but not fun.

## Engine selection

Evaluate Bevy first for substantial 2D/3D; Three.js, PixiJS, Phaser, Canvas, DOM, Macroquad, Babylon.js or other runtime if appropriate. Compare identical challenge rules/assets/camera/mesh counts/resolution/inputs, startup transfer, frame timing, memory, battery, device coverage, compile/development time and teardown. See [engine probe](../../benchmarks/engine-comparison/README.md) and [verification](../engineering/verification.md). A 3D prototype is not a catalog game. First Bevy raw WASM 75,745,270 bytes; gzip 10,460,747 bytes, above initial 5 MB target. Verified Binaryen 133 output 20,212,108 raw / 6,552,113 gzip bytes (37.36% gzip reduction); still above target. Same-scene comparison at 384ea14 favors Three.js (431 KB estimated total gzip vs Bevy 6.69 MB, 166 vs 941 ms local startup, 16.7 vs 133.3 ms software-GPU frame median). Use Three.js with shared Rust/WASM as first production candidate; evaluate other engines where measured benefits justify. Physical-device and human playtest gates remain; no engine approved for production on compile alone.

### Mandatory authoritative round invariants

Generated dispatch rejects ineligible roster counts and duplicate/empty IDs or invalid/duplicate player numbers at construction; party duration must be positive and shorter than the room lifetime at compile time. A catalog-driven native contract test exercises every allowed and disallowed roster size, declared deadline, stale/unknown/expired input, stable serialized slug, exact restoration of host/guest views, future-only refresh boundaries and final roster scores. Game-specific rules and viewer-specific privacy still require their own tests. No game agents need to register additional shared tests.
