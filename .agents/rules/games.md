# Cartridge rules

During development, no backward compatibility, legacy paths, leftovers or backfills are permitted unless the owner explicitly revokes this rule. Update the canonical cartridge and all affected tests/callers directly; reject incompatible local or serialized state rather than migrating it. Remove replaced code and obsolete assets. Preserve supported gameplay, device capabilities and regression tests that enforce rejection.

Read [the platform capability map](../../docs/games/platform-capabilities.md) and record capability selection before designing the game. Reuse the current shared platform rather than duplicating it. Each game owns its manifest, rules, presentation, translations, tests and assets under games/<slug>. Manifest IDs are stable, neutral and equal to their directory. Build-time catalog discovery validates IDs and supported modes. Clients lazy-load only the selected game; no global engine bundle. Add runtime adapters only for actual consumers.

Use pure portable Rust rules when useful, with explicit time/seed/state/action inputs and testable outcomes. Rendering, timing and input acquisition are separate from scoring. Browser solo scores are local/untrusted; never use them as competitive records. Multiplayer validates inputs and scores on its server authority.

Each supported mode declares player counts, inputs, locale coverage and device requirements. Implement keyboard/touch where applicable, loading/error/finish/replay/teardown, accessible controls and clear instructions. No independent authentication, billing, or room system inside games. No third-party network calls from a cartridge without review. Asset licenses and provenance are required.

Test TypeScript rules directly for device-only cartridges that select them. Verify Rust browser rules natively and in the shipped WASM artifact. Test party rules on the server. Play through the actual browser interface for every mode. Test timeout, early/late input, replay and navigation cleanup. Record artifact size and actual device performance; a successful compile alone does not certify gameplay. Never weaken tests for green CI.

Substantial 2D/3D games evaluate Bevy first, but engine choice is empirical and cartridge-specific. Keep engine probes out of the production catalog and server dependency graph. See benchmarks/engine-comparison/README.md for the first comparison contract. Do not use an engine-wide default merely because a prototype compiles.
