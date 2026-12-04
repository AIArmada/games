# Architecture decision record

Decisions below are adopted direction unless marked proposed or pending. Revisit with measured evidence and record replacement; no legacy paths kept merely because a decision changes.

| ID | Decision | Rationale / status |
|---|---|---|
| A-001 | Global from day one, launch Malaysia | English/Malay first; locale, country, culture and legal market separate |
| A-002 | Rust backbone, technology-agnostic presentation | Reusable Rust/WASM rules/server, engine per game/device; no zero-JS dogma |
| A-003 | Laravel Rust 0.2 existing scaffold, React/Inertia shell | Preserve verified foundation; Rust UI framework not benchmarked, no mandatory React rendering inside all games |
| A-004 | Conventional feature ownership; no branded directory | Single state owner, pure contracts, discovery; no speculative framework or compatibility shims |
| A-005 | PostgreSQL only, shared transient cache | Current starter DB and room-cache design; future UUIDv7/UTC/JSONB as appropriate, production Redis semantics need evidence |
| A-006 | Guest-first, private rooms with host approval | Code locator not authentication, bounded state and no public chat |
| A-007 | Manifest-discovered independent lazy cartridges | No hand-maintained catalog/test list; no global engine bundle |
| A-008 | First Fast Tap HTTP party | Demonstrated server-authoritative flow; latency fairness not certified; realtime transport pending |
| A-009 | Bevy evaluated first for substantial games | ECS/plugins/shared Rust, but browser costs measured. Three.js remains candidate; no engine imposed |
| A-010 | CI proof + human/device review | Main CI verifies actual browser flows; compile alone is not gameplay or release certification |
| A-011 | Stacked work when expensive run active | PR #2 based on foundation to avoid cancelling Bevy; explicit integration and no unrequested merge |
| A-012 | No child behavioral ads; parent commerce only | Proposed monetization unapproved; legal/safety gate |
| A-013 | Repository-first handover | Stable roadmap, evidence SHA and actual PRs, no chat dependency |

## Engine evidence 2026-12-04

Bevy 0.20.1 build at c314c79, [run 47367180499](https://github.com/AIArmada/games/actions/runs/47367180499): two pure rule tests pass, release WASM build and wasm-bindgen 0.2.130 pass, Chromium launches and advances through first four movement waits. Final movement wait times out (browser.mjs line 42); game rules stop movement as soon as final collectible is reached, so the center-position predicate is likely unreachable. Correct test to wait for actual 4/4 terminal outcome, not center. Verify rerun before claiming completion.

Raw probe_bg.wasm 75,745,270 bytes; gzip 10,460,747 bytes. JS glue 103,241 raw / 14,923 gzip bytes. Above proposed 5 MB initial transfer. No startup or frame metrics reported because journey failed. Release compile 3m38s, bindgen CLI compile 1m08s in that CI environment. Artifact [15856998121](https://github.com/AIArmada/games/actions/runs/47367180499/artifacts/15856998121) contains generated dependency lockfile and size evidence. Retrieve/review/commit lockfile; compare optimized WASM, feature set, wasm-opt and same-scene Three.js. CI software GPU not device benchmark. No production engine selection finalized.

Open decisions: final brand/domain, UI framework migration only if measured, exact realtime transport and credential design, hosting/deployment, locale expansion, content pipeline, SDK abstractions after consumers, pricing and monetization, legal jurisdiction/consent, target devices/reference network. No unapproved business assumptions coded as policy.

## Verified follow-up

[Engine probe 47369870494](https://github.com/AIArmada/games/actions/runs/47369870494) at 2224537 succeeded after the final-target assertion correction. Startup 837.2 ms on CI; browser animation-frame median 133.4 ms, p95 166.7 ms on software rendering. WASM gzip remains 10,460,747 bytes. No device performance certification; optimize and compare before production. PR #1 merged into main at 0651daeb81e3cf16fa36e5aa021de92cc6bc3914. PR #2 retargeted to main, independent CI passed at e6437af, combined verification required.

## Binaryen optimization evidence

[Engine run 47372914156](https://github.com/AIArmada/games/actions/runs/47372914156) at 87e26c5 passed. Binaryen 133 -Oz --strip-debug after wasm-bindgen: raw 75,745,270 -> 20,212,108 bytes; gzip 10,460,747 -> 6,552,113 bytes (37.36% smaller). Startup 919.5 ms, animation-frame median 133.3 ms, p95 150 ms under software GPU; no hardware claim. Gameplay and restart passed. The exact 519-package lockfile is committed and temporary artifact import removed; final locked-build CI pending. 5 MB target not met; further optimization and same-scene comparison required. This is a measured size win, not proof of better startup or physical-device performance.
