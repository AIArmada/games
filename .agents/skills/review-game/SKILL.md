---
name: review-game
description: Independently review cartridge gameplay, authority, accessibility, performance and evidence before acceptance.
---

Read [submission checklist](../../../docs/games/submission.md), [cartridge contract](../../../docs/games/cartridge.md), platform/game rules and PR exact head/base. Review game-owned diff and metadata, not screenshots or author claims alone. Confirm scope, no unrelated global edits or unapproved dependencies, no placeholders, original/licensed assets and EN/MS content. Inspect pure rules, WASM imports, server-only privacy, actual inputs and lifecycle; check native edge cases, score/sequence/time validation and viewer redaction for party. Confirm declared modes and device capabilities match shipped implementation.

Run independent real player journey when environment permits; try first-time instructions, difficulty, success/failure, restart, keyboard/touch, focus, contrast, viewport and navigation cleanup. Verify actual scoped and full CI on exact head; inspect failures/logs, budgets and artifact evidence. Do not approve empty test filters, mocked gameplay, stale CI, weak assertions, privacy leakage, fabricated performance or physical-device claims. For party use multiple contexts and check frozen roster, reconnect and revocation where applicable. For offline claim verify actual file played offline and notices.

Classify findings: blocking (broken gameplay, security/privacy, invalid authority, missing mandatory gates), important (usability/performance/test gaps), and optional improvements. Provide concrete path/symbol, reproducible condition, expected vs actual, severity, and minimal fix/test. Distinguish observed facts from risks; record unrun human/physical/production gates. No blanket approval because tests passed; no invented blockers or scope creep. Merge only with user authorization and verified exact head/base.

Review a whole round using the [playtest guide](../../../docs/games/playtesting.md). Identify the first confusing action or unfair outcome and the evidence that explains it. Check that visuals, animation timing, camera and audio teach the same event. Verify TypeScript rule tests where selected and inspect both initial and deferred bytes. Require evidence of graphics adaptation for continuous 3D and distinguish observed replay interest from an automated replay check.
