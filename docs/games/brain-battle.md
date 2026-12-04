# Brain Battle / Cabaran Minda

Work ID G-03 in the foundation roadmap. This is the third solo cartridge, introduced by [PR #2](https://github.com/AIArmada/games/pull/2) on feature/trivia-cartridge, stacked on feature/portal-foundation. Read the foundation handbook after integrating the latest base. Do not merge without authorization.

## Implementation and verification

games/brain-battle owns manifest, SVG thumbnail, bilingual questions.json, Rust rules.rs, wasm.rs/wasm.ts, Game.tsx and wasm.test.mjs. Ten distinct questions are selected using a seeded shuffle from twelve items (eight global, four Malaysia). Correct option IDs are zero-based; current content IDs are array indices, verified against Rust answer table by WASM test. Answer locks after selection; next advances only after answer; score max ten; restart resets state. Solo content and answers are public and untrusted. No party mode or durable results.

The native tests cover valid/invalid answer, duplicate prevention, scoring, uniqueness, progress and completion. WASM tests exercise forty seeds and both locale banks. The real browser driver plays all ten questions, sees results, restarts and switches Malay. Content review by a human and physical devices remain pending.

Observed head 8bd2f49d50c9c37acbfe36d0d997de3a23ba51b8, [CI 47368408981](https://github.com/AIArmada/games/actions/runs/47368408981): Rust format/Clippy/tests, WASM and TypeScript passed, frontend formatting failed in Game.tsx/questions.json. This follow-up applies the exact formatter diff; fetch latest CI before claiming green. Keep documentation updates confined to this file until integrating the foundation handbook; shared README/status changes from the initial trivia commit are reverted to avoid competing snapshots.

Next: verify latest CI; integrate updated foundation with explicit authorization; update canonical status and roadmap after integration. Future multiplayer requires server-only correct answers, pinned content IDs/versions and second-party dispatch contract. Do not reuse client answer bank as authoritative competitive logic.
