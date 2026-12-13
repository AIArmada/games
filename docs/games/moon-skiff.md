# Moon Skiff

Families and first-time puzzle players steer a little shuttle through five star fields in roughly 2–5 minutes. Launch with an arrow or direction pad. Glide to the rim or a rock, collecting every star crossed. Plan where to stop. A blocked direction costs nothing. Stranded pilots can undo or restart without penalty. Clear all five boards, then replay to match each shortest route.

## Capability selection

Use Number Trail’s public GameProps and loadWasm contract and Lantern Logic’s turn-based solo manifest. One player, personal display, local practice only. Deterministic Rust owns movement, progress and undo. DOM buttons, inline SVG and CSS suit 25 cells without a frame loop or 3D engine. Aim below 50 KiB incremental gzip within 5 MiB. Original navy sky, gold stars, cratered rocks and a mint spacecraft. Shape, text status, visible focus, reduced motion and English/Malay labels support silent keyboard, pointer and touch play.

No clock or held controls. Players can pause by taking their time. Short individual puzzles need no gamepad, shared screen, teams, room transport, persistence, identity, tracking or results service. The shared offline library and standalone trial both package the same game. No new platform capability required. Verify shortest routes, blocked moves, undo, finish and replay in native/WASM tests and actual browser play, including mobile Malay layout.

## Verification

Cartridge code at ed41f2fe7566ecdcef31a722a51d9349b352b087 on base 0cc391531eeac9c39dba63852773cec7a6b9c114. Consulted Laravel Rust overview, installation and development guides and installed laravel-rust 0.3.0 development docs. No framework API changes. See the cartridge’s ASSETS.md for original SVG and CSS provenance.

- `npm run games:verify -- moon-skiff` passed two native tests, shipped WASM, served release preflight and Chromium 159.0.8154.6. Breadth-first search confirms minimum moves of 3, 5, 7, 9 and 11. The browser played all five routes, undid a move, checked blocked input and replayed. Malay touch emulation at 390 × 844 covered movement, restart and horizontal fit. No canvas or continuous game loop.
- `npm run build`, `npm run games:budget`, `npm run games:boundaries`, `node tools/verify-party-assets.mjs`, `npm run types:check`, `npm run check`, Rust formatting and locked all-target Clippy with denied warnings passed. Incremental transfer was 11,274 gzip bytes across four files.
- `npm run games:trial -- moon-skiff` produced 490,316 bytes. `node tools/trial-smoke.mjs moon-skiff` completed all courses with notices and no external requests. `node tools/offline-smoke.mjs moon-skiff` passed after cold reload with networking disabled.
- Human difficulty, Malay language review, assistive technology, real-device performance and production qualification remain open. No startup or frame benchmarks claimed.
- Dune check and CI passed with 126 tests across eight batches using isolated PostgreSQL 19 and Redis 8. The 15 unknown findings in account, user and room code have identical IDs to the pre-change inventory. Zero violations.
