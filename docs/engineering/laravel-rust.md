# Laravel Rust framework references

Official sources reviewed:
- [Laravel Rust overview](https://laravel.com/rust): framework capabilities and design.
- [Installation](https://laravel.com/rust/docs/installation): prerequisites, CLI, PostgreSQL, development, production, health checks and Cloud.
- [Development](https://laravel.com/rust/docs/development): coding-agent workflow, bundled guides, verification and Cargo caches.

## Authoritative implementation workflow

The framework is pre-1.0; changes can break APIs. The online documentation is useful for discovering capabilities, not proof that a particular API exists in the locked release. The current application resolves laravel-rust 0.3.0 in Cargo.lock; recheck the lockfile on every framework task. Read AGENTS.md and applicable framework skills, locate the crate's version-matched Markdown, consult documentation.md and the relevant guide, then check exact crate source if unclear. Do not substitute PHP examples or blindly adopt commands from a newer scaffold.

From repository root, using the existing helper in this checkout:

```sh
cargo fetch --locked
docs_dir="$(node .agents/skills/writing-laravel-rust-apps/scripts/docs-path.mjs)"
printf '%s\n' "$docs_dir"
cat "$docs_dir/documentation.md"
```

The repository uses the [official upstream Node helper](https://github.com/laravel/rust/blob/0.x/.agents/skills/writing-laravel-rust-apps/scripts/docs-path.mjs), imported byte-for-byte from upstream blob 60fb0c04ccbc85ef74f22c8c03919b3eb193d3c1. Node is already required by the project; the helper avoids separate shell, awk and Python dependencies and uses Cargo metadata to locate the selected framework package. All eight framework skills use the same helper. CI checks that the resolved documentation actually contains documentation.md and that lookup does not change Cargo.lock. During framework upgrades compare with the upstream skeleton, keeping a single canonical helper. The framework manifest retains docs/ in the published crate. If the installed documentation is missing, report the failure and inspect the exact framework release tag or crate source, never a different release's APIs. If a connector-only environment cannot inspect the installed crate, obtain the exact release's documentation/source from an accessible environment or delegate that verification. Record missing evidence explicitly; do not invent signatures. When changing a framework API, record locked version, guides consulted, relevant source if needed, and actual check results in the PR or handover. Reuse existing framework capabilities before adding custom dependencies; verify with compiler, Clippy, native/HTTP tests and real browser journeys.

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

Prefer async handlers, typed validation and compile-time-checked model queries. Keep state transitions inside owning features, rendering adapters independent and authoritative scores server-side. Inertia serves portal and administration; optional lazy/deferred/live props need evidence of benefit. For M-01 and M-02, inspect bundled request/response, cookie/session, CSRF, cache, rate-limiting, broadcasting and WebSocket guides. Use framework-native Reverb for authorized lobby/round invalidations (PR #6), with HTTP commands and coalesced snapshot reads; choose a measured dedicated transport if high-frequency game inputs need it. Inertia live props remain available for future account/admin updates. Never send child data or private room snapshots on public channels.

Use background queues or durable workflows for appropriate slow or persistent operations, not rendering frames. Preserve PostgreSQL 19-only policy even though the framework supports other databases. CI checks the actual server major and the native driver test verifies the configured connection. Keep the existing React/Inertia shell unless measured requirements justify change. Do not infer game throughput from Laravel's published web benchmark; measure our actual workload.

## Developer and deployment implications

Use Rust 1.99+ and Node matching package.json; the current CI uses Node 24. Install the official Laravel CLI using the installation guide, check laravel --version and which -a laravel on macOS/Linux (Get-Command laravel -All in PowerShell) if Herd or Composer is also installed. Use the existing checkout instead of scaffolding a replacement application. laravel dev is the framework's normal local entrypoint; npm run dev and individual dev scripts are available in this repository. The Cargo command alternative works without the CLI. Keep the shared Laravel Cargo build directory, reduced third-party debug symbols and locked dependencies. Preview cleanup with cargo clean --dry-run; prefer cargo clean --workspace for project-local cleanup. Do not clear the shared cache or remove other projects' toolchains without authorization.

Laravel officially advertises Cloud support for Rust, managed PostgreSQL/Valkey, queues, WebSocket servers and preview deployments. It is a candidate, not a configured deployment or approved hosting purchase. Verify project-specific asset serving, TLS, WebSocket routing, worker behavior, migrations, resource limits, pricing and security before launch. Production must disable debugging and use /up health checks; the installation guide documents release builds and optional Inertia SSR. See [operations](operations.md) and [verification](verification.md) for repository-specific procedures.

## Greenfield baseline audit

Upstream skeleton comparison: the eight framework skills and documentation helper follow the upstream skeleton, with the database skill aligned to the installed v0.3.0 transaction API and the project's greenfield migration policy. Keep game-specific catalog discovery, PostgreSQL and Redis support, existing QR dependency, browser tests, original assets and UI; do not reintroduce welcome terrain/WGPU, external demo fonts or example middleware. Removed the runnable example event/listener and default test-user seeder. Retain the upstream Sentry configuration section and broadcasting channel registration as supported framework extension points for planned operations and realtime features. Add real domain features when required. Users now use the framework's UUIDv7 model key and sessions.user_id is native UUID in the original migration, following v0.3.0 [models](https://github.com/laravel/rust-framework/blob/v0.3.0/docs/models.md), [schema](https://github.com/laravel/rust-framework/blob/v0.3.0/docs/schema.md), and [session](https://github.com/laravel/rust-framework/blob/v0.3.0/docs/session.md). No migration to convert existing integer keys, no backfill. Existing development databases are not upgraded automatically: use a newly provisioned development/test database when testing this greenfield baseline; never reset a database with data without explicit authorization. Framework timestamp columns retain the framework's UTC storage and type mapping; do not assume every schema helper creates TIMESTAMPTZ. CI enforces locked Cargo resolution. Full CI, including UUIDv7 test and framework locator, must pass before merge.

## Preserve the framework baseline

The official scaffold's CORS configuration is retained unchanged. It enables cross-origin requests to api/* with wildcard origins, methods and headers, and credentials disabled. CORS is a browser policy, not authentication, CSRF protection, or a substitute for per-room authorization. Configure explicit production origins when the actual web/mobile deployment and credential contract require it; do not disable framework CORS simply because the first UI is same-origin. See the [official scaffold](https://github.com/laravel/rust/blob/0.x/src/config/cors.rs) and [version-matched routing guide](https://github.com/laravel/rust-framework/blob/v0.3.0/docs/routing.md).

Preserve SQS and Laravel Cloud managed-queue support in the original Cargo feature baseline, and retain the upstream environment template (including Reverb, mail, SMS, storage, telemetry and queue settings). These are supported configuration capabilities, not legacy application code. Reverb's native feature and Echo/Pusher dependencies use actual Cargo/npm-generated lockfiles, not manually pruned resolution. Preserve SQS and all other existing supported capabilities. PostgreSQL 19-only policy is canonical.

Remove obsolete demos, duplicate implementations, abandoned compatibility paths and genuinely unjustified project-specific dependencies. Preserve upstream defaults and roadmap-relevant extension points unless a concrete architectural, security, or measured operational requirement justifies a deviation. Do not optimize by package count alone. Before removing a framework capability, review its official purpose and the product roadmap, and record the rationale. The UUID regression uses the documented create!(User { ... }) syntax. Full CI and locked-build verification remain mandatory.

M-01 browser boundary uses the v0.3.0 [middleware](https://github.com/laravel/rust-framework/blob/v0.3.0/docs/middleware.md), [requests](https://github.com/laravel/rust-framework/blob/v0.3.0/docs/requests.md), [configuration](https://github.com/laravel/rust-framework/blob/v0.3.0/docs/configuration.md), [testing](https://github.com/laravel/rust-framework/blob/v0.3.0/docs/testing.md) guides and tagged request, trusted-proxy, body-limit and App config source. Retain native CORS, security middleware and global defaults; apply stricter origin and payload policy specifically to private room endpoints. CSP is web-only, with explicit Vite hot exception for local development and a restricted public Reverb origin. Verify the boundary with current full CI.

M-01 actor/room limits use v0.3.0 [rate limiting](https://github.com/laravel/rust-framework/blob/v0.3.0/docs/rate-limiting.md), [native token-bucket implementation](https://github.com/laravel/rust-framework/blob/v0.3.0/crates/cache/src/rate_limit.rs), [throttle middleware](https://github.com/laravel/rust-framework/blob/v0.3.0/crates/http/src/http/middleware/throttle.rs) and [channel authorization](https://github.com/laravel/rust-framework/blob/v0.3.0/crates/http/src/broadcast/channels.rs). Framework CAS backs the limiter; Repository::compare_and_swap is crate-private, so application room-state fencing cannot use it directly without an alternative documented design. Do not copy private framework internals or introduce a compatibility shim.

M-01 admission cookies consult v0.3.0 [cookies](https://github.com/laravel/rust-framework/blob/v0.3.0/docs/cookies.md), [CSRF](https://github.com/laravel/rust-framework/blob/v0.3.0/docs/csrf.md), [requests](https://github.com/laravel/rust-framework/blob/v0.3.0/docs/requests.md), [testing](https://github.com/laravel/rust-framework/blob/v0.3.0/docs/testing.md) and exact Cookie builder/default and test request/response source. API cookies are opaque random secrets, not serialized user data; server stores digests only. Native cookie defaults inherit SESSION_DOMAIN; require host-only configuration for private rooms rather than alter other framework cookie/session behavior. Browser source and tests must not use bearer secrets. No extra application dependency.

M-01 distributed room fencing uses v0.3.0 [Redis guide](https://github.com/laravel/rust-framework/blob/v0.3.0/docs/redis.md), tagged Connection::eval/PendingScript and config/str/test macro source. Native Cache Repository compare_and_swap is not public; use the documented native Redis single-key Lua API for the owning live-room store, no duplicate driver or private framework API. SET NX PX and atomic exact-value CAS with XX KEEPTTL/DEL replace generic cache locks. Test against real Redis, keep native cache configuration and distributed rate limiter intact. No new dependency.

M-02 uses the tagged v0.3.0 [cache configuration source](https://github.com/laravel/rust-framework/blob/v0.3.0/crates/core/src/config/cache.rs) and native [rate limiter](https://github.com/laravel/rust-framework/blob/v0.3.0/docs/rate-limiting.md). The application template selects Redis and private room middleware checks the actual StoreConfig::Redis variant outside testing; do not run live rooms with process-local or database rate-limit counters. Retain all framework cache drivers and database cache configuration for other features; no global capability removal.

M-01 cookie hygiene uses the exact v0.3.0 [cookies](https://github.com/laravel/rust-framework/blob/v0.3.0/docs/cookies.md), [requests](https://github.com/laravel/rust-framework/blob/v0.3.0/docs/requests.md), [responses](https://github.com/laravel/rust-framework/blob/v0.3.0/docs/responses.md) and [testing](https://github.com/laravel/rust-framework/blob/v0.3.0/docs/testing.md) guides. Use native request.cookie and response.without_cookie for actual credential parsing/deletion; bounded raw cookie-name enumeration is only for the application-specific admission budget. No new dependency.

Global admission budgets use the exact v0.3.0 [rate-limiting](https://github.com/laravel/rust-framework/blob/v0.3.0/docs/rate-limiting.md) and [configuration](https://github.com/laravel/rust-framework/blob/v0.3.0/docs/configuration.md) docs and `crates/cache/src/rate_limit.rs` (`Limit::per_minute(u32)`, `attempt` nested result). Namespace-scoped native shared-cache buckets run before expensive room/cookie work; no replacement limiter or dependencies.

Host playlist preferences reuse exact v0.3.0 [routing](https://github.com/laravel/rust-framework/blob/v0.3.0/docs/routing.md), [handlers](https://github.com/laravel/rust-framework/blob/v0.3.0/docs/handlers.md) and [testing](https://github.com/laravel/rust-framework/blob/v0.3.0/docs/testing.md): typed tuple Params, existing four-segment pattern, host authorization and native HTTP assertions. No framework replacement.

Active-room capacity uses locked v0.3.0 [Redis](https://github.com/laravel/rust-framework/blob/v0.3.0/docs/redis.md) native eval with multiple keys and typed result, [configuration](https://github.com/laravel/rust-framework/blob/v0.3.0/docs/configuration.md) Section env fields, and [testing](https://github.com/laravel/rust-framework/blob/v0.3.0/docs/testing.md) per-app environment overrides. Existing exact Redis CAS remains authoritative, no additional Redis client/dependency.

## Current framework cutover

The installed framework uses its unified native database API. Use `laravel::db::Transaction` for transactional base migrations, `Connection` for explicitly nontransactional work, and the concrete native query and row types. PostgreSQL uses the framework's native driver and type-aware prepared statement cache. URL-based database configuration remains canonical. Raw SQL parameters without inferred type context require explicit casts; no application raw database queries require conversion in this baseline. Framework-managed cache and job tables remain native macros. Keep PostgreSQL and the existing Redis, SQS and Reverb features.

The native CSRF failure is HTTP 403 with `TokenMismatch` and `X-CSRF-Error: token-mismatch`; do not identify it by generic authorization status. No application handler intercepts CSRF failures. Native API routing returns JSON for unknown routes and wrong methods; retain the web GET/HEAD fallback and remove redundant API fallback and web middleware exclusions. Unknown web mutations return 404. The native server closes idle connections after 75 seconds without affecting active requests, event streams or WebSockets. Set any deployment override according to the actual reverse proxy's upstream idle timeout. See the exact [upgrade guide](https://github.com/laravel/rust-framework/blob/v0.3.0/docs/upgrade.md), [migration guide](https://github.com/laravel/rust-framework/blob/v0.3.0/docs/migrations.md), [routing](https://github.com/laravel/rust-framework/blob/v0.3.0/docs/routing.md), [CSRF](https://github.com/laravel/rust-framework/blob/v0.3.0/docs/csrf.md) and [deployment](https://github.com/laravel/rust-framework/blob/v0.3.0/docs/deployment.md) guides. No old API aliases, compatibility branches, alteration migrations or data backfills.

### v0.3.0 upgrade skill audit

The [upgrading-laravel-rust skill](../../.agents/skills/upgrading-laravel-rust/SKILL.md) applies to this cutover. The previous registry-resolved version was 0.2.0; the target is 0.3.0. Cargo.toml changes only the framework version requirement and preserves all four features. The resolved lock contains 23 laravel-rust family crates at 0.3.0, native tokio-postgres 0.7.19 and no SQLx packages. The tracked Cargo config has only an optional local include and a shared build directory; the committed lock is registry-backed, not path-patched. Local untracked overrides and actual production configuration are outside repository evidence.

The complete exact-tag [upgrade guide](https://github.com/laravel/rust-framework/blob/v0.3.0/docs/upgrade.md) was read, including its older release section; only v0.3.0 applies to this jump. The exact tag's upgrade.md Git blob is `c6adf879ea442b8c979e9e043a6cd0527da43dde`. The CI documentation locator now prints the resolved package ID and installed upgrade guide blob, allowing direct comparison to the audited source, and runs the native route-list command. Do not claim installed-guide equivalence or final acceptance until the actual logs confirm it.

| v0.3.0 guide item | Application disposition |
|---|---|
| CSRF mismatch becomes 403 with TokenMismatch and X-CSRF-Error | No custom expired-form handler or frontend 419 status check in the application; retain native middleware. Current web routes are GET-only; no application form mutation needs a custom renderer. |
| Unified database API | Original users/sessions migration and database skill use concrete Transaction; native cache/queue migration macros unchanged. No old connection/row/query types, SQLx dependency, direct SQLx errors or programmatic SQLx options remain in runtime/test source. |
| PostgreSQL plan/type behavior | URL-backed configuration remains valid; no application raw database queries with untyped placeholders or custom enum casts. Retain default auto planning and native prepared statements. If using a transaction-mode pooler, explicitly qualify statement_cache_capacity=0; do not change deployment defaults speculatively. |
| Fallback GET/HEAD only | Retain web fallback; unknown web POST returns 404 (native regression). |
| Automatic API JSON 404 | Remove custom API fallback; regression for unknown GET and POST verifies JSON message. |
| 75-second server idle timeout | Keep default; verify reverse proxy upstream idle timeout before deployment. Active requests, SSE and WebSockets are unaffected by the framework idle timeout. |
| Automatic API JSON 405 | Wrong-method catalog API regression verifies JSON message. |
| Remove fallback workarounds | Remove the redundant web CSRF middleware exclusion and API fallback. No compatibility layer. |

Reviewed all tracked Rust application modules, the three base migrations, integration tests, shared frontend source and all 18 agent skills for guide-specific obsolete API/status patterns. The upgrade skill itself remains upstream-authored; do not edit its instructions to bypass verification. No migration alterations, local data resets, compatibility readers, or additional dependencies. Final CI must verify formatting, denied-warning Clippy, locked tests, version-matched documentation, route listing, native HTTP/browser journeys and release packaging. The connector environment has no Cargo, so actual installed-crate and CLI verification are delegated to CI rather than simulated.
