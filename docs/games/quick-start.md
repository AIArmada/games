# Game developer quick start

For an agent assigned one new game or a bounded change to an existing game. No prior conversation is needed. The canonical technical contract is [cartridge.md](cartridge.md); this page is the ordered route through it. Read [AGENTS.md](../../AGENTS.md), [platform rules](../../.agents/rules/platform.md), [game rules](../../.agents/rules/games.md), [product vision](../product/vision.md) and the short [current handover](../HANDOVER.md). Check live main, open PRs and existing slugs before editing. A named assignment takes priority over an unrelated roadmap task.

## 1. Own your work

Use a separate branch/worktree from current main, one game slug per PR. Check whether another agent owns that slug. Own `games/<slug>/` and an associated game-specific guide under `docs/games/` if needed. Keep temporary source staging outside the catalog and untracked. Do not edit the central catalog, build dispatch, routes, shared shell, global locks/config, global skills or another cartridge merely to integrate a game. If a necessary shared contract is missing, document the smallest requested change in the PR and coordinate a separate platform PR. Do not ship a workaround or duplicate platform service. Game agents record evidence in their own PR/game guide rather than racing to edit the shared handover or roadmap; the platform lead consolidates those.

## 2. Choose a real reference

First read the mandatory [platform capability map](platform-capabilities.md). Record your capability selection in the game brief and PR: which existing modes, transports, inputs, renderers, storage and services improve this game; where they are used; why alternatives are unnecessary; which gaps require a platform PR; and the verification for each chosen capability. Read the current manifests and contracts before claiming support. This map distinguishes current usable interfaces from framework extensions and blocked features.

| Assignment | Read actual source first | Skill |
|---|---|---|
| Lightweight reaction or puzzle | [Fast Tap](../../games/fast-tap), [Number Trail](../../games/number-trail), [Memory Match](../../games/memory-match) | [develop-2d-game](../../.agents/skills/develop-2d-game/SKILL.md) |
| 3D exploration | [Treasure Island](../../games/treasure-island) | [develop-3d-game](../../.agents/skills/develop-3d-game/SKILL.md) |
| 3D racing/action | [Skyline Sprint](../../games/skyline-sprint) | [develop-3d-game](../../.agents/skills/develop-3d-game/SKILL.md) |
| DOM accessible board/puzzle | [Sudoku Prism](../../games/sudoku) (current manifest: `dom` renderer, `rust-wasm` runtime) | [develop-2d-game](../../.agents/skills/develop-2d-game/SKILL.md) |
| Continuous steering and high-frequency frames | [Pulse Dash](../../games/pulse-dash) | [develop-multiplayer-game](../../.agents/skills/develop-multiplayer-game/SKILL.md) |
| Server-authoritative party game | [Fast Tap](../../games/fast-tap), [Brain Battle](../../games/brain-battle) | [develop-multiplayer-game](../../.agents/skills/develop-multiplayer-game/SKILL.md) |
| Offline distributable solo trial | [Skyline Sprint](../../games/skyline-sprint), [Sudoku Prism](../../games/sudoku) | [test-game](../../.agents/skills/test-game/SKILL.md) |

For Three.js-specific architecture, visual quality, performance and accessibility guidance, read [Building Three.js games](../engineering/threejs-games.md).

Use reference patterns, not their assets/mechanics as a substitute for an original game. Choose `dom` for DOM/SVG/Canvas 2D or `webgl2` for Three.js or another reviewed WebGL2 engine. The renderer declares the required capability. A new renderer, runtime, device requirement, network protocol or dependency is a reviewed platform change, not a local manifest invention.

## 3. Define before coding

Use the [playtest guide](playtesting.md) to plan a single complete round before expanding the game. For device-only play select either TypeScript for direct browser iteration or Rust/WASM for portable rules. Keep one runtime across device modes. Games with party use Rust/WASM for any device modes and Rust on the server. All local results remain practice-only.

Use [reimagine](../../.agents/skills/reimagine/SKILL.md) to invent from first principles or break status-quo conventions, then formalize with [design-game](../../.agents/skills/design-game/SKILL.md): one clear player goal, meaningful decisions, readable feedback, attainable learning curve, session duration, start/finish/replay, supported input and modes. Specify win/loss or completion, deterministic rule state and edge cases, age suitability, EN/MS copy and original/licensed assets. Identify the smallest renderer; choose a [delivery tier](cartridge.md#delivery-tiers) per mode, estimate initial and total transfer and plan the tests. No sign-in requirement, external network requests, stranger matchmaking, open chat, child profiling or commercial features.

## 4. Set up and build

### Conditional source-only / CI-only route

The normal local route below remains the default for authorized workstations. If — and only if — your assignment prohibits local computational verification, skip local installs, builds, development servers, services, tests, and lint/command execution: do not run the setup in this section, the local verification commands in §6, or any install step to make the local route work. Work from bounded source reads and source writing only — current manifests, contracts, reference-game sources, rules, and browser-test journeys — and let PR CI verify the result (§6). The sole computational exception is the permitted lightweight factory source-generation in §5, and only when Node is already installed and the assignment permits it; that exception generates source only and never compiles, installs, or runs tests, so every other local computational verification command remains skipped (normal Git operations and source reads/writing are not computational verification). Record in the PR the restriction, any missing instructions or tools you encountered, the exact local commands not run, and the CI evidence for the tested checkout replacing them (see §6 for how a PR run's merge-checkout SHA maps to your submitted head, and the [submission checklist](submission.md)). Never claim a local command ran when it did not.

### Normal local route

Follow [operations](../engineering/operations.md) for the actual environment; install Rust >=1.99 with rustfmt/clippy, wasm32 target, compatible Node per package.json, PostgreSQL 19 and Redis 8. Use an isolated DB, unique Redis namespace/cache prefix and local ports per worktree. No shared or production services. In a clean checkout:

```sh
rustup component add rustfmt clippy
rustup target add wasm32-unknown-unknown
npm ci
cp .env.example .env
# Configure isolated DATABASE_URL, REDIS_URL and ROOM_REDIS_NAMESPACE first.
cargo run --locked -- key:generate
cargo run --locked -- migrate
npm run games:list
npm run dev
```

For party play configure real Reverb and matching BROWSER_REVERB_* as described in operations; run `cargo run --locked -- reverb:start` in a separate terminal. The standard dev server and queue worker watch cartridge Rust/JSON sources and build.rs as well as application sources. The Vite dev plugin automatically checks the changed cartridge and reloads after a verified WASM rebuild. Use `npm run games:build -- SLUG` for a focused build outside development; unchanged verified WASM is reused. For actual verification stop your own dev processes, remove any stale local Vite hot marker, build locked assets and run the actual server with the intended local environment. See the [CI workflow](../../.github/workflows/ci.yml) for the exact browser environment and Playwright install. Never expose a debug server publicly.

## 5. Create complete sources

Use [create-game](../../.agents/skills/create-game/SKILL.md). The factory is not a placeholder generator. Stage complete sources with a temporary `cartridge.json`, then dry-run and generate:

```sh
SLUG=my-game
SOURCE=/absolute/path/to/complete-source
npm run games:create -- "$SLUG" "$SOURCE" --dry-run
npm run games:create -- "$SLUG" "$SOURCE"
```

Replace the example slug and source path with your actual values. The code blocks use Bash. The factory refuses an existing slug. For an existing game edit only owned files. Use the actual reference manifest and `tools/create-game.test.mjs` for the spec. The temporary spec includes manifest metadata except generated id; only rust-wasm cartridges include unique snake_case wasmExports matching real exported functions.

**CI-only factory exception.** `tools/create-game.mjs`, with `tools/cartridges.mjs` and `tools/mode-contract.mjs`, imports only Node.js builtins and operates on staged complete source; it does not compile, install, or run tests. Under the CI-only route you may use the `npm run games:create` source-generation commands above only if Node is already installed and the assignment permits that lightweight generation command — never install Node or dependencies to enable it. Otherwise author the exact canonical tracked layout directly (table below): `game.json` plus the declared capability files and, for a `rust-wasm` cartridge, a `wasm.ts` matching the actual adapter contract in `tools/create-game.mjs` (`wasmAdapter`: `loadWasm` from the shared loadWasm path, `./rules.wasm?url`, exported `wasmUrl` and `loadRules`, snake_case exports mapped to camelCase, and the `Rules` type) for the exports your `wasm.rs` actually declares. Do not fabricate generated or compiled output, do not leave temporary staged sources or compiled artifacts (such as a tracked `rules.wasm`) in the tree, and never claim the factory ran if you hand-authored the files.

| Declared capability | Required game files (in addition to game.json and thumbnail.svg) |
|---|---|
| typescript | rules.ts, rules.test.mjs |
| rust-wasm | rules.rs, wasm.rs, wasm.ts (generated), wasm.test.mjs |
| Solo | Game.tsx, browser.test.mjs |
| Local duel, turns or split | Local.tsx, local.test.mjs |
| Party | party.rs, Party.tsx, party.test.mjs |

The factory generates game.json and, for rust-wasm games, wasm.ts. Each mode declares its own complete capability object (player range, runtime, renderer, inputs, topology, display, timing, relationship, authority, result eligibility). Party-only has no browser files; local-only needs no solo files. See the actual manifests and [cartridge contract](cartridge.md). The factory does not generate gameplay. Do not copy fixture IDs or test-only sources into the release catalog.

Public browser imports are your own files, approved existing external libraries and the explicit paths in `tools/check-cartridge-boundaries.mjs`: shared game contracts, adaptive-resolution, loadWasm, held-input, room cartridge props. No sibling imports or private platform internals. WASM compiler dependency checking also rejects server/test/sibling sources and environment inputs. Server-only answers stay server-side; never rely on browser secrecy. See [asset skill](../../.agents/skills/create-game-assets/SKILL.md) and [optimization skill](../../.agents/skills/optimize-game/SKILL.md).

## 6. Verify real gameplay

Follow [test-game](../../.agents/skills/test-game/SKILL.md) and [verification guide](../engineering/verification.md). Run the applicable device rule tests and any party native tests. Set the actual slug in Bash; the module name follows automatically. Run the focused commands only for applicable modes.

**CI-only evidence (conditional).** If the §4 CI-only route applies, skip the local commands in this section entirely and do not present the PR as if `npm run games:verify` ran locally. Push the source-only PR and let CI validate the actual contract. For a pull request the workflow checks out the PR merge commit and sets `CI_HEAD` to `github.sha` — that tested merge checkout — while `CI_BASE` is the PR base SHA, so the run's `ci-impact` artifact and completion receipts record the merge-checkout SHA, not your branch-head SHA. Treat the run as associated with your exact submitted head only when that checkout is the merge of your submitted head into the intended base: in `ci-impact`, verify `baseValid` is true, `base` equals current main (or the current intended stack base for a stacked PR), and `head` is the tested merge SHA, and confirm any receipts carry that same merge SHA. If the base has since advanced, synchronize your branch onto the current base and rerun before claiming the evidence — a stale-base run qualifies neither the new base nor a later head. Then confirm the selected slug/scope and read the scoped jobs CI actually ran for that game (contract and manifest validation, selected TypeScript or native rules, applicable compiled/emitted/served WASM checks, frontend format/lint/type/import-boundary/production-build and asset-budget checks, party-asset checks when applicable, and the hosted browser journey with its browser and receipt artifacts). CI may run these equivalent constituent checks instead of the literal local `npm run games:verify` command, so cite the actual jobs and artifacts, never the unrun command. A skipped job is not a pass — reconcile required selections against completed receipts. For paths the impact classifier treats as documentation (`README.md`, `docs/**/*.md`, or `games/<slug>/**/*.md` — `.agents/**` skill paths are not in that predicate), impact sets `docsOnly` and the game, runtime, browser, and release jobs are skipped by design: cite only the jobs that actually ran (such as impact and the documentation check) and never report the skipped jobs as passes. Changes outside that predicate, including skill-documentation paths, follow the selected or full impact plan instead. Fix actual failures by pushing a new head and waiting for fresh CI, and report runner or service/provisioning failures that stopped a job before the submitted code executed separately as blockers; they are neither passes nor evidence about the game. Once the scoped run is green for the merge checkout of your submitted head against the current base, request full CI by applying the existing `full-ci` PR label (the workflow maps it to the `CI_FORCE_FULL` environment; do not modify the workflow) and wait for the full results for that tested merge checkout including the Release artifact job before claiming full qualification. A result from an earlier submitted head or an earlier base never qualifies a later one.

```sh
SLUG=my-game
MODULE="${SLUG//-/_}"
# rust-wasm only:
cargo test --locked --test cartridge_rules "game_${MODULE}::"
# typescript and rust-wasm:
npm run games:test -- "$SLUG"
# Party/dual:
cargo test --locked --lib "features::rooms::rounds::game_${MODULE}::"
# All modes:
cargo fmt --check
find "games/$SLUG" -name '*.rs' -type f -exec rustfmt --edition 2024 --check {} +
cargo clippy --locked --all-targets -- -D warnings
npm run games:boundaries
npm run types:check
npm run check
npm run build
npm run games:budget
node tools/verify-party-assets.mjs
```

Start the freshly rebuilt local server (and Reverb for party). Install Playwright 1.56.1 in a separate tools directory as in CI, install Chromium, export PLAYWRIGHT_MODULE to its absolute index.mjs and BROWSER_BASE_URL to your local origin. Run:

```sh
npm run games:verify -- "$SLUG"
```

That command checks the selected TypeScript or native rules, builds/tests applicable WASM and executes all declared browser journeys. It expects a freshly built, running portal; it does not provision services. Rebuild assets/server after source changes so the browser is testing the same revision. Run full relevant checks and submit for full CI. Do not bypass tests when tools are missing; report the missing check. Under the CI-only route, reporting the missing check means naming the exact local commands not run and substituting exact-head CI evidence; no gate is waived — every applicable constituent check must still pass in CI and skipped required jobs remain blockers. For offline trial support implement an actual `trial.test.mjs`, build with `npm run games:trial -- SLUG` and run `node tools/trial-smoke.mjs SLUG`; never claim offline qualification just because a bundle builds.

## 7. Definition of done

Use [submission checklist](submission.md) and [review-game](../../.agents/skills/review-game/SKILL.md). A game must be playable end to end through real controls, not just compiled. CI establishes automated acceptance; human fun, physical-device performance, accessibility and production release remain separate gates. For a CI-only assignment, automated acceptance is the exact-head scoped-then-full CI evidence above, not a claimed local run; the human and physical-device gates remain separate and pending either way. Submit exact head, relevant commands/CI links, screenshots, observed performance, asset provenance, actual supported modes and unverified items. Do not merge without authorization. No prior chat or shared tracker edits are required for an independent game PR.

### Handoff prompt for a game agent

> Implement [game concept] as an independent cartridge in AIArmada/games. Start from the latest main in your own branch/worktree. Read AGENTS.md and docs/games/quick-start.md, then the relevant repository skills and reference cartridges. Own games/[slug]/ and any game-specific guide only. Deliver original, polished, bilingual, direct-play gameplay, using canonical runtime/authority contracts and runtime-specific rules tests and real browser journeys. No registry edits, duplicate infrastructure, new dependency without review, legacy, placeholder features or unverified claims. Follow docs/games/submission.md, open one PR and record exact evidence and blockers there. If your assignment prohibits local computational verification, follow the source-only/CI-only route in §4: record missing instructions or tools and the exact local commands not run, and record exact-head scoped-then-full CI evidence instead — never claim a local command ran when it did not. Do not merge without authorization.
