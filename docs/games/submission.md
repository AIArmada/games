# Game PR acceptance checklist

Copy this checklist to the PR description. Mark only evidence-backed applicable items; explain N/A and any blocked check. Passing CI is not production certification. The independent reviewer should use [review-game](../../.agents/skills/review-game/SKILL.md) and the [verification guide](../engineering/verification.md).

## Identity and scope

- [ ] Read [platform capability map](platform-capabilities.md), inspect actual contracts and current versions, and document capability selection (used/excluded/shared gap, reason, implementation owner and evidence). Do not create duplicate services or treat optional infrastructure as activated.

- [ ] Unique slug, version, concept, per-mode player ranges, runtime, renderer, actual inputs, topology, display, timing, relationship, authority and result eligibility match the typed manifest. Existing cartridges with changed runtime files or manifest metadata must increase their version (CI verifies this; locally `npm run games:versions -- origin/main HEAD` after committing, where local commands are permitted).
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

- [ ] Scoped verification evidence at the exact submitted head, by one of two routes: (a) normal local route — `games:verify` against a fresh local build with the app running, including TypeScript rule tests or applicable native and compiled/emitted/served WASM checks (for TypeScript, verify play with WebAssembly unavailable); or (b) conditional CI-only route, only when the assignment prohibits local computational verification — no local installs/builds/dev services/tests/lint were run (other than the permitted lightweight factory source-generation exception in quick-start §5, which compiles, installs, and tests nothing), the exact local commands not run are listed under PR evidence fields below, and the equivalent actual CI evidence is linked instead: the run associated with the exact submitted head, verified through its `ci-impact` artifact — for a PR the workflow tests the merge checkout (`CI_HEAD` is `github.sha`, `CI_BASE` is the PR base SHA), so the artifact and receipts record the tested merge-checkout SHA, not the branch-head SHA; verify `baseValid` is true, the artifact `base` equals current main (or the current intended stack base), and the artifact/receipt `head` matches that merge checkout, synchronizing onto the current base and rerunning first if the base has advanced — plus the selected slug/scope and the jobs CI actually ran for the contract, selected rules, applicable native/WASM checks, frontend (format, lint, types, import boundaries, production build), asset budget and private-asset checks, and browser receipt. For paths the impact classifier treats as documentation (`README.md`, `docs/**/*.md`, or `games/<slug>/**/*.md` — `.agents/**` skill paths are not in that predicate and follow the selected or full impact plan instead), the game, runtime, browser, and release jobs are skipped by design under the `docsOnly` impact plan; report only the jobs that actually ran and never report skipped jobs as passes. CI may run equivalent constituent checks rather than the literal local `games:verify` command; never claim `games:verify` or any other local command executed if it did not. Confirm Rust formatting, Clippy, TypeScript, lint, import boundaries, production build, asset budget and private-asset checks pass by whichever route applies — the CI-only route changes where a check runs, not whether it must pass.
- [ ] Full CI green for the run associated with the submitted SHA (for a PR, its tested merge checkout), including all discovered games. Link run and browser evidence. On the CI-only route, first confirm scoped CI is green for that merge checkout against the current base (check the `ci-impact` artifact: `baseValid`, artifact `base` against current main or the current intended stack base, artifact/receipt `head` as the tested merge SHA, and the selected slug/scope; if the base has advanced, synchronize and rerun first), then request full CI with the existing `full-ci` label (the workflow maps it to `CI_FORCE_FULL`; do not modify the workflow) and wait for the full results for that tested merge checkout including the Release artifact job. Distinguish skipped jobs from passes — including runs impact classifies `docsOnly` (README, `docs/**`, or `games/<slug>/**` markdown paths only; `.agents/**` paths are not `docsOnly`), whose skipped game/runtime/browser/release jobs are by design, not passes — fix actual failures at a new head, and report service/provisioning blockers that stopped a job before the submitted code ran separately — a blocker is not a pass.
- [ ] Record [delivery tiers](cartridge.md#delivery-tiers), incremental initial and inclusive total gzip per mode. Verify the linked approval for immersive exceptions. Export a playable action locator per browser journey. Check optional download failure and actual request timing. Record actual bytes, startup/frame metrics where measured, device/browser/resolution, and cleanup evidence. Offline claim requires actual offline journey and license notices.
- [ ] Independent code/game review complete or explicitly pending. Human playtest and real device/accessibility review are recorded separately; do not infer them from Chromium emulation.

## PR evidence fields

Game slug / version / branch / base / exact head:

Concept and supported modes / inputs / device requirements:

Capability selection (used, excluded, shared gaps, ownership and verification):

Changed paths and scope exceptions (approved shared PR links if needed):

Commands actually executed, pass/fail; exact local commands not run under a CI-only assignment (if any) and any missing instructions or tools encountered; exact CI run(s), impact selection and artifacts:

Measured transfer / frame / startup / lifecycle observations and environments:

Asset provenance file(s) and translation review:

Human playtest, physical devices, limitations, unrun checks and blockers:

Reviewer verdict / next action:

## Development cutover acceptance

- [ ] No backward compatibility, legacy paths, leftovers or backfill. Update canonical contracts, consumers, base migrations, fixtures and documentation together; remove obsolete code/assets and reject incompatible state. Retain actual supported functionality and negative regression tests. Report any unresolved violations before merge. This owner rule remains in force until explicitly revoked.
