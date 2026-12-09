# Platform rules

Features own their private code and durable data. Entrypoints translate transport input into typed operations; extensions are discovered via validated manifests; boundaries isolate browser, persistence and external services. Applications compose features, never the reverse. Use explicit APIs across feature ownership. Do not import server secrets or authoritative-only rules into browser bundles.

Use Laravel Rust and PostgreSQL 19 exclusively for durable storage; Redis 8 is the qualified transient room/cache service. Read the [game platform capability map](../../docs/games/platform-capabilities.md) before selecting game modes or requesting a shared feature. JSON documents use JSONB, durable timestamps UTC, UUIDv7 where supported. Do not write database records on every input/frame. Live multiplayer state needs one authority and bounded resources. Host and player credentials are distinct; room codes are locators, not authorization. Authorize every subscription and action, throttle joins and reject stale/replayed commands. Preserve privacy, minimize retention and keep local solo records untrusted.

Use the smallest suitable runtime for each game/device. Compare startup, bundle size, rendering, memory, compatibility and maintenance before adopting dependencies. Shared Rust and WASM are preferred for reusable rules; JS/TS and established renderers are permitted. Isolate unavoidable FFI. Keep dependency locks committed.

The owner requires no backward compatibility, no legacy, no leftovers and no backfill throughout development until explicitly revoked. Replace contracts atomically across all affected consumers. Reject obsolete stored formats, consolidate greenfield schema changes into their owning creation migrations, and remove superseded implementation, tests and documentation. Do not introduce parallel readers, writers, aliases or migration paths. A safe failure, current platform support or a negative rejection test is not legacy. Never reset shared or live data without explicit authorization.

Use conventional directory names. No speculative frameworks, duplicate paths or compatibility shims. When a recurring defect is found, strengthen architecture first, types and lints second, behavior tests third, prose last. Add a failing regression and demonstrate a valid path.

Internationalization: locale is independent of country and content. Use BCP 47 tags, Unicode, pluralization and RTL-capable layouts. Start with English and Malay, extend without architectural changes. Cultural assets and translations require review. Record actual supported locales, not aspirational ones.

Verify changed behavior through real tests. Independent review and real-device/human playtesting are release gates, not substitutes for compilation. No fabricated evidence. Avoid unnecessary CI runs by computing affected dependents when the repository grows.

Product connectivity: internet-first hosted portal. Device-local rules may run without server authority; installed public assets may support offline single-device play. Every separate-device player or display uses the same hosted room, whether on the same Wi-Fi or remote. Do not implement or require a separate consumer LAN server, database, discovery, TLS provisioning or host package. Developer/CI infrastructure is not a gameplay feature.
