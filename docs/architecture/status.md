# Implementation status

## First vertical slice

- Laravel Rust starter, PostgreSQL, Inertia delivery shell.
- Catalog discovery at Cargo build time from games/*/game.json; lazy browser cartridge discovery via Vite glob.
- Fast Tap solo game, Rust rules compiled to WASM, local-only personal record and English/Malay UI.
- Memory Match second solo cartridge, independent Rust/WASM rules and bilingual UI.
- Native Rust rule tests, HTTP route tests and Node WASM contract tests wired into CI.
- Chromium browser smoke journeys for both games, screenshots, language switching and mobile-width layout wired into CI; certification depends on successful execution.
- Existing framework skills retained, platform/game rules and create-game skill added.

## Not implemented or certified

- Private rooms, QR/controller, Reverb authorization, authoritative multiplayer and persistence.
- Further games, game SDK stabilization, adaptive graphics, family records, regional content, billing and safety controls for online play.
- Physical device benchmarks, independent review, human playtest and comprehensive enforcement/negative fixtures.
- Full Rust UI benchmarking. The existing React shell is an adapter; no framework is mandated for cartridges.
- Startup budget and device compatibility are not certified by a build or a WASM byte-size gate.

Next: obtain green CI and real browser journey evidence for both cartridges; then implement secure private room lifecycle and phone controllers.
