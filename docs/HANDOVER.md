# Current handover — resume here

Checkpoint: 2026-12-04 (Malaysia). Repository [AIArmada/games](https://github.com/AIArmada/games). Working name Playroom. This document records the observed revisions preceding the handbook commit, not its own SHA. Fetch live PR heads and workflows before acting. Read [handbook index](README.md), [roadmap](ROADMAP.md) and [AGENTS](../AGENTS.md). All implementation intent and resumption instructions are in the repo.

## Active work and integration

| PR | Base / branch | Observed head | State |
|---|---|---|---|
| [#1 foundation](https://github.com/AIArmada/games/pull/1) | main / feature/portal-foundation | c314c797f7d82101a43f02687eaf522da79d64f8 | Draft, unmerged; handbook and Bevy test fix added after this observation |
| [#2 Brain Battle](https://github.com/AIArmada/games/pull/2) | feature/portal-foundation / feature/trivia-cartridge | 8bd2f49d50c9c37acbfe36d0d997de3a23ba51b8 | Draft, unmerged; separate stacked branch to preserve engine CI |

Do not merge either PR without authorization. PR #2 is stacked: verify against updated foundation before integration; shared docs/README may conflict because both branches updated status. Resolve using current canonical handbook and only trivia-specific changes, not duplicate stale status. No force-push over concurrent work. If owner chooses merge sequence, integrate PR #2 into foundation before merging foundation or retarget appropriately after foundation merges, and verify final combined SHA.

## Evidence already observed

- [Main CI at c314c79](https://github.com/AIArmada/games/actions/runs/47367180315): success, Rust formatting/Clippy/tests (previous count 19), frontend WASM/TS/lint/build and actual Chromium solo/host/phone/QR/replay/closure journeys. No physical-device or independent release certification.
- [Bevy at c314c79](https://github.com/AIArmada/games/actions/runs/47367180499): shared rules 2 passed, release build and bindings succeeded, Chromium journey failed at final move (line 42). Raw WASM 75,745,270 bytes / gzip 10,460,747; above target. No frame/startup metrics yet. See [decision evidence](architecture/decisions.md). Test correction included in foundation change with this handbook, not yet verified. Generated lockfile artifact exists, not yet committed.
- [Brain Battle at 8bd2f49](https://github.com/AIArmada/games/actions/runs/47368408981): native Rust formatting/Clippy/tests, WASM and TS passed; frontend formatting failed in Game.tsx/questions.json. Browser job was still running at observation. Apply exact formatter output; check live results; no assertion of full success.
- No deployment, public launch, Reverb/WS gameplay, secure production credential redesign, production 3D game, family accounts/billing or full international localization implemented.

## Resume order (concrete)

1. Fetch live heads and jobs for both PRs. Read latest failed job logs. Verify the handbook/Bevy terminal-state test commit. If Bevy journey fails, inspect screenshot/status/coordinates; fix actual reason without faking state. Capture complete run metrics and lockfile from artifact. Review and commit exact lockfile and enforce --locked. Compare optimized/alternative renderer; do not publish 10.46 MB gzip as production-ready without budget review.
2. Fix/verify trivia formatting from PR #2 job 145164425153 and any actual browser failures. Preserve question IDs, locales, rules contract; consider eliminating duplicated answer data by a generated source after verified baseline, with no competitive secrets exposed. Keep stacked base updated; inspect conflicts.
3. Update roadmap statuses and this checkpoint with exact SHA/run evidence. Obtain explicit authorization before merge. Continue M-01/M-02 production safety and realtime contract; use version-matched Laravel Rust docs, not guessed PHP APIs.
4. Next real game/SDK work: second party cartridge and generic dispatch only after actual second consumer; Bevy production cartridge only after engine/device evidence; no speculative engine lock-in. Expand localization/content and agent tooling via roadmap.

## Constraints and unknowns

Work from GitHub connector if local Rust environment unavailable; CI is the compilation authority, not a substitute for honest local limitations. Avoid cancelling long runs with tiny commits. No background execution is implied. Never assume an old status is current. No backward compatibility, legacy, dead code, no branded architecture directory. Preserve actual data if production begins. Product decisions, design and budgets are in handbook; no prior messages needed. Keep exact checkpoint updated each substantial work session.
