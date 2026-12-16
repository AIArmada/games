# Engineering and product handbook

This handbook is the persistent, agent-independent source of project intent and operational knowledge. Start here, not from chat history. Playroom is a working title. The repository is AIArmada/games; actual GitHub PRs, files, lockfiles and CI logs take precedence over any dated snapshot.

| Document | Purpose |
|---|---|
| [Handover](HANDOVER.md) | Exact checkpoints, evidence, blockers and resume order |
| [Roadmap](ROADMAP.md) | Stable work IDs, dependencies, acceptance and priorities |
| [Product specification](product/vision.md) | Global product, users, modes, launch, monetization |
| [Competition and analytics](product/competition-and-analytics.md) | Public rankings, demographic research, privacy boundaries and staged delivery |
| [Architecture](architecture/system.md) | Current repository map, ownership, future platform boundaries |
| [Status](architecture/status.md) | Implemented and unimplemented capabilities |
| [Decisions](architecture/decisions.md) | Adopted decisions and unresolved tradeoffs |
| [Game platform capabilities](games/platform-capabilities.md) | Mandatory technical capability selection before any game design; actual ownership, examples and limitations |
| [Game developer quick start](games/quick-start.md) | Ordered independent-agent workflow, commands, references and handoff prompt |
| [Playtesting](games/playtesting.md) | Design a representative round, tune feedback and record human observations |
| [Game submission checklist](games/submission.md) | Definition of done and evidence fields |
| [Game development](games/cartridge.md) | End-to-end cartridge implementation and asset/content contract |
| [Brain Battle](games/brain-battle.md) | Trivia cartridge contract and evidence |
| [Treasure Island](games/treasure-island.md) | First Three.js exploration cartridge and evidence |
| [Sudoku Prism](games/sudoku.md) | Sculptural 3D Sudoku, unique puzzles, accessible controls and offline trial |
| [Skyline Sprint](games/skyline-sprint.md) | Advanced 3D racing trial, simulation and rendering contract |
| [Number Trail](games/number-trail.md) | Sequential puzzle and first complete-source factory consumer |
| [Multiplayer](architecture/multiplayer.md) | Actual HTTP protocol, state and future realtime design |
| [Security and safety](engineering/security.md) | Threat model, privacy, data and release gates |
| [Verification](engineering/verification.md) | Commands, CI, browser harness, evidence and benchmarks |
| [Building Three.js games](engineering/threejs-games.md) | Renderer choice, scene lifecycle, visual quality, performance and verification; optional cartridge-specific research |
| [Operations](engineering/operations.md) | Setup, release, configuration, recovery |
| [Build and release playbook](engineering/build-release.md) | Scoped builds, development reload and immutable release packaging |
| [Realtime implementation](engineering/realtime.md) | Native Reverb, authorization, revocation and CI |
| [Room hardening](engineering/room-hardening.md) | Shared Redis and admission security |
| [Laravel Rust framework references](engineering/laravel-rust.md) | Official guides, version-matched documentation and framework skills |
| [Private competition and accounts](engineering/private-competition.md) | Authoritative private rankings, account access, future durable results gates |
| [Google authentication](engineering/google-auth.md) | Native Google sign-in, account ownership and deployment requirements |
| [UI SDK foundation](engineering/ui-sdk.md) | Shared headless React interaction behavior, version-matched skill and adoption gates |
| [Dune Rust adoption](engineering/dune.md) | Pinned development CLI, managed resources, governance gate and conversion boundary |
| [Agent workflow](engineering/agents.md) | Parallel work, task ownership, correction loop and handoff |

Normative repository instructions: [AGENTS.md](../AGENTS.md), [.agents/rules/platform.md](../.agents/rules/platform.md), [.agents/rules/games.md](../.agents/rules/games.md). Framework and project-specific skills are under [.agents/skills](../.agents/skills). Assigned game agents follow the quick start and record evidence in their own PR; platform lead maintains shared trackers. Read installed version-matched Laravel Rust docs before changing framework calls. This handbook documents current behavior separately from planned behavior. Do not implement every roadmap item in one PR, invent missing tooling or treat targets as measured results.

Run `npm run docs:check` to verify local links and npm/tool references in the game onboarding entrypoints and skills, plus discovered skill metadata. CI runs this check; it does not prove that the prose is complete or that an independent agent succeeds.

Maintenance: product decisions belong in vision/decisions; current capabilities in status; task sequence in roadmap; exact work state and evidence in handover. Update the affected documents in the same PR. Avoid duplicated mutable status tables outside those files. Links to GitHub runs and commits are evidence, not a promise that the latest revision passes.
