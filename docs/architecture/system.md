# System architecture

## Current topology

Laravel Rust 0.3 (edition 2024, Rust >=1.99, exact dependencies in Cargo.lock), PostgreSQL 19, Redis 8, Laravel cache, React/Inertia/TypeScript/Tailwind/Vite Plus existing portal adapter. Device-only games can use TypeScript rules or compile Rust rules to wasm32-unknown-unknown. Device modes alongside party use Rust/WASM. The browser shell lazy-loads game entrypoints. React is not the mandated engine. Rust is the default shared logic and backend, not an artificial prohibition on JS or other tools. Bevy is the first substantial 3D candidate; compare Three.js and others by evidence.

```text
Browser portal / play page / party page
    -> Inertia pages + lazy cartridge
    -> local TypeScript or WASM rules (solo and local)
    -> HTTP room commands and snapshots (party)
    -> Reverb private admission invalidations and one authenticated realtime WebSocket per admission/round (party)
Laravel Rust
    -> routes -> feature-owned operations -> pure state transition
    -> build-generated catalog (read only)
    -> room cache (temporary state, locks, TTL)
    -> native Reverb broadcaster (minimal invalidations after mutations)
    -> PostgreSQL 19 (users/cache/jobs; no durable game results yet)
Independent benchmark crate (Bevy; not server-linked)
```

## Repository navigation and ownership

| Path | Actual responsibility |
|---|---|
| src/app.rs, src/routes | Composition, web/API/health/channel routing |
| src/features/catalog | Embedded typed manifest catalog; shared build/runtime schema and read-only lookup |
| build.rs | Build-time manifest discovery and validation; generates catalog.json in OUT_DIR |
| src/http/handlers/games.rs | Catalog and play-page transport |
| src/features/rooms/{mod.rs,state.rs,http.rs,realtime.rs,actor.rs,storage.rs,ws.rs} | Exclusive room-cache authority, transitions, fenced realtime actor and API adaptation |
| games/fast-tap/{rules.rs,party.rs} | Solo scoring and party-round domain rules |
| games/* | Owned manifest, mode entrypoints, TypeScript or Rust rules, assets and tests |
| resources/js/features/games | Shell, localization, lazy discovery, WASM loader, thumbnails, error boundary |
| resources/js/features/rooms | Client contract, credentials, room transport, invite QR, localized copy |
| resources/js/pages/{Games,Party} | Inertia composition screens |
| database/migrations | Canonical PostgreSQL migrations, UUIDv7 users and matching session user identifiers |
| tools | Cartridge discovery, runtime-specific verification, WASM builds and browser driver |
| tests | Rust feature and rule tests |
| benchmarks/engine-comparison | Standalone Bevy probe and shared movement rules |
| .github/workflows | Main CI and isolated engine probe |

The existing Laravel paths are intentional; do not move them to branded architecture directories or add speculative domain systems. Preserve framework-provided extension points relevant to planned capabilities. For new features create folders only when a real capability needs them. Pure rules may be consumed by native and browser targets. Only composition/transport may bind features; sibling feature internals are private. The party page discovers public party entrypoints and the server generates typed round dispatch from validated manifests; Fast Tap and Brain Battle are real consumers. Browser cartridge ownership checks enforce access to own files and explicit shared contracts, with negative fixtures and a CI source scan. Rust ownership and runtime sandboxing are separate concerns. No game-specific authentication, payment or room lifecycle implementations.

## Target architecture (not implemented)

Separate platform identity/family/catalog/rooms/parties/sessions/achievements/content/billing/safety/admin ownership, game SDK/protocol/input/audio/asset/localization/physics/testkit shared only when required, interchangeable render adapters and isolated cartridges. Native Reverb for authorized lifecycle invalidations and the accepted A-015 authenticated WebSocket transport for realtime rounds, backed by a fenced in-memory tick actor and Redis Pub/Sub. No SSE or realtime HTTP fallback; qualify more demanding simulation before extending the shared transport. Keep rendering local; only validated actions cross network. Durable game/session/result and entitlement mutations have one state owner, transactions, constraints and idempotency. Public leaderboard projection consumes authorized authoritative results; first-party analytics owns separate bounded aggregate dimensions, never identity or leaderboard records. See [competition and analytics policy](../product/competition-and-analytics.md) for staged implementation and activation gates. No per-frame PostgreSQL writes.

Persistent PostgreSQL 19 only, UUIDv7 model identifiers (framework-generated), matching UUID foreign keys, UTC timestamp storage via Laravel Rust's Timestamp API, JSONB for genuinely flexible data, normalized relational references and purposeful indexes. Valkey/Redis for transient room snapshots with exact-value atomic compare-and-commit and absolute TTL; no expiring write lease. Prove cross-process failure semantics before scale. The generic framework cache remains available independently. Asset hashes/CDN, lazy runtime and content chunks, no global 3D dependency. Multiple locales/regions can coexist in one room.

Proposed future tables only when implementing their feature: families, family_members, games/game_versions if durable catalog publication becomes necessary, game_sessions, game_results, parties/party_rounds, achievements/player_achievements, characters/cosmetics, content_packs, entitlements/orders, consent records. Do not create speculative schema or duplicate manifest authority. No legacy, compatibility shims, dead code, unnecessary backfills. In greenfield fold changes into canonical migrations; once real data exists, do not rewrite history destructively without reviewed safe plan.

## Architecture invariants and enforcement

Use shortest conventional path; forbid illegal dependencies mechanically; one writer per durable value; isolate files for concurrent agents; exceptions narrowly reviewed with owner/reason/expiry. Typed validation at boundaries, explicit contracts, bounded concurrency, no client authority over scores, no private server information in WASM. Compiler, negative architecture fixtures, typed inputs, behavior tests, browser evidence and independent review precede prose. Some architectural constraints are currently guidelines, not yet automated: see roadmap EN-01. Do not claim enforcement exists until a check rejects a real violation.
