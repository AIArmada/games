# Build and release playbook

The application is a single native Laravel Rust executable plus independently compiled browser WASM and code-split Vite assets. A game is not a separately deployed backend.

## Local development

Start npm run dev; it runs native server, queue worker and Vite. Start cargo run --locked -- reverb:start separately when testing parties. The Vite plugin checks the owning cartridge on file changes and reloads after a verified WASM rebuild. React/CSS HMR remains native. Build failures surface in the development overlay; the last verified output is retained, not accepted as the new revision.

| Change | Native | Browser |
|---|---|---|
| Application Rust | Cargo rebuild/restart | No asset rebuild unless browser contract changed |
| Browser-only UI or assets | No native rule change | Vite HMR; production bundle |
| Browser TypeScript rules | Direct Node tests | Frontend bundle and browser journey |
| Browser Rust rules | Native tests; server rebuild if shared by party | Scoped WASM build, frontend bundle |
| Party Rust | Native binary | Rebuild assets if UI contract changes |
| Manifest/new game | Native catalog/dispatch | WASM for rust-wasm only; frontend bundle |
| Runtime environment | Restart affected process | No build |
| Docs/tests only | Applicable verification | No release needed for docs alone |

Runtime cartridge changes require incrementing the version in game.json, so the release also rebuilds the embedded catalog. Cargo conservatively tracks games/ for additions and file validity, caches dependencies, and preserves unchanged generated metadata. It may still rebuild the app crate after a game edit.

## Commands

```sh
npm run games:list
npm run games:build -- sudoku
npm run games:test -- sudoku
cargo test --locked --test cartridge_rules game_sudoku::
npm run build
cargo build --release --locked
```

The full frontend build invokes the WASM prebuild, which skips unchanged verified outputs. It bundles portal assets and rebuilds the public offline library. The cache is local to the working tree; no unverified remote cache or old-format artifact is imported. Full CI validates exact-head native tests, WASM, frontend, browser, security and assets. Do not run cargo clean as a routine build step.

## Release

After both acceptance jobs pass, the release job on branch pushes, manual dispatch, or PRs changing the build/release toolchain builds a release-mode native executable and assets from the clean checked-out commit. It creates a strict payload inventory with SHA-256 hashes and records the revision, platform/architecture, Cargo.lock and package-lock.json digests, the `rustc -vV` compiler string and the Node version, archives the exact payload, extracts and verifies it in an isolated runtime directory, then starts the packaged application and runs the existing release preflight against it. The CI archive and checksum are uploaded together. No .env, development dependencies, source files, hot marker or temporary cartridge is packaged. The release job does not deploy to any server.

For an isolated local release build on a clean checkout:

```sh
npm ci
npm run build
cargo build --release --locked
npm run release:package -- build target/release/games release-artifacts/stage
npm run release:package -- verify release-artifacts/stage "$(git rev-parse HEAD)"
```

Pass the expected revision independently of the package being checked: for a local clean checkout, `git rev-parse HEAD` of that checkout (as shown above); for a downloaded CI release, the SHA of the trusted, reviewed GitHub Actions run that produced it (the run's commit, as named in the archive), never the `revision` read back out of that package's `release.json` — using the self-declared value as its own expectation would accept any well-formed label. `verify` derives the rest of its expectation from that same trusted checkout: `git rev-parse HEAD` must equal the expected revision, each working lockfile digest must equal the committed (`HEAD:`) lockfile digest, the recorded compiler must equal the current `rustc -vV` output, and the recorded Node version must equal the current `process.version`. All five recorded values (revision, both lock digests, compiler, Node) must match exactly, in addition to the platform/architecture, payload inventory, hashes and empty runtime storage checks. This is a deliberate strict cut: verification now requires the exact trusted checkout and a matching Rust/Node toolchain, so a package can only be verified from that checkout (or an identical checkout and toolchain). CI passes the run's `$GITHUB_SHA` as that independent expectation for both stage and extracted-archive verification: the tested merge checkout on pull-request runs, and the pushed revision on branch runs, so a pull-request preview is bound to the merge revision the workflow actually tested, not to the branch head. The recorded metadata is self-declared, not a signature: matching provenance binds the verified payload inventory and hashes to the trusted checkout and toolchain in that sense only, and verification by itself proves neither authenticity nor provenance beyond the separately checked archive SHA-256 and the trusted run that supplied the expected SHA.

After the packaged preflight passes and its processes are torn down, the untouched build stage can be bound to the checked archive and the actual preflight report:

```sh
npm run release:package -- evidence release-artifacts/stage release-artifacts/games-linux-x64.tar.gz browser-artifacts/release-preflight.json "$(git rev-parse HEAD)"
```

The stage argument must be the original `release-artifacts/stage` produced by `build`, not the extracted runtime directory after boot. Evidence generation re-verifies the stage against the trusted checkout, requires the archive to be a regular file whose streamed SHA-256 equals the strict `<archive>.sha256` sidecar (`<digest>  <basename>` as written by CI `sha256sum`, one trailing newline permitted), and requires a local, non-fixture preflight report with rooms enabled, a loopback origin, nonempty routes/inertia/assets, a `/up` 200 entry, and asset entries exactly matching the staged manifest assets (unique files, each hash and byte length equal to the staged file). On success it writes `<archive-without-.tar.gz>.preflight.json` alongside the archive containing the verified revision, the archive basename and digest, and the complete preflight report unchanged; it fails closed and never overwrites an existing evidence file, and the evidence file is not added to the runtime archive. This evidence is a controlled CI binding to the checked archive and actual assets, not cryptographic attestation or an independent production certificate, and this helper does not by itself prove archive extraction: the existing CI extraction and verification of the archive before runtime remains authoritative. The release job wires this binding after successful packaged-preflight teardown: it removes any stale `browser-artifacts/release-preflight.json` before running the actual preflight, then a success-only step binds the original stage, archive and that report and requires the output to be a regular nonempty file, and publishes `games-linux-x64.preflight.json` alongside the archive and checksum (`if-no-files-found: error`), so a failed bind blocks publication. The always-run multiplayer-load evidence upload and all existing qualification gates are unchanged.

Use the artifact for its target OS and architecture, not the developer workstation's binary. On the host, provide the environment and persistent storage separately; start the binary from its release directory or set APP_BASE_PATH. Deploy only the complete version-matched release. Never mix incompatible live room revisions; follow the room drain gate. See [operations](operations.md) for staging, migration, health, rollout and recovery. Hosting and credential-backed deployment are still unconfigured.

PR CI also assembles and verifies the actual fixture-free build using the debug executable as a packaging regression only; that test directory is not published as a release. The release-mode archive is created only after both full acceptance jobs pass on branch pushes, manual CI dispatch, or PRs changing the build/release toolchain. PR archives are named as previews of the checked-out merge revision, not production releases. The release job runs on every pull-request run that CI impact classifies as full (`full: true`) once the impact, Dune, Rust and Frontend jobs succeed, so routine game PRs classified full run the additional release-mode compilation too; only non-full runs skip it.
