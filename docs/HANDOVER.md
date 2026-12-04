# Current handover — resume here

Repository [AIArmada/games](https://github.com/AIArmada/games). Working name Playroom. Read [AGENTS](../AGENTS.md), [handbook](README.md) and [roadmap](ROADMAP.md); fetch current main, open PRs and exact CI. This checkpoint records observed predecessors, not future verification.

## Merged milestones

| PR | Main merge | Verified head / CI |
|---|---|---|
| [#1 foundation](https://github.com/AIArmada/games/pull/1) | 0651daeb81e3cf16fa36e5aa021de92cc6bc3914 | 2224537, CI 47369870533 and engine 47369870494 |
| [#2 solo Brain Battle](https://github.com/AIArmada/games/pull/2) | 6005c5f84ed5315354d38803c02d4e4bedaaa1ac | 2788221, CI 47372204102 |
| [#5 framework baseline](https://github.com/AIArmada/games/pull/5) | 3431a7be8f7a77dc5a0dc3e3d7a997d77851ea37 | 0a69373, CI 47386498960 |
| [#4 room hardening](https://github.com/AIArmada/games/pull/4) | 4514dd92361a883e7c8931e7ca05b097a19c5e8b | cf6bac8, CI 47388784882 |
| [#3 engine comparison](https://github.com/AIArmada/games/pull/3) | 4f5d100f371096aada8c79c673905153044228cf | 4ab64df, CI 47388679639 and engine 47388679618 |
| [#6 native Reverb](https://github.com/AIArmada/games/pull/6) | ad92d72787936af509d47835f70b80c537f2be4b | 8325fae, CI 47392075221; post-merge main CI [47392594319](https://github.com/AIArmada/games/actions/runs/47392594319) both jobs passed |
| [#7 multiplayer Brain Battle](https://github.com/AIArmada/games/pull/7) | 2f6a40d98548ce6a159a8dd8838539e008a93ff5 | 4c072760, CI 47395644024 and post-merge CI 47396989692 passed |
| [#8 Treasure Island](https://github.com/AIArmada/games/pull/8) | 4d22cbd291adb8589d00dabb2c47655a8f25edac | d7ca8e4, CI 47397892686 passed |
| [#9 typed manifests and discovered harness](https://github.com/AIArmada/games/pull/9) | b75f2263d242eec2f25487802723e3af58ebe8b0 | c58a5424, CI [47399750688](https://github.com/AIArmada/games/actions/runs/47399750688) both jobs passed |
| [#10 browser ownership](https://github.com/AIArmada/games/pull/10) | 6d071b4c1d813e6709b183988a3ff71cd7efcf74 | 2de64ab2, CI [47401338602](https://github.com/AIArmada/games/actions/runs/47401338602) both jobs passed |
| [#11 native discovery](https://github.com/AIArmada/games/pull/11) | 1c8f00ea18bd9d63e73357114ba2538513ea58d1 | d6af909e, CI [47401950665](https://github.com/AIArmada/games/actions/runs/47401950665) both jobs passed |
| [#12 cartridge factory and Number Trail](https://github.com/AIArmada/games/pull/12) | 2daad6c35feab53b899c7f2b61d624f218064ee5 | 8ce1365, CI [47403683605](https://github.com/AIArmada/games/actions/runs/47403683605) both jobs passed |

Main has native Reverb/Echo, private per-admission invalidations, signed auth, shared Redis two-process integration and no recurring room polling. CI verifies exact installed v0.2.0 docs. Framework CORS and supported capabilities retained, user/session UUIDv7 baseline. Engine comparison favors Three.js for first browser 3D workload (see decisions); no production certification.


## Completed M-03

[PR #7](https://github.com/AIArmada/games/pull/7), feature/multiplayer-brain-battle, based on main ad92d72. M-03: both Fast Tap and Brain Battle use manifest-generated Rust dispatch and lazy Party.tsx entrypoints. Generic start and input endpoints replace single-game routes. Quiz uses separate server-only bank and three timed questions, shuffled options, private selected answer, scores only at end. Server phase deadlines trigger bounded one-shot snapshot reads, not recurring idle polling. Native rules and real browser switch/reload journey added. Initial CI [47394087337](https://github.com/AIArmada/games/actions/runs/47394087337) failed formatting; corrected exact hunks. Run 47394607284 frontend passed; standalone cartridge rustfmt found additional formatting, corrected. Added HTTP clock-controlled game switching/invalid input coverage, exact two-correct-one-wrong browser scoring and production asset exclusion test. Rust job 145258190519 in run 47395036713 passed all native/HTTP tests, private-bank production asset scan, shared Redis and real browser game switching with exact 2/3 quiz score; frontend failed only two test-script formatter hunks, corrected. Final combined CI 47395644024 passed on 4c072760; merged into main 2f6a40d. No new dependencies. See [game contract](games/cartridge.md), [Brain Battle](games/brain-battle.md), [multiplayer](architecture/multiplayer.md). Merged after exact combined CI green. User authorized merging needed verified work; use exact head and live base verification.

## Completed EN-01/EN-02 manifest and harness work

[PR #9](https://github.com/AIArmada/games/pull/9), feature/cartridge-contract-validation, EN-01/EN-02. Typed manifest and negative fixtures, required source and browser test files, frontend literal unions, cartridge-owned solo/party/private asset checks and scoped browser runner. Initial CI 47398434910 frontend passed and Rust stopped on formatter-only hunks; corrected. Synchronized with merged Treasure Island at 4d22cbd, including its original browser journey and SwiftShader launch flags. Actual generic party start/restart asserts host and guest round ID and zero scores, while game-owned tests preserve scoring and quiz reload. Run 47399049375 passed native/HTTP and all three existing solo browser journeys; generic fresh-round assertion incorrectly required a nonempty score list, despite Brain Battle's deliberate score privacy. Corrected by moving game-specific fresh-round assertions into each party test; preserved zero-score and host/guest round identity checks. One formatter hunk corrected. Final combined CI 47399750688 passed at c58a5424, including every discovered browser journey; merged into main b75f2263. No new dependency versions.

## Completed EN-01 browser ownership gate

[PR #10](https://github.com/AIArmada/games/pull/10), feature/cartridge-import-boundaries, retargeted to main b75f2263 after #9 merged. Initial head ef01df24e835f820487ff2344b22872d78bc8c62 added TypeScript AST checks, negative fixtures and frontend CI command. Follow-up closes broad root-level glob and test-only import cases and rejects source-tree symlinks. This is a browser-source gate, not a Rust architecture audit or a sandbox; existing production private-bank asset scans remain required. No dependency changes. Local complete repository build unavailable in connector-only workflow. Exact checker and fixture blobs df702a1/856d97f passed all three local Node test groups (Node 22.16.0, TypeScript 5.8.3). CI [47401055767](https://github.com/AIArmada/games/actions/runs/47401055767) at 45274e9 passed the new ownership gate against real repository sources, all four WASM tests and TypeScript; frontend failed only two formatter hunks. CI's `vp check --fix` reported no lint/type errors. Applied both exact suggested formatting changes; Final combined CI 47401338602 passed at 2de64ab2; merged into main 6d071b4c. Physical-device gates remain pending.

## EN-02 native test discovery follow-up

Branch feature/discovered-native-cartridge-tests is stacked on PR #10 exact head 2de64ab2cb42df5496ec7ea800e3af58ebe8b0. CI 47401338602 frontend passed at that predecessor; full browser job pending when this branch was created. Build-time manifest discovery now generates native rule test modules, replacing the four one-line per-game test wrappers. The catalog HTTP test iterates every discovered game. Existing rule and browser tests are unchanged. No new dependencies or framework API changes; the HTTP test uses the existing Application.get and Inertia assertion pattern. Combined CI 47401950665 passed at d6af909e; merged into main 1c8f00ea. Generator remains a separate next task.

## EN-02 factory and Number Trail

[PR #12](https://github.com/AIArmada/games/pull/12), feature/cartridge-factory-number-trail, targets main 1c8f00ea after #11 merged. Implements a complete-source cartridge generator with dry-run, generated manifest and WASM adapter, staged preflight, no overwrite and no catalog placeholders. Factory tests reconstruct the actual fifth solo game Number Trail in a temporary directory and compare generated files. Number Trail owns pure Rust sequence/mistake rules, WASM tests, bilingual DOM UI, original SVG and real keyboard/touch/mobile browser journey. No new dependency versions. Local complete Rust build unavailable; factory, native/WASM and real browser checks must pass before merge. Initial run [47403089049](https://github.com/AIArmada/games/actions/runs/47403089049) at 3acd076f passed ownership and two negative factory groups; positive regeneration failed because Node 24 rejects cpSync into a reserved directory with errorOnExist, unlike the local Node 22 probe. Fixed structurally using exclusive per-file copies into the newly reserved directory, preserving overwrite protection and cleanup. CI [47403370638](https://github.com/AIArmada/games/actions/runs/47403370638) at 6c7d5de passed all three factory test groups, source ownership, all five actual WASM tests (Number Trail 18,859 bytes), and TypeScript. Frontend failed only three formatting hunks in two files; `vp check --fix` reported no lint/type errors. Applied exact suggested formatting. Final combined CI 47403683605 passed at 8ce1365, including actual browser gameplay, and PR #12 merged into main 2daad6c3.

## Active M-01 pending-admission expiry

Branch fix/expiring-pending-admissions is based on main 2daad6c3. Pending requests previously consumed scarce lobby slots for the room's entire two-hour lifetime. Added a typed pending/approved state, five-minute server-side deadline capped by the room lifetime, deadline-aware credentials and Reverb authorization, expired-slot pruning on successful mutations, filtered host snapshots, and one-shot client refresh at the earliest room/admission/round boundary. Approval removes the pending deadline and pairing secret; approved credentials still expire with the room. No framework API changes or new dependencies. Native and clock-controlled HTTP regressions added; full CI pending. No legacy cache deserialization, backfill, or credential compatibility path: fresh development rooms after deploy. This addresses abandoned slots, not sustained join floods, actor rate limiting, CSP, HttpOnly/rotation or distributed fencing. Exact upstream framework source lookup returned 404 in the connector; existing Request/cache/broadcast APIs are unchanged. Further framework changes require version-matched docs evidence.

## Resume order

1. Verify and merge pending-admission expiry with exact green CI.
2. Continue M-01 origin/CSP and scoped credentials design, abuse controls and M-02 load/failure recovery.
3. Qualify Treasure Island on physical devices.
4. Continue roadmap for regional content, family accounts, party director, deployment and physical device/human playtest.

No compatibility routes, backfill, legacy transport or speculative frameworks. No production deployment, durable results, billing or physical-device certification yet. Follow repository instructions; preserve official framework capabilities. Update exact evidence here and in roadmap after substantive work.
