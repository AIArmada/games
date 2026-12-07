# Current handover — December 5, 2026

Repository [AIArmada/games](https://github.com/AIArmada/games). Working name Playroom. Last observed main `3657a3115309a2a3edfb15f04d85373f2e3ce7a8`. #69–#71 and #74 merged after full PR-head CI. Always check live head, open PRs, CI and working tree; this is a dated checkpoint, not a promise of future status.

## Start here

- Assigned game agent: [quick start](games/quick-start.md), relevant skills and [submission checklist](games/submission.md). Own one cartridge and PR, not the global trackers.
- Platform agent: [AGENTS](../AGENTS.md), [roadmap](ROADMAP.md), [operations](engineering/operations.md), [verification](engineering/verification.md). Prefer actual shared needs to speculative systems.
- All historical milestones, failed checks, benchmark details and prior handover entries remain preserved in the [immutable predecessor handover at 425d1154](https://github.com/AIArmada/games/blob/425d1154da82988ddb34e9226734eec6b5a14def/docs/HANDOVER.md). Use exact linked PRs and runs, not old pending statements as current status.

## Current implemented platform

Eight solo cartridges (inspect games/*/game.json for actual current catalog); Fast Tap and Brain Battle also support party. Typed manifest/discovery, independent native/WASM and actual browser tests; current runtime rust-wasm or rust-server, renderer dom or three. No manual registry. Native Reverb/Echo, private HttpOnly room admissions, Redis CAS and fixed TTL, per-admission notification/snapshot recovery, authoritative party scores and playlists, capability gate, lazy load/recovery, shared held-input, browser and WASM source isolation, asset budgets and clean release preflight. PostgreSQL baseline and real disposable logical restore; no durable player records. Original standalone Skyline Sprint and Sudoku trials qualified offline. No physical-device, production-hosting or universal engine certification.

## Recent exact verified milestones

| Work | Verified head | Full CI | Merged main |
|---|---|---|---|
| Shared round invariants, completed projection, selection/input/recovery, asset budgets | e1499d76 | [47511051961](https://github.com/AIArmada/games/actions/runs/47511051961) | d77465b1 (#45) |
| Device capability gate | d0bde545 | [47508199959](https://github.com/AIArmada/games/actions/runs/47508199959) | bf729711 (#46) |
| Actual rustc WASM dependency ownership | 3459fc5b | [47512094552](https://github.com/AIArmada/games/actions/runs/47512094552) | 878bf465 (#50) |
| Per-client party 3D recovery, failed downloads, authoritative playlist feasibility (#51 included) | 62acb6ed | [47513529580](https://github.com/AIArmada/games/actions/runs/47513529580) | 9b1c4747 (#52) |
| PostgreSQL isolated logical backup/restore, UUIDv7 and uniqueness | 0dbd40cf | [47516039629](https://github.com/AIArmada/games/actions/runs/47516039629) | 0329d57d (#53) |
| Complete CSP and secure WebSocket origin qualification | b3813477 | [47517014566](https://github.com/AIArmada/games/actions/runs/47517014566) | 530264e9 (#54) |
| Clean rebuilt catalog/assets, old fixture HTTP 404 | 9a7ff730 | [47517784231](https://github.com/AIArmada/games/actions/runs/47517784231) | 16162724 (#55) |
| Localized keyboard bypass, remote-origin exception rejection | 0dd0e1da | [47518665041](https://github.com/AIArmada/games/actions/runs/47518665041) | 469856c5 (#56) |
| Staging harness local HTTP/WS cookies/transport, full integrated browser suite | 2d574487 | [47519473528](https://github.com/AIArmada/games/actions/runs/47519473528) | 425d1154 (#57) |
| Agent onboarding, 18 skills, executable documentation checks, full integration | 2d4d2a07 | [47522655263](https://github.com/AIArmada/games/actions/runs/47522655263) | a1a0d387 (#59) |

#57 Rust job 145672427163: actual backup/restore passed, fixture integration 14 routes/40 assets, clean preflight 13 routes/39 assets, local HTTP/WS host/guest admissions verified. Actual process recovery observed: Redis 2334ms preserved state across two processes, app crash recovery 369ms, Reverb reconnect 299ms; snapshot retry 6703ms/3 attempts, deferred cooldown 31003ms/2 attempts, ambiguous mutation one command reconciled. Skyline Sprint and Sudoku played to finish offline. These are CI observations, not production SLOs.

Sustained workload #35 verified b61b8188, [CI 47501975818](https://github.com/AIArmada/games/actions/runs/47501975818): six concurrent rooms, 24 players, 16 rounds each, 3072 accepted inputs with exact results. p50 8.02ms/p95 33.79ms/max 76.08ms in CI. See historical handover for earlier milestones and actual engine measurements.

## Remaining work

- [#24](https://github.com/AIArmada/games/issues/24): approved staging target/provider and access, actual HTTPS/WSS secure admissions, physical device/QR, provider recovery/rollback and independent safety review. No hosting or purchase approved. CI rehearsal is not live qualification.
- [#58](https://github.com/AIArmada/games/issues/58): approve durable result ownership, consent/retention/deletion, before persistent PostgreSQL results or family accounts. Direct solo and guest play do not depend on these decisions.
- [#61](https://github.com/AIArmada/games/issues/61) public competitive leaderboards and [#62](https://github.com/AIArmada/games/issues/62) first-party analytics including country/device and voluntary age/gender are owner-approved objectives. [Policy](product/competition-and-analytics.md) proposes phased design; unresolved consent, retention, publication and privacy gates prevent activation.
- [#60](https://github.com/AIArmada/games/issues/60) independent onboarding trial is ready for assignment; independent game agents expand catalog; shared platform changes require real use cases and lead review. Additional locales require reviewed content/translation; commercial scope unapproved. No compatibility shims, legacy paths or placeholder features.

## Current platform work

Policy-only #63 passed both jobs in [CI 47525928177](https://github.com/AIArmada/games/actions/runs/47525928177) at `6ffbc6f6` and merged into `410acd10`. It records approved objectives and proposed defaults, not collection or personal-data authorization. No schema, ingestion, ranking or dashboard exists. Independent cartridge development is unblocked.

The runtime catalog now deserializes the same typed manifest used by the build validator; solo and party routing and roster tests consume typed mode/range accessors rather than JSON field lookups. Source-to-runtime serialization equality is checked for every discovered cartridge, including the temporary CI party-only fixture. Verified by [CI 47528531137](https://github.com/AIArmada/games/actions/runs/47528531137) at `adce274e`; merged #64 into `8c5adbf2`.

Versioned party authority: generated private Redis round tags now include the manifest game version, and completed round results carry that server-owned version. Mismatched and unversioned round tags are rejected; browser snapshots retain the existing contract. Verified by [CI 47530267993](https://github.com/AIArmada/games/actions/runs/47530267993), merged #65 into `2821a723`. Drain rooms before deploying this incompatible state format; no compatibility decoder, durable result store or public ranking. Version bumps must accompany rules changes; a version tag alone is not a rules fingerprint.

Version progression gate: [CI 47530678202](https://github.com/AIArmada/games/actions/runs/47530678202) at `ceba6c44`, merged #66 into `abf504dd`. Atomic maintenance pause and nonexpiring drain gate: [CI 47531616466](https://github.com/AIArmada/games/actions/runs/47531616466) at `a8d54e8`, merged #67 into `2b0edbe6`. Both jobs passed in each run, including real Redis tests for #67. Initial deployment of these changes still requires the existing configuration pause and room drain.

Read-only release preflight verifies native Inertia HTML and JSON representations, Vary, expected component/URL/catalog props, asset version consistency and stale-version reload. Both jobs passed in [CI 47533530031](https://github.com/AIArmada/games/actions/runs/47533530031) at `2d37efe`; merged #68 into `f0341ab7`. No new framework adapter or API.

Developer reload: existing nodemon server/queue processes now watch cartridge Rust/JSON sources and build.rs. CI exercises actual nodemon restarts against temporary source fixtures, not a string-only assertion; browser WASM rebuild remains explicit. Verified in CI 47536132025 at 59ef3749 and merged #69 into 73079086.

Compiled/emitted/served WASM equality verified in CI 47535889685 at 2245bcf4 and merged #70 into 5e3f84ae. Static glob option ownership regression verified in CI 47536605934 at d45abbfe and merged #71 into 26035258.

GP-01 ([issue #75](https://github.com/AIArmada/games/issues/75)): user explicitly approved native gameplay and display capabilities as launch scope. First shared presentation increment adds host-controlled fullscreen/viewport projection using the existing party room, QR, game stage and authoritative connection, with host pairing and admission management hidden. Browser regression covers entry, hidden pairing and management, exit and unchanged room identity. Full CI passed and #74 merged. Independent read-only display admissions, browser-only offline play, same-device multiplayer, gamepads, asynchronous and high-frequency transport were distinct implementation gates; no claim of completion. See product vision and roadmap.

GP-01 host presentation #74 verified both jobs in CI 47670043382 at 45a3b329 and merged into 3657a311. Physical displays and remaining GP-01 modes are tracked in issue #75.

Owner's standing development rule: no backward compatibility, legacy paths, leftovers or backfill until explicitly revoked. PR #76 initial head 5d0205f0 passed CI 47670519735; follow-up extends strict state decoding into Fast Tap and Brain Battle, advances both manifest versions and adds nested rejection tests. All three migrations remain base creation migrations. No live data reset; drain rooms before deploying changed game versions. Final combined CI 47678447896 passed and #76 merged 49b10bd4; Sudoku #73 CI 47678552591 passed and merged 8f233cc5 without checkpoint compatibility. Full file-level cleanup audit remains open; no claim of exhaustive semantic review.

GP-01b: first native same-device simultaneous duel implemented with declared `local-duel` capability, automatic lazy discovery, independent WASM rule instances, shared keyboard slot routing, touch/pointer buttons, browser offline-after-load regression and asset budget checks. Fast Tap version 0.2.0. Full CI passed and #77 merged; this increment alone did not provide offline installation, gamepad, turn-based or split-screen support. Continue issue #75 with separate real consumers and explicit capability gates.

GP-01 verification: #77 local duel merged 2fcc56ee after complete CI 47683212377; #78 independent displays merged 3e214d56 after complete CI 47684415874. #79 gamepad assignment retargeted main; #80 pass-and-play adds Memory Match as first actual consumer, strict new reset signature and mode-specific native/WASM/browser gates. Do not claim completion before exact-head CI. Subsequent #79–82 merged gamepads, pass-and-play, typed per-mode capabilities and split-screen. Physical controller/display/casting, browser-only offline installation, cooperative/team, asynchronous and high-frequency transport remain tracked in #75.

GP-01 per-mode capability hard cutover: the game-wide fields are deleted, all eight manifests and versions updated, Rust/TypeScript/factory/build/release/browser consumers use strict mode-specific ranges, runtime, renderer, inputs, topology, display, timing, relationship, authority and result eligibility. Local-only browser cartridges no longer need a dummy solo wrapper. No old manifest reader, duplicate registry or backfill. Merged in #81; #82 adds split-screen on the canonical contract. Future modes need real implementation and verification, not permissive metadata flags. Drain rooms before deploying version-changed party cartridges.

GP-01 scope correction (owner, 2026-12-07): internet-first portal; all separate-device rooms use the same hosted private-room authority regardless of proximity. No consumer LAN distribution, local service provisioning or separate discovery/transport. #88 closed without merge; no code transferred. #84 retains only validated public runtime Reverb config shared by Inertia and CSP, independent of compiled assets, and its hosted deployment regression; LAN-specific test guard and docs removed. #83 remains an isolated browser-only offline library; #85–87 retain authoritative cooperative/team/group playlist work. Exact-head CI for #83 47695894835, #85 47704224104, #86 47704232639 passed; #84 requires fresh CI after narrowing and #87 final combined CI pending. Future priorities: finish synchronized verification, asynchronous sessions, high-frequency simulation, tournaments/larger private events, casting and physical device qualification. Issue #75 is authoritative. No merges without authorization.

GP-01d #85: Circuit Relay provides hosted cooperative turn-based play for 2–4 approved players, shared progress and exact turn/sequence authority, initially excluded from individual standings. Full isolated CI 47704224104 passed; synchronized CI required. #86 adds team gameplay and #87 replaces individual-only playlist selection with typed group standings.

GP-01d #86: Signal Sprint adds balanced four-player hosted team competition and independent authoritative team sequences. Isolated full CI 47704232639 passed.

GP-01d #87: relationship-specific completed outcomes, homogeneous playlist selection, cooperative goal totals, team wins/draws and frozen membership, strict persisted schedule validation, bilingual host/player/display standings. Native, HTTP and actual group browser journeys passed full isolated CI 47751522890 at fabd69e2. The synchronized stack #84 → #83 → #85 → #86 → #87 requires exact-head combined CI; verify before authorized merge. No LAN distribution, local multi-device server or separate authority. Next priorities: asynchronous gameplay, high-frequency simulation, larger private tournaments, casting and device qualification; durable identity/public rankings remain separately gated. #75 tracks remaining scope.

Build/release optimization: selective verified WASM cache, automatic Vite dev rebuilds and unchanged generated Rust metadata preservation implemented on a separate platform PR from current main. Conservative Cargo game-directory discovery retained so new/removed cartridges and manifest file validation cannot be bypassed. Exact-head CI and release packaging verification remain required.

Build optimization follow-up: actual Vite watcher regression, cache stamp exclusion from native watcher, strict release payload hashes, version-matched Laravel Rust v0.2.0 deployment guide consulted. Release job gated by both acceptance jobs on non-PR runs; packaged native release-mode server preflight and archive upload, no deployment credentials or production activation. New release package tests run on PRs; full CI and actual release job must be observed before certifying release artifacts.

#91 CI 47936787189: frontend reached lint after cache, actual Vite watcher, native watcher and packaging boundary tests; exact CI formatter diff applied. Release smoke config now uses the same native Reverb endpoint/CSP contract as release preflight and starts the packaged Reverb process. Rust/combined CI still required.

#91 CI 47937060004: frontend cache, watcher and package tests passed again and formatting passed. Seven denied lint warnings required explicit deterministic path sort comparators; corrected without suppressing rules. Full exact-head acceptance remains required.

#91 release qualification also runs before merging PRs that change the CI/build/release toolchain, lockfiles or runtime view/static files; regular game-only PRs avoid that extra release-mode compilation. Actual PR artifact is explicitly a preview of the tested checkout. No deployment action or production access is added.
