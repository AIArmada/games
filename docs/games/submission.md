# Game PR acceptance checklist

Copy this checklist to the PR description. Mark only evidence-backed applicable items; explain N/A and any blocked check. Passing CI is not production certification. The independent reviewer should use [review-game](../../.agents/skills/review-game/SKILL.md) and the [verification guide](../engineering/verification.md).

## Identity and scope

- [ ] Read [platform capability map](platform-capabilities.md), inspect actual contracts and current versions, and document capability selection (used/excluded/shared gap, reason, implementation owner and evidence). Do not create duplicate services or treat optional infrastructure as activated.

- [ ] Unique slug, version, concept, per-mode player ranges, runtime, renderer, actual inputs, topology, display, timing, relationship, authority and result eligibility match the typed manifest. Existing cartridges with changed runtime files or manifest metadata must increase their version (`npm run games:versions -- origin/main HEAD` after committing).
- [ ] One owned cartridge and optional game-specific documentation; no unrelated edits, manual registry, duplicate room/runtime code, hidden placeholders, shims or stale generated artifacts.
- [ ] EN/MS interface, instructions, game feedback, results/replay and error states; direct play needs no account.
- [ ] All assets original or licensed with provenance, distribution terms and required notices; no tracking or external asset fetches.

## Gameplay and accessibility

- [ ] Follow the [playtest guide](playtesting.md). Show the signature action, a mistake and recovery. Record the visual, sound and motion cues, what a fresh player tried, one revision and its outcome or mark human testing pending.
- [ ] Capture the busiest moment at phone size. Check muted and reduced-motion play. Continuous 3D demonstrates graphics adaptation and recovery without changing gameplay or hiding key information.

- [ ] Real player journey demonstrates start, meaningful choices/actions, win/loss or completion, score/feedback, reset/replay and valid boundaries.
- [ ] Difficulty and controls are explained; keyboard/touch/pointer behave as declared, visible focus, readable contrast and mobile layout; no information conveyed solely by color/audio.
- [ ] Time, seed and input rules testable; no stuck inputs, unbounded timers/listeners or retained canvas after navigation. Pause/resume or explicit no-pause behavior fits the mode.

## Authority and privacy (party only)

- [ ] Native server round validates frozen roster, correct round ID, sequence, value and time; final scores and phase deadlines are authoritative.
- [ ] Serialize/restore and viewer-specific projections safe; no private answer bank, token or future content in client assets.
- [ ] Actual host/guest journeys test every declared party capability, required roster, accepted/rejected input, scoring/finish and shared lifecycle. No separate socket or polling loop.
- [ ] Reload/reconnect and revoked/stale input tested as applicable; no optimistic score authority or durable guest tracking.

## Evidence

- [ ] Scoped `games:verify` (fresh local build and app running), including TypeScript rule tests or applicable native and compiled/emitted/served WASM checks. For TypeScript verify play with WebAssembly unavailable. Confirm Rust formatting, Clippy, TypeScript, lint, import boundaries, production build, asset budget and private-asset checks pass.
- [ ] Full CI green at submitted SHA, including all discovered games. Link run and browser evidence.
- [ ] Record [delivery tiers](cartridge.md#delivery-tiers), incremental initial and inclusive total gzip per mode. Verify the linked approval for immersive exceptions. Export a playable action locator per browser journey. Check optional download failure and actual request timing. Record actual bytes, startup/frame metrics where measured, device/browser/resolution, and cleanup evidence. Offline claim requires actual offline journey and license notices.
- [ ] Independent code/game review complete or explicitly pending. Human playtest and real device/accessibility review are recorded separately; do not infer them from Chromium emulation.

## PR evidence fields

Game slug / version / branch / base / exact head:

Concept and supported modes / inputs / device requirements:

Capability selection (used, excluded, shared gaps, ownership and verification):

Changed paths and scope exceptions (approved shared PR links if needed):

Commands actually executed, pass/fail, exact CI run and artifacts:

Measured transfer / frame / startup / lifecycle observations and environments:

Asset provenance file(s) and translation review:

Human playtest, physical devices, limitations, unrun checks and blockers:

Reviewer verdict / next action:

## Development cutover acceptance

- [ ] No backward compatibility, legacy paths, leftovers or backfill. Update canonical contracts, consumers, base migrations, fixtures and documentation together; remove obsolete code/assets and reject incompatible state. Retain actual supported functionality and negative regression tests. Report any unresolved violations before merge. This owner rule remains in force until explicitly revoked.
