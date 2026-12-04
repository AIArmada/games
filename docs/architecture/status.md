# Implementation status

## First vertical slice

- Laravel Rust starter, PostgreSQL, Inertia delivery shell.
- Catalog discovery at Cargo build time from games/*/game.json; lazy browser cartridge discovery via Vite glob.
- Fast Tap solo game, Rust rules compiled to WASM, local-only personal record and English/Malay UI.
- Memory Match second solo cartridge, independent Rust/WASM rules and bilingual UI.
- Brain Battle solo trivia cartridge: ten randomized questions from a bilingual global/Malaysia question bank, Rust/WASM scoring and replay. Content and browser checks are added; verification pending.
- Native Rust rule tests, HTTP route tests and cartridge-owned Node WASM contract tests wired into CI. Build/test/list commands accept a game ID for targeted agent work.
- Chromium browser smoke journeys for both games, screenshots, language switching and mobile-width layout wired into CI; certification depends on successful execution.
- Private room lobby: four-letter locator, high-entropy bearer credentials with SHA-256 digests, host-approved pairing, bounded membership, locking, removal, closure, expiry and per-route throttles. State uses Laravel cache atomic add and locks. Production must use a shared store (Redis recommended); memory is only for local development and tests.
- Browser host/player lobby, invitation link and locally generated QR code, tab-scoped reconnect credentials and two-second lobby polling. This is a low-frequency lobby transport, not gameplay synchronization.
- Fast Tap party round: host starts a three-second countdown and ten-second challenge; server computes scores from validated receipt times and per-player sequences using the same Rust rules as solo play. Phones send individual input commands, never scores. Room snapshots include a server clock and sorted scores.
- Native room state tests, HTTP lifecycle and authorization tests, and cross-browser-context approval/authorization/closure journeys wired into CI.
- Existing framework skills retained, platform/game rules and create-game skill added.

- First full CI milestone at 9b3ca2f: backend, WASM, production frontend build and Chromium gameplay passed, including host/phone party journey.
- Independent Bevy 0.20.1 WebGL2 collect-challenge pilot and isolated benchmark workflow added; build, gameplay and performance measurements pending. It is not in the production game catalog.

## Not implemented or certified

- Reverb/private WebSocket authorization, optimized realtime gameplay transport, additional multiplayer games and durable records. The first Fast Tap controller uses bounded single-flight HTTP inputs; latency fairness and load capacity are not certified. Lobby polling is not a high-frequency game transport. Tab-scoped bearer credentials are not HttpOnly cookies; review the threat model and deploy with HTTPS, restrictive CSP and no third-party scripts.
- Further games, game SDK stabilization, adaptive graphics, family records, regional content, billing and safety controls for online play.
- Physical device benchmarks, independent review, human playtest and comprehensive enforcement/negative fixtures.
- Full Rust UI benchmarking. The existing React shell is an adapter; no framework is mandated for cartridges.
- Startup budget and device compatibility are not certified by a build or a WASM byte-size gate.

Main CI at c314c79 passed; the separate Bevy build was still running when trivia work began. Next: verify trivia and the engine probe, then implement WebSocket transport and further game cartridges. QR rendering is implemented; scanning on physical devices is not yet verified.
