# Implementation status

## First vertical slice

- Laravel Rust starter, PostgreSQL, Inertia delivery shell.
- Catalog discovery at Cargo build time from games/*/game.json; lazy browser cartridge discovery via Vite glob.
- Fast Tap solo game, Rust rules compiled to WASM, local-only personal record and English/Malay UI.
- Native Rust rule tests, HTTP route tests and Node WASM contract test wired into CI.
- Existing framework skills retained, platform/game rules and create-game skill added.

## Not implemented or certified

- Private rooms, QR/controller, Reverb authorization, authoritative multiplayer and persistence.
- Additional games, game SDK stabilization, adaptive graphics, family records, regional content, billing and safety controls for online play.
- Browser automation, physical device benchmarks, independent review, human playtest and comprehensive enforcement/negative fixtures.
- Full Rust UI benchmarking. The existing React shell is an adapter; no framework is mandated for cartridges.
- Startup budget and device compatibility are not certified by a build or a WASM byte-size gate.

Next: obtain green CI and run real browser journeys for Fast Tap; then implement secure room lifecycle and a second cartridge before extracting broader SDK abstractions.
