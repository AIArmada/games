# Setup, operations and deployment

## Developer setup

Clone AIArmada/games, checkout the intended branch (see handover), inspect lockfiles and AGENTS.md. Install Rust via rustup (>=1.99; CI stable currently), rustfmt/clippy, wasm32-unknown-unknown, Node version permitted by package.json, PostgreSQL and Redis/Valkey. Follow the [official installation guide](https://laravel.com/rust/docs/installation) and [development guide](https://laravel.com/rust/docs/development). Check laravel --version and PATH if Herd or Composer also provides a laravel executable; use the new Laravel CLI or the Cargo alternative. Exact commands come from the version-matched bundled guides and cargo run -- list; see [framework reference policy](laravel-rust.md). No SQLite support. Use separate local databases per worktree; avoid running migrations against shared/production DB.

```sh
rustup target add wasm32-unknown-unknown
npm ci
cp .env.example .env
# Configure DATABASE_URL to a local PostgreSQL database before migrate.
cargo run -- key:generate
cargo run -- migrate
npm run dev
```

npm run dev runs server, queue and Vite with nodemon. /up health, / catalog, /play/fast-tap, /play/memory-match, /party. Use actual URL printed by server. For phone tests provide reachable HTTPS URL, not localhost on host; do not expose a debug server publicly. Browser WASM built by npm run games:build, dev:vite/prebuild. For changed rules rebuild explicitly; no claim of automatic WASM hot reload. Use production assets via npm run build.

.env.example is template; actual config is authoritative. APP_ENV/DEBUG/KEY/URL; DB_CONNECTION=postgres/DATABASE_URL; CACHE_STORE=redis (application template; native framework stores remain supported), REDIS_URL/REDIS_CACHE_DB; SESSION_DRIVER and queue connection. Live room authority uses the default Redis connection regardless of CACHE_STORE; set ROOM_REDIS_NAMESPACE uniquely per environment (local template playroom-local). Keep Redis default and cache databases separate. Retain the framework's environment template for Reverb, telemetry, mail, SMS, storage, database/Redis/SQS and managed Cloud queues. Optional providers are not configured by default. Reverb and Echo are used by the party feature; the default log broadcaster is sufficient for solo development, not live parties. Configure a real Reverb server and matching browser settings before party tests. Select queue and other drivers deliberately for each deployment. CI uses PostgreSQL, shared Redis cache, memory sessions, sync queue, two application processes and a local Reverb process for the live party browser journey; production distributed room operation requires shared Redis/Valkey. Atomic Lua CAS replaces the old cache lease; no process-memory room authority. Private room runtime requires a Redis-backed default cache for distributed rate limits (CACHE_STORE=redis); no database write on every input or process-local quota fallback. Isolated HTTP tests may use the framework memory cache. ROOM_CREATE_PER_MINUTE=60 and ROOM_JOIN_PER_MINUTE=300 are provisional per-namespace deployment-wide token-bucket budgets; configure the same positive values and cache prefix on every app process, measure before public launch. Zero disables new admissions for that route with 503; existing room operations remain available. Do not use these as a substitute for edge flood protection, Redis memory sizing or production load tests. Never flush a live Redis database or namespace to resolve a conflict. APP_KEY and external keys are secrets; no committed values. See security.

## Local realtime development

Set BROADCAST_CONNECTION=reverb in your local .env, choose unique REVERB_APP_ID and REVERB_APP_KEY values, and generate a local REVERB_APP_SECRET with openssl rand -hex 32. Never commit the secret. Keep the existing VITE_REVERB_* variables pointing to the public address and key, not the secret. For loopback development use REVERB_HOST=localhost and REVERB_PORT=8080; for physical phones configure a reachable hostname and TLS. Set REVERB_APP_ACCEPT_CLIENT_EVENTS_FROM=none; configure REVERB_APP_ALLOWED_ORIGINS for the actual permitted browser hostnames. The framework's native reverb feature is enabled. In a separate terminal from npm run dev (or laravel dev), start:

```sh
laravel reverb:start
```

The Cargo alternative is cargo run --locked -- reverb:start. Restart Vite after changing its environment variables. Compiled portal CSP reads the same public VITE_REVERB_HOST, VITE_REVERB_PORT and VITE_REVERB_SCHEME at runtime; supply matching build and runtime values, including the actual public endpoint when backend publishing uses a separate internal address. Do not copy the Vite hot marker to staging/production. Local hot mode is the only CSP exception. Party UI reports connection status and has explicit reconnect; it does not silently poll if Reverb is absent. For production use managed Reverb per the locked framework guide, with actual TLS, origin, client-event, connection limits and failure recovery verification. See [realtime](realtime.md).

## CI and deployment

Main CI: .github/workflows/ci.yml; Bevy: .github/workflows/engine-probe.yml. Browser evidence artifacts, exact logs. Use pinned dependency lockfiles; retain the upstream framework feature baseline unless a justified architectural or measured requirement warrants a change. Bevy and Three.js benchmark lockfiles are committed; PR #3 merged after main and engine checks passed. All final builds must use committed lockfiles. Production deployment is not configured. Laravel's official installation guide describes Cloud support for Rust, managed PostgreSQL/Valkey, queues and WebSocket servers. Candidate Cloud deployment still requires verifying this project's WASM MIME/cache/CDN, HTTPS, Postgres/Redis, WS routing and worker behavior. Use APP_ENV=production and APP_DEBUG=false; check /up. Room admission requires HTTPS outside local/testing and SESSION_DOMAIN unset (host-only native admission cookies). Configure trusted proxies to preserve the actual HTTPS scheme; keep public and backend Reverb endpoints correctly configured. For local release-mode verification the guide uses npm run build and cargo run --release; enable SSR only when explicitly tested. Do not assert hosting is working without deployment evidence.

Proposed release stages: build locked server/assets, isolated staging DB/cache, migrate approved schema, health and real browser smoke, security/secret checks, cache policy, rollback plan, controlled rollout, observe error rate/latency/resource/queue saturation, then production. Keep assets content-hashed; active games remain version-consistent. No backward-compat shims or destructive migration rewrite on real data. Document rollout/rollback and DB recovery with tested procedures before first launch. Do not delete or reset a user environment without explicit approval.

## Cargo build cache

The repository's .cargo/config.toml uses the framework's shared build directory, and Cargo.toml retains reduced debug info for dependencies. Preview cleanup with cargo clean --dry-run; prefer cargo clean --workspace for the current application. Unqualified cargo clean can remove the shared cache used by other Laravel Rust projects. Do not perform shared cleanup without authorization.

## Troubleshooting

- Formatting failures: use exact formatter output or cargo fmt/npm run check:fix, inspect diff, then check.
- Chromium unsupported on ubuntu-latest (26.04): browser jobs use Ubuntu 24.04 and Playwright 1.56.1; upgrade intentionally, not by skipping browser verification.
- Engine workflow jobs empty: runner.temp must be step-scoped; configure GITHUB_ENV in step.
- Room 404: confirm room code, expiry and correct admission selector and cookie; not an authorization bypass. 409: lifecycle/capacity/sequence; 429: throttle. Check server log with secrets redacted.
- Phone cannot join localhost: use reachable application origin, QR includes only code. Check host/guest separately.
- Bevy timeout: check evidence/status/coordinates; game stops when final target collected, assert terminal game outcome rather than exact center. Do not relax unrelated requirements.

## Portable solo trial

`npm run games:trial -- skyline-sprint` compiles the selected cartridge's actual Rust/WASM rules and builds a self-contained HTML trial at `trial-artifacts/skyline-sprint.html` using the existing React/Three.js and Tailwind source. Open the file directly in a WebGL2-capable browser, without Laravel, Postgres, Redis, npm, or a web server. It contains no accounts, room credentials, telemetry, multiplayer or external requests. The CI artifact `skyline-sprint-trial` includes the HTML and an actual offline screenshot after Chromium plays to the finish. The file uses an exact script hash CSP and embedded assets; it is a separate solo trial delivery adapter, not the portal or a production CSP exception. Other solo games can be selected by manifest slug but only Skyline Sprint is currently qualified by this offline harness. Public portal hosting remains unconfigured. Build from trusted source/artifacts only.

Portable HTML includes third-party software notices directly below the game. The builder reads actual installed dependency notices, not an independently maintained license version list; missing notices fail the build. Keep the notices intact when distributing the trial.

Sudoku Prism portable trial: `npm run games:trial -- sudoku`, then open `trial-artifacts/sudoku.html` in a WebGL2-capable browser. CI publishes `sudoku-trial` separately from `skyline-sprint-trial`, each with gameplay screenshots and embedded dependency notices. This is an offline solo trial, not a public portal deployment. Staging acceptance is tracked in [issue #24](https://github.com/AIArmada/games/issues/24).

Room state schema changes in this greenfield application require an explicit admission pause and drain of all existing rooms (maximum two-hour lifetime) before switching incompatible server revisions. Do not mix old/new processes against one active namespace or flush live Redis. Brain Battle content-only pack updates after the pinning cutover preserve current-round questions and scoring because each round contains its own pinned content; increment the version for edited content and retain review evidence. The first pinning cutover itself changes the private round shape and must be drained. No backward-compatibility readers.

`ROOM_MAX_ACTIVE=512` is the initial simultaneous room capacity per Redis namespace (0 or >10,000 refuses new creation). All processes must use the same configured limit and namespace. Room creation and expiry-index reservation are atomic, matching closure releases the slot, and expiry reclaims it on the next creation. Use a dedicated authoritative Redis primary with `maxmemory-policy noeviction`, adequate memory, and monitoring. Never clear the index independently of rooms. Drain all pre-index room state before first cutover; no compatibility backfill. Capacity is provisional, not a production sizing claim.

Read-only staging qualification: from the exact locked checkout after `npm ci && npm run build`, run `node tools/release-preflight.mjs https://<approved-staging-host>`. It refuses plain HTTP except explicit loopback CI, verifies deployed catalog and routes, actual browser security headers, denied unauthenticated room access, each emitted asset's SHA-256 and MIME, and records cache headers in `browser-artifacts/release-preflight.json`. It makes no admission, database or payment mutations. CI runs the same check against the actual local server with `--local`, which is not staging qualification. Secure cookies, real WSS, provider failure/recovery, physical devices and backups still need the approved staging environment and separate checks.

CI database restore rehearsal: after native migrations, `tools/postgres-restore-drill.sh` uses the exact disposable PostgreSQL service's own pg_dump/pg_restore. It copies the migrated database to a uniquely named scratch database, inserts a synthetic UUIDv7 user, creates a custom-format archive, restores it transactionally to a second fresh database, compares schema/table list and synthetic row, and verifies restored email uniqueness. Only the two generated scratch databases are removed. The CI artifact contains boolean checks and archive size, not database dumps or row values. The script refuses execution outside GitHub Actions and does not certify production provider backup, retention, recovery time or point-in-time recovery.

The integration fixture is not a release cartridge. The preflight rejects its manifest and emitted entrypoint by default; only the explicit loopback `--local --integration-fixture` verification permits it. CI records fixture-bearing integration evidence separately, removes the temporary source and old browser build, rebuilds native and browser artifacts, then runs the actual clean catalog preflight and confirms the old fixture asset is absent and returns HTTP 404. This validates clean-source release composition in CI, not production optimization, deployment or provider security.
