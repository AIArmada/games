# Laravel Rust framework references

Official sources reviewed:
- [Laravel Rust overview](https://laravel.com/rust): framework capabilities and design.
- [Installation](https://laravel.com/rust/docs/installation): prerequisites, CLI, PostgreSQL, development, production, health checks and Cloud.
- [Development](https://laravel.com/rust/docs/development): coding-agent workflow, bundled guides, verification and Cargo caches.

## Authoritative implementation workflow

The framework is pre-1.0; changes can break APIs. The online documentation is useful for discovering capabilities, not proof that a particular API exists in the locked release. The current application resolves laravel-rust 0.2.0 in Cargo.lock; recheck the lockfile on every framework task. Read AGENTS.md and applicable framework skills, locate the crate's version-matched Markdown, consult documentation.md and the relevant guide, then check exact crate source if unclear. Do not substitute PHP examples or blindly adopt commands from a newer scaffold.

From repository root, using the existing helper in this checkout:

```sh
cargo fetch --locked
docs_dir="$(node .agents/skills/writing-laravel-rust-apps/scripts/docs-path.mjs)"
printf '%s\n' "$docs_dir"
cat "$docs_dir/documentation.md"
```

The repository uses the [official upstream Node helper](https://github.com/laravel/rust/blob/0.x/.agents/skills/writing-laravel-rust-apps/scripts/docs-path.mjs), imported byte-for-byte from upstream blob 60fb0c04ccbc85ef74f22c8c03919b3eb193d3c1. Node is already required by the project; the helper avoids separate shell, awk and Python dependencies and uses Cargo metadata to locate the selected framework package. All eight framework skills use the same helper. CI checks that the resolved documentation actually contains documentation.md and that lookup does not change Cargo.lock. During framework upgrades compare with the upstream skeleton, keeping a single canonical helper. The v0.2.0 framework manifest explicitly retains docs/ in the published crate; older releases had a packaging issue ([upstream issue #94](https://github.com/laravel/rust/issues/94)). If the installed documentation is missing, report the failure and inspect the exact framework release tag or crate source, never a different release's APIs. If a connector-only environment cannot inspect the installed crate, obtain the exact release's documentation/source from an accessible environment or delegate that verification. Record missing evidence explicitly; do not invent signatures. When changing a framework API, record locked version, guides consulted, relevant source if needed, and actual check results in the PR or handover. Reuse existing framework capabilities before adding custom dependencies; verify with compiler, Clippy, native/HTTP tests and real browser journeys.

All eight framework-supplied skills are retained:

| Skill | Load when changing |
|---|---|
| writing-laravel-rust-apps | Framework structure, requests, handlers and idioms |
| database-and-models | Schema, typed queries, relations, factories |
| validation-and-input | Request/query types and input authorization |
| auth-and-authorization | Identity, sessions and policies |
| queues-and-workflows | Events, tasks, durable jobs and scheduling |
| testing-laravel-rust-apps | HTTP, database and subsystem tests |
| inertia-frontend | Page props, frontend integration and forms |
| upgrading-laravel-rust | Framework dependency upgrades and release migration guide |

The project additionally owns create-game and resume-project skills. Load applicable skills, not irrelevant ones merely to satisfy a checklist.

## Applying framework capabilities

Prefer async handlers, typed validation and compile-time-checked model queries. Keep state transitions inside owning features, rendering adapters independent and authoritative scores server-side. Inertia serves portal and administration; optional lazy/deferred/live props need evidence of benefit. For M-01 and M-02, inspect bundled request/response, cookie/session, CSRF, cache, rate-limiting, broadcasting and WebSocket guides. Evaluate framework Reverb for authorized lobby/round notifications; choose a measured dedicated transport if high-frequency game inputs need it. Current room APIs are HTTP; neither Reverb nor live props are implemented here. Never send child data or private room snapshots on public channels.

Use background queues or durable workflows for appropriate slow or persistent operations, not rendering frames. Preserve PostgreSQL-only policy even though the framework supports other databases. Keep the existing React/Inertia shell unless measured requirements justify change. Do not infer game throughput from Laravel's published web benchmark; measure our actual workload.

## Developer and deployment implications

Use Rust 1.99+ and Node matching package.json; the current CI uses Node 24. Install the official Laravel CLI using the installation guide, check laravel --version and which -a laravel on macOS/Linux (Get-Command laravel -All in PowerShell) if Herd or Composer is also installed. Use the existing checkout instead of scaffolding a replacement application. laravel dev is the framework's normal local entrypoint; npm run dev and individual dev scripts are available in this repository. The Cargo command alternative works without the CLI. Keep the shared Laravel Cargo build directory, reduced third-party debug symbols and locked dependencies. Preview cleanup with cargo clean --dry-run; prefer cargo clean --workspace for project-local cleanup. Do not clear the shared cache or remove other projects' toolchains without authorization.

Laravel officially advertises Cloud support for Rust, managed PostgreSQL/Valkey, queues, WebSocket servers and preview deployments. It is a candidate, not a configured deployment or approved hosting purchase. Verify project-specific asset serving, TLS, WebSocket routing, worker behavior, migrations, resource limits, pricing and security before launch. Production must disable debugging and use /up health checks; the installation guide documents release builds and optional Inertia SSR. See [operations](operations.md) and [verification](verification.md) for repository-specific procedures.

## Greenfield baseline audit

Upstream skeleton comparison: all eight framework skills and the documentation helper are synchronized, including corrected required fields in the database/model examples and authenticated ownership in create-handler examples. Keep game-specific catalog discovery, PostgreSQL and Redis support, existing QR dependency, browser tests, original assets and UI; do not reintroduce welcome terrain/WGPU, external demo fonts or example middleware. Removed unused example event/listener, sample Sentry service, default test-user seeder and empty channel registration. Add real features when required, not placeholders. Users now use the framework's UUIDv7 model key and sessions.user_id is native UUID in the original migration, following v0.2.0 [models](https://github.com/laravel/rust-framework/blob/v0.2.0/docs/models.md), [schema](https://github.com/laravel/rust-framework/blob/v0.2.0/docs/schema.md), and [session](https://github.com/laravel/rust-framework/blob/v0.2.0/docs/session.md). No migration to convert existing integer keys, no backfill. Existing development databases are not upgraded automatically: use a newly provisioned development/test database when testing this greenfield baseline; never reset a database with data without explicit authorization. Framework timestamp columns retain the framework's UTC storage and type mapping; do not assume every schema helper creates TIMESTAMPTZ. CI enforces locked Cargo resolution. Full CI, including UUIDv7 test and framework locator, must pass before merge.

Further baseline audit: corrected the UUID regression to use the documented create!(User { ... }) syntax after macro validation failed. Disabled permissive scaffold CORS because every current consumer is same-origin; the v0.2.0 CORS middleware explicitly skips unmatched paths, including an empty path list. Added negative HTTP regression for arbitrary external Origin. CORS is not authentication or CSRF protection. Removed unused SQS feature and corresponding AWS/SQS, Reverb, SMS/Slack and external-mail placeholder settings; database/Redis remain supported. The lockfile was pruned from the exact previous resolution using the v0.2.0 facade, queue and notification Cargo feature edges; no unrelated versions intentionally changed. CI --locked must validate Cargo's actual resolution before accepting the candidate. Cloud managed queues require the sqs feature; add it only with a deliberate deployment requirement. Private response cache headers and distributed-store integration remain M-01 work. Sources: [routing](https://github.com/laravel/rust-framework/blob/v0.2.0/docs/routing.md), [CORS middleware](https://github.com/laravel/rust-framework/blob/v0.2.0/crates/http/src/http/middleware/cors.rs), [framework features](https://github.com/laravel/rust-framework/blob/v0.2.0/Cargo.toml), [queue features](https://github.com/laravel/rust-framework/blob/v0.2.0/crates/queue/Cargo.toml), [notification features](https://github.com/laravel/rust-framework/blob/v0.2.0/crates/notifications/Cargo.toml).
