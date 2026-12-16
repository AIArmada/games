# Games

Global, family-friendly browser games. Malaysia is the first market, with English and Malay at bootstrap. Rust is the backend and shared game logic backbone; renderers are selected per game.

## Project handbook

Start with [docs/README.md](docs/README.md), [docs/HANDOVER.md](docs/HANDOVER.md) and [docs/ROADMAP.md](docs/ROADMAP.md). The repository contains the full product, architecture, game, multiplayer, safety, verification, operations and agent handover documentation. No prior conversation is required. **Assigned game developers: start with [game developer quick start](docs/games/quick-start.md) and [submission checklist](docs/games/submission.md).**

Official framework references: [Laravel Rust](https://laravel.com/rust), [installation](https://laravel.com/rust/docs/installation), [development](https://laravel.com/rust/docs/development). See [version-matched framework workflow](docs/engineering/laravel-rust.md) for the mandatory agent procedure.

## Development governance

Install the pinned standalone Dune Rust CLI and run its managed-context, architecture and canonical CI gates. See [Dune Rust adoption](docs/engineering/dune.md). Dune is not linked to the production application.

## Local development

Requires Rust 1.99+, Node supported by package.json, PostgreSQL 19, Redis 8 for party and Laravel Rust CLI (or equivalent Cargo commands). Use isolated local services; see operations.

```sh
rustup target add wasm32-unknown-unknown
npm ci
cp .env.example .env
laravel key:generate
laravel migrate
npm run dev
```

Configure DATABASE_URL for your isolated PostgreSQL 19 instance before migrating. Verify the actual server major (not the client binary) using the [operations guide](docs/engineering/operations.md). Read the [game platform capability map](docs/games/platform-capabilities.md) before designing any cartridge. Open the application URL and select any discovered solo game. `npm run games:list` lists the actual catalog. Each is available at /play/<slug>. The public catalog is also available at /api/games. No account is needed. Playroom is a working title, not a finalized brand. Fast Tap's best score is stored locally, not submitted to any server.

## Verification

```sh
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test
npm run games:test
npm run types:check
npm run check
npm run build
```

Read AGENTS.md before making changes. See docs/architecture/status.md for implemented and pending capabilities. No game is production-certified until actual browser and human playtesting is complete.

CI also runs tools/browser-smoke.mjs against the real application and uploads screenshots. For a local run, install Playwright 1.56.1 in a separate tools directory, install Chromium, set PLAYWRIGHT_MODULE to its index.mjs, and run node tools/browser-smoke.mjs while the app is running.

## Private party lobby

Open /party on a host device, create a room and share the four-letter code, invitation link or QR code. Guests request admission; approve only pairing codes shown by known guests. Rooms expire after two hours (absolute lifetime) and have at most eight approved players, plus up to four independently approved read-only display admissions per room. Closing the room immediately revokes access. Lobby state is temporary and held in Redis. The host selects compatible manifest-discovered party games after approving a player, and can switch between games when a round ends. Players submit inputs on their own devices; the server is the authority and calculates shared scores. Lobby, admission, turn-based and timed rounds use authenticated HTTP commands and snapshot reads, with content-free native Reverb/Echo invalidations. Realtime rounds (Fast Tap and Pulse Dash) instead use a dedicated authenticated bidirectional round WebSocket, served by one fenced server actor backed by Redis. There is no SSE or HTTP continuous-input fallback and no recurring polling. See the [multiplayer contract](docs/architecture/multiplayer.md); configure Reverb for party play using [the operations guide](docs/engineering/operations.md). See the handover for verification status; physical-device QR scanning remains pending, and no production certification is claimed. Users on the same Wi-Fi or different networks join the same hosted HTTPS portal using its invite link, code or QR. No local server installation is required. For developer/CI testing only, use a network-accessible HTTPS application URL for actual phones; localhost on a development computer is not reachable from another device.

## Cartridge tooling

```sh
npm run games:list
npm run games:create -- <slug> <complete-source-directory> --dry-run
npm run games:factory:test
npm run games:build -- fast-tap
npm run games:test -- memory-match
npm run games:verify -- fast-tap
npm run games:test
```

The scoped verifier expects a freshly built running server, Playwright and Reverb for party. Game manifests, native rules, WASM contracts and browser journeys are discovered from the owning cartridge directory. The factory generates a manifest and WASM adapter from complete sources without editing a central registry.

The development server automatically rebuilds affected browser WASM cartridges. `npm run games:build -- sudoku` remains the scoped manual command; unchanged verified WASM is reused. See [build and release playbook](docs/engineering/build-release.md) for change-specific commands and deployment artifact boundaries.
