# Game platform — agent entrypoint

Start every task by reading [docs/README.md](docs/README.md), [docs/HANDOVER.md](docs/HANDOVER.md) and [docs/ROADMAP.md](docs/ROADMAP.md). Assigned game developers must read the [platform capability map](docs/games/platform-capabilities.md) before choosing a game design, and should follow [game developer quick start](docs/games/quick-start.md) and [submission checklist](docs/games/submission.md). Then read the relevant rules and domain documentation. GitHub, not a conversation, is the source of truth. The handover is an observed checkpoint, never a substitute for checking the live branch, PR, and CI. The platform lead updates it before ending a substantial shared-platform session; game agents record exact evidence and blockers in their own PR and game-specific guide, leaving global tracking to the lead. Never mark a feature complete merely because code was committed.

# Laravel for Rust Application

This is a full-stack Laravel for Rust application with an Inertia + React + TypeScript + Tailwind frontend. UI SDK (`@ui-sdk/core` and `@ui-sdk/react`) is the shared interactive UI foundation. Before using UI SDK, follow the `.agents/skills/ui-sdk/SKILL.md` skill and read `node_modules/@ui-sdk/react/docs/llms.txt` plus the relevant installed component pages. Use public component subpath imports, not a parallel component library or hand-written modal/selection behaviors. Keep native game renderers and domain-specific gameplay controls. Do not expose agent actions, WebMCP, or room credentials without separate authorization and safety review.

## Official framework references

Read the [Laravel Rust overview](https://laravel.com/rust), [installation guide](https://laravel.com/rust/docs/installation), and [development guide](https://laravel.com/rust/docs/development). Follow the [framework reference policy](docs/engineering/laravel-rust.md) before changing framework APIs. Online guides describe current upstream capabilities; the installed Cargo.lock version's bundled docs and source determine usable APIs. Record the version and guides actually consulted with verification evidence. Never guess a signature if version-matched evidence is unavailable.

## Project Layout

- `src/app.rs` — Application configuration (`Application::configure()`), migrations, auth, routing, and middleware.
- `src/routes/` — Web, API and broadcasting channel routes.
- `src/http/handlers/` — Request handlers organized by resource.
- `src/http/middleware/` — Application middleware (including `HandleInertiaRequests`).
- `src/models/` — Database models and factories.
- `src/config/` — Application configuration structs.
- Add domain events, listeners and seeders only when an actual feature requires them; no scaffold examples.
- `database/migrations/` — Canonical forward-only PostgreSQL 19 migrations. Use native UUIDv7 model identifiers, matching foreign keys and JSONB for flexible JSON data. While greenfield, edit the original migrations directly; no alteration migrations, backfill, compatibility aliases or legacy paths for pre-release schema changes.
- `resources/js/pages/` — Inertia React page components.
- `tests/` — Feature and direct component tests (`#[laravel::test]`).

## Commands

- Run tests: `cargo test` (filter by name, e.g. `cargo test posts`)
- Run app commands: `laravel <command>` (e.g. `laravel route:list`, `laravel list`, `laravel migrate`), or `cargo run -- <command>` if the `laravel` CLI is not installed
- Lint Rust: `cargo clippy --all-targets`
- Format Rust: `cargo fmt`
- Typecheck frontend: `npm run types:check`
- Lint/format frontend: `npm run check` / `npm run check:fix`
- Build frontend assets: `npm run build` (or `npm run build:ssr` for SSR)

## Conventions

- Check the installed framework docs first. Never guess Laravel for Rust APIs from Laravel PHP or other Rust frameworks—use the `writing-laravel-rust-apps` skill to locate and read the exact Markdown docs for the installed `laravel-rust` version.
- Check sibling files before adding new code and match the application's existing patterns. Be disciplined about creating new folders—organize cleanly by domain, keep a model's factory and policy in the same file as the model, and group small sets of events or listeners together rather than splitting every type into its own file.
- Keep handlers lean and resource-oriented, using standard CRUD actions (`index`, `show`, `create`, `store`, `edit`, `update`, `destroy`). When an operation doesn't fit those verbs, create a focused sub-resource handler module rather than adding custom verb functions to an existing resource.
- Write expressive, direct, idiomatic Rust. Favor clear domain names, short cohesive functions, and shallow structure over layers of indirection (no speculative repositories or abstract wrappers). Use comments sparingly—only for a non-obvious *why*, never to narrate what the code does.
- Keep tests straightforward and focused on app behavior. Write HTTP feature tests (`app.get`, `app.post`, etc.) with subsystem fakes (`queue::fake`, `mail::fake`, etc.), and test jobs, listeners, and scheduled logic directly in their own test files. Verify changes with real tests rather than throwaway scripts, and do not test framework behavior itself.

## Skills

Load the relevant skill under `.agents/skills/` when working on these areas:

- `writing-laravel-rust-apps` — Locating version-matched framework docs, application structure, resource handlers, action functions, and Rust style.
- `database-and-models` — Models, typed queries, relationships, forward-only migrations, schema builder, and factories.
- `validation-and-input` — Typed request bodies (`Valid<T>`), query structs (`Query<T>`), authorization hooks, and custom rules.
- `auth-and-authorization` — Session/request authentication, auth pages, `#[policy]` structs, and permission checks.
- `queues-and-workflows` — Queued jobs, durable workflows, events, listeners, and scheduled tasks.
- `testing-laravel-rust-apps` — Writing feature tests, database/factory/seeder setup, faking subsystems, and testing jobs and scheduled code directly.
- `inertia-frontend` — Building Inertia v3 + React + TypeScript pages, forms, shared props, and Vite Plus assets.
- `upgrading-laravel-rust` — Upgrading `laravel-rust` to the latest release and applying applicable changes from the bundled `docs/upgrade.md`.

## Game-specific skills

Before implementing a cartridge, record a capability selection in the design brief and PR: platform features used, why, relevant public contracts/reference games, excluded features and any shared gap. Read the capability map, inspect current main and manifests, and use installed framework docs. Consider every supported mode and input/device class, persistence, synchronization, accessibility, offline play, internationalization, performance and release gates. Use only relevant capabilities; don't force every service into every game. Missing shared functionality requires a coordinated platform change, not a private game-level service.

Read `create-game` and choose the applicable `design-game`, `develop-2d-game`, `develop-3d-game`, `develop-multiplayer-game`, `create-game-assets`, `test-game`, `optimize-game` and `review-game` skills under `.agents/skills/`. `resume-project` handles resumption. These are repository instructions, not installed external tools. Start from actual reference cartridges and the quick start; do not change shared contracts without coordination.

## Non-negotiable development cutover rule

Until the owner explicitly revokes this rule: **no backward compatibility, no legacy code or paths, no leftovers, and no backfill**. This applies to the entire existing repository and every new change. Change canonical contracts, base migrations, callers, fixtures, tests and documentation together. Delete replaced APIs, obsolete implementations, compatibility aliases, old readers/writers and stale references instead of preserving them. Do not add data conversion, migration or backfill paths to support obsolete pre-release formats. Reject incompatible state and use isolated development resets or an authorized room drain where needed; never destroy live or shared data without explicit authorization. Preserve legitimate supported framework capabilities, current device support, safe error handling and useful negative regression tests; they are not backward compatibility. Review all affected consumers and report unresolved violations before merge.

## Game platform engineering contract

Read .agents/rules/platform.md and .agents/rules/games.md before game or platform work. The product is a global, family-friendly browser portal launching in Malaysia. Rust is the backbone of server and shared browser logic, not a restriction on rendering or UI technology. Do not replace working technology without measured benefit.

- Own state within a feature; private implementation is not a cross-feature API. Shared pure Rust rules may be compiled for native and WASM targets.
- Prefer build-time discovery and typed contracts; no manually maintained game registry. Introduce abstractions only when real consumers need them.
- No legacy paths, compatibility shims, backfills, obsolete scaffold demo implementations, narrative comments, dead code, fake integrations or unnecessary project-specific dependencies. Keep framework-provided skills and tools synchronized with upstream. Retain framework-native configuration, supported deployment capabilities, and extension points aligned with the roadmap even before their first consumer. A removal requires evidence of obsolescence, duplication, incompatibility, or a deliberate architectural decision; lack of current usage alone is insufficient. Do not confuse supported framework capabilities with legacy code. Greenfield schema changes belong in canonical migrations.
- Support direct browser play without registration. Private multiplayer only; no stranger lobbies, open chat, client-authoritative competitive results or child-targeted behavioral ads. Public competitive leaderboards and aggregate first-party analytics are separate shared features governed by [competition and analytics policy](docs/product/competition-and-analytics.md); do not add cartridge tracking or publish child records.
- Separate languages, culture, country, currency and jurisdiction; do not hardcode player-facing copy.
- Verify actual user journeys and record exact revision, checks run, results and blockers. Never claim unrun checks passed. Fix recurring errors at the structural/type/test level before adding prose.
- Use coherent commits and isolated worktrees. GitHub issues and PRs are the task tracker. No architecture-branded directory.

The initial portal uses the existing Inertia shell as a delivery adapter, not a mandatory engine for future games. See [docs/architecture/status.md](docs/architecture/status.md) for implemented safeguards and [docs/HANDOVER.md](docs/HANDOVER.md) for resumption.
<!-- dune-rust:start -->
# Dune Rust

Agent-first Laravel Rust development. Read the dune-development skill and all references. Keep native Laravel routes, handlers, models, config, migrations, queues, events and workflows. One canonical implementation per responsibility. No production Dune dependency, suppressions, compatibility shims or parallel implementations. Run cargo dune doctor, cargo dune check and cargo dune ci. Read installed version-matched Laravel docs and its official skills before framework changes.

Scope: Laravel Rust applications, packages and their Cargo workspaces, never general Rust governance. Run cargo dune diagnose --json for context-aware findings and cargo dune explain <diagnostic-id> for the current finding. Resolve blocked checks first; filters never narrow analysis or acceptance. Preserve the actual Laravel Rust APIs, ownership, authorization and transaction semantics.
<!-- dune-rust:end -->
