# Brain Battle / Cabaran Minda

Work ID G-03 in the foundation roadmap. This is the third solo cartridge, introduced by [PR #2](https://github.com/AIArmada/games/pull/2) on feature/trivia-cartridge, now targeting main following the authorized foundation merge. Read the foundation handbook.

## Implementation and verification

games/brain-battle owns manifest, SVG thumbnail, bilingual questions.json, Rust rules.rs, wasm.rs/wasm.ts, Game.tsx and wasm.test.mjs. Ten distinct questions are selected using a seeded shuffle from twelve items (eight global, four Malaysia). Correct option IDs are zero-based; current content IDs are array indices, verified against Rust answer table by WASM test. Answer locks after selection; next advances only after answer; score max ten; restart resets state. Solo content and answers are public and untrusted. No party mode or durable results.

The native tests cover valid/invalid answer, duplicate prevention, scoring, uniqueness, progress and completion. WASM tests exercise forty seeds and both locale banks. The real browser driver plays all ten questions, sees results, restarts and switches Malay. Content review by a human and physical devices remain pending.

Independent CI [47369984911](https://github.com/AIArmada/games/actions/runs/47369984911) passed at e6437af91fedc5ed1e0a86bc1352a748ec486952. Combined main integration requires its own CI. Future multiplayer requires server-only correct answers, pinned content IDs/versions and second-party dispatch contract. Do not reuse client answer bank as authoritative competitive logic.
