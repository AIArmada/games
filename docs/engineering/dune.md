# Dune Rust governance

Dune is the standalone development-only Laravel Rust architecture and verification CLI. The exact upstream revision is recorded in [revision](../../.dune/revision). No runtime provider, Cargo dependency, Dune-owned CI or formatting configuration.

```sh
cargo install --locked --git https://github.com/AIArmada/dune-rust --rev "$(cat .dune/revision)" aiarmada-dune
cargo dune install --dry-run
cargo dune install
cargo dune sync
cargo dune doctor
cargo dune inventory
cargo dune feature:context src/features/rooms
cargo dune diagnose --json
cargo dune check
cargo fmt --check
cargo dune ci
```

Schema 2 declares the native account, catalog and room features. Account creation owns the users table and uses the native PostgreSQL atomic insert and subject lookup; catalog exports its existing root and rooms exports its native HTTP surface. No writer allowlists, dependency classifications, mandatory DTO layers or synthetic framework-owned table feature. Laravel retains ownership of its internal infrastructure. Redis has its existing configurable room namespace, with playroom as the default logical owner. The actual configured connection and namespace are runtime facts: unknown diagnostics require integration evidence, not suppression or static safety claims.

Native CAS, Lua, rate limits, OAuth, SSE, routes, command identities, game discovery, models and migrations remain native. The unmerged schema 1 adaptation is removed, including its proposed Redis namespace change; no data conversion or new namespace cutover is required. No compatibility paths or backfill. CI owns PostgreSQL 19 and Redis 8 services, formatting, strict Dune tests, route and command snapshot comparisons, frontend, browser and release qualification. Review unknown evidence and source comments independently before acceptance.
