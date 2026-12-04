---
name: create-game
description: Implement an isolated, discoverable browser game cartridge, select a suitable runtime, and verify it.
---

Read AGENTS.md and the platform and game rules. Inspect games/fast-tap and the build script for the actual contract. Create games/<slug>/game.json, Game.tsx, thumbnail.svg, rules.rs, wasm.rs, wasm.ts, wasm.test.mjs and browser.test.mjs; for party mode add party.rs, Party.tsx and party.test.mjs. Use the typed manifest validator and localize player-facing copy, and add pure rules and tests where applicable. Do not edit a hand-maintained registry. The current Rust/WASM build supports games with wasm.rs and cartridge-owned wasm.test.mjs; a new runtime must earn its integration through a real game. Run cargo fmt --check, cargo test, npm run types:check, npm run check and npm run build; execute npm run games:test -- <slug> and node tools/browser-smoke.mjs <slug> against the running server; run the complete discovered suite for integration. Document unrun checks and measured budgets. Do not claim multiplayer, offline support or device compatibility that is not implemented and verified.
