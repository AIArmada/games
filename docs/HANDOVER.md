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

Main has native Reverb/Echo, private per-admission invalidations, signed auth, shared Redis two-process integration and no recurring room polling. CI verifies exact installed v0.2.0 docs. Framework CORS and supported capabilities retained, user/session UUIDv7 baseline. Engine comparison favors Three.js for first browser 3D workload (see decisions); no production certification.

## Active work

[PR #7](https://github.com/AIArmada/games/pull/7), feature/multiplayer-brain-battle, based on main ad92d72. M-03: both Fast Tap and Brain Battle use manifest-generated Rust dispatch and lazy Party.tsx entrypoints. Generic start and input endpoints replace single-game routes. Quiz uses separate server-only bank and three timed questions, shuffled options, private selected answer, scores only at end. Server phase deadlines trigger bounded one-shot snapshot reads, not recurring idle polling. Native rules and real browser switch/reload journey added. Initial CI [47394087337](https://github.com/AIArmada/games/actions/runs/47394087337) failed formatting; corrected exact hunks. Run 47394607284 frontend passed; standalone cartridge rustfmt found additional formatting, corrected. Added HTTP clock-controlled game switching/invalid input coverage, exact two-correct-one-wrong browser scoring and production asset exclusion test. Rust job 145258190519 in run 47395036713 passed all native/HTTP tests, private-bank production asset scan, shared Redis and real browser game switching with exact 2/3 quiz score; frontend failed only two test-script formatter hunks, corrected. Final combined CI pending. No new dependencies. See [game contract](games/cartridge.md), [Brain Battle](games/brain-battle.md), [multiplayer](architecture/multiplayer.md). Do not merge until combined CI green. User authorized merging needed verified work; use exact head and live base verification.

## Resume order

1. Complete PR #7, verify server dispatch, authorization and actual browser game switching, answer privacy, deadlines, reconnect and both game scores.
2. G-04 first production 3D cartridge based on Three.js comparison, keep pure shared Rust/WASM rules; actual device/quality tests remain release gates.
3. EN-01/EN-02 complete mechanical manifest, ownership and harness gates. M-01 credential/abuse hardening and M-02 load/failure recovery remain.
4. Continue roadmap for regional content, family accounts, party director, deployment and physical device/human playtest.

No compatibility routes, backfill, legacy transport or speculative frameworks. No production deployment, durable results, billing or physical-device certification yet. Follow repository instructions; preserve official framework capabilities. Update exact evidence here and in roadmap after substantive work.
