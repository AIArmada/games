---
name: create-game
description: Implement an isolated, discoverable browser game cartridge, select a suitable runtime, and verify it.
---

Read AGENTS.md and the platform and game rules. Inspect games/fast-tap and the build script for the actual contract. Create games/<slug>/game.json and Game.tsx, localize player-facing copy, and add pure rules and tests where applicable. Do not edit a hand-maintained registry. The current Rust/WASM build supports games with wasm.rs; a new runtime must earn its integration through a real game. Run cargo fmt --check, cargo test, npm run types:check, npm run check and npm run build; execute the WASM smoke test and real browser journey. Document unrun checks and measured budgets. Do not claim multiplayer, offline support or device compatibility that is not implemented and verified.
