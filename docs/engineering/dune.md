# Dune Rust adoption

Dune Rust is the development-only architecture governance tool for this native Laravel Rust single-crate application. The approved revision is recorded in `.dune/revision`. Keep Dune out of Cargo normal/build dependencies and out of the deployed application.

From the workspace root:

```sh
cargo install --locked --git https://github.com/AIArmada/dune-rust --rev "$(cat .dune/revision)" aiarmada-dune
cargo dune install --dry-run
cargo dune install
cargo dune doctor
cargo dune rules
cargo dune coverage
cargo dune inventory
cargo dune diagnose --json
cargo dune check
cargo dune ci
```

Existing native Laravel and game skills remain in place. Dune owns only its managed block, reserved skill and managed state. Sync on an approved revision change using `cargo dune sync`; do not edit generated resources. The existing custom CI remains authoritative for hosted gameplay, native fixture coverage, browser/offline and packaged release qualification. Dune adds its canonical unfiltered gate on a clean workspace with disposable PostgreSQL 19 and Redis 8. A failed Dune gate blocks adoption; no allowlist, report-only acceptance, or ignored diagnostic.

## Installation versus conversion

The initial Cargo metadata is the exact upstream Games diagnostic-overlay seed, with the application role, existing catalog/rooms features, declared build script/generated Rust output and external dependency classifications. These declarations are a starting inventory, not a proof of resource ownership or whole-program safety. Upstream already reviewed Games at an older revision; see [consumer review](https://github.com/AIArmada/dune-rust/blob/14c2f1fb6a27e6c37a4e2948ed4fb7380634dd6c/docs/consumer-games-review.md). The current live diagnostic is the authoritative remediation inventory. No game behavior, routes, production dependency graph, Cargo.lock, migrations or Redis state has been changed for this install.

Resolve actual findings in a dedicated conversion, preserving native framework contracts: map feature APIs and private implementation modules; establish real account and framework infrastructure ownership for users/sessions/cache/queue tables, exact model table and writer boundaries; retain atomic Redis Lua and per-test namespace isolation while proving bounded namespace ownership, not replacing CAS with unsafe operations; use the existing generated cartridge discovery. Capture native route/command snapshots before runtime refactors and compare afterwards. Review each diagnostic with `cargo dune explain <diagnostic-id>`. Unsupported native patterns require a concrete upstream reproduction and a corrected checker, never a suppression or fictitious owner. Do not claim adoption until doctor, architecture and full CI pass on the same head.

The room feature uses the fixed `playroom:` Redis ownership prefix and a validated environment/test scope underneath it; exact atomic create/replace/delete/reserve writers are declared in its owning persistence module. Native Lua scripts remain unchanged. The production namespace change requires the old deployment's pause/drain before cutover; see [operations](operations.md). The random per-test scopes remain independent.
