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

After both acceptance jobs pass, the release job on branch pushes, manual dispatch, or PRs changing the build/release toolchain builds a release-mode native executable and assets from the clean checked-out commit. It creates and verifies a strict payload inventory with SHA-256 hashes, compiler/lockfile metadata, revision and platform/architecture, archives the exact payload, extracts and verifies it in an isolated runtime directory, then starts the packaged application and runs the existing release preflight against it. The CI archive and checksum are uploaded together. No .env, development dependencies, source files, hot marker or temporary cartridge is packaged. The release job does not deploy to any server.

For an isolated local release build on a clean checkout:

```sh
npm ci
npm run build
cargo build --release --locked
npm run release:package -- build target/release/games release-artifacts/stage
npm run release:package -- verify release-artifacts/stage "$(git rev-parse HEAD)"
```

Pass the expected revision independently of the package being checked: for a local clean checkout, `git rev-parse HEAD` of that checkout (as shown above); for a downloaded CI release, the SHA of the trusted, reviewed GitHub Actions run that produced it (the run's commit, as named in the archive), never the `revision` read back out of that package's `release.json` — using the self-declared value as its own expectation would accept any well-formed label. CI passes the run's `$GITHUB_SHA` as that independent expectation for both stage and extracted-archive verification: the tested merge checkout on pull-request runs, and the pushed revision on branch runs, so a pull-request preview is bound to the merge revision the workflow actually tested, not to the branch head. A matching revision binds the payload inventory and hashes verified against `release.json` to the expected revision in that sense only; the metadata is self-declared, not a signature, and verification does not by itself prove authenticity or provenance beyond the separately checked archive SHA-256 and the trusted run that supplied the expected SHA.

Use the artifact for its target OS and architecture, not the developer workstation's binary. On the host, provide the environment and persistent storage separately; start the binary from its release directory or set APP_BASE_PATH. Deploy only the complete version-matched release. Never mix incompatible live room revisions; follow the room drain gate. See [operations](operations.md) for staging, migration, health, rollout and recovery. Hosting and credential-backed deployment are still unconfigured.

PR CI also assembles and verifies the actual fixture-free build using the debug executable as a packaging regression only; that test directory is not published as a release. The release-mode archive is created only after both full acceptance jobs pass on branch pushes, manual CI dispatch, or PRs changing the build/release toolchain. PR archives are named as previews of the checked-out merge revision, not production releases. The release job runs on every pull-request run that CI impact classifies as full (`full: true`) once the impact, Dune, Rust and Frontend jobs succeed, so routine game PRs classified full run the additional release-mode compilation too; only non-full runs skip it.
