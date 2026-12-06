---
name: create-game
description: Create or modify a complete isolated browser game cartridge, integrate through discovery and verify all declared modes.
---

Start with [quick start](../../../docs/games/quick-start.md), [cartridge contract](../../../docs/games/cartridge.md), AGENTS.md and platform/game rules. Own one slug and game-specific docs in a separate branch; inspect live main and current manifests, never edit a central registry. Use design-game and mode-specific skills before implementation.

1. Choose actual reference: Number Trail for solo, Fast Tap for dual, Brain Battle for server-authoritative privacy, Skyline Sprint for 3D. Current runtime and renderer values are enforced by src/features/catalog/manifest.rs and the TS contracts. Do not invent capabilities.
2. Stage complete sources outside the catalog with cartridge.json containing manifest metadata except id. Each declared mode has its own complete capability object. Browser modes require wasmExports (unique snake_case names), rules.rs, wasm.rs, wasm.test.mjs and thumbnail.svg; solo adds Game.tsx/browser.test.mjs, local adds Local.tsx/local.test.mjs. Party adds party.rs, Party.tsx, party.test.mjs. Party-only omits wasmExports and browser entrypoints. Local-only needs no solo wrapper.
3. Run npm run games:create -- SLUG SOURCE --dry-run then without --dry-run. Generator writes game.json and applicable wasm.ts, not placeholder gameplay. Do not overwrite an existing slug; edit owned existing files directly. Source contract and sample metadata: docs/games/cartridge.md, tools/create-game.test.mjs.
4. Implement EN/MS UI, actual rules, relevant input, clear start/finish/replay and teardown. Browser solo is untrusted. Keep party state server-authoritative. Import only public allowlisted shared modules or owned source; compiler WASM isolation also applies. No external calls, account requirement or unreviewed dependencies.
5. Follow test-game and optimize-game. Format cartridge Rust explicitly, check boundaries, native/WASM, types/lint/build and asset budgets. Run npm run games:verify -- SLUG on freshly built running server; full CI is mandatory. Review-game and docs/games/submission.md define acceptance. Record actual evidence, unverified devices/human tests, asset provenance and blockers in the PR. No merge without authorization.
