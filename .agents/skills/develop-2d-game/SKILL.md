---
name: develop-2d-game
description: Implement lightweight DOM or Canvas 2D games with deterministic Rust rules and accessible controls.
---

Use [quick start](../../../docs/games/quick-start.md) and [cartridge contract](../../../docs/games/cartridge.md). Study Fast Tap, Number Trail, Memory Match or Lantern Logic actual sources. Select DOM/SVG for board, trivia and grid controls where semantic HTML suffices; use Canvas only when continuous drawing benefits. Current lightweight renderer manifest is dom. New library/renderer or capability contract needs platform review.

Keep pure rule state and validation in cartridge rules.rs, explicit seed/time/actions, native unit tests; export coarse operations via wasm.rs and load through owned wasm.ts/loadWasm. Do not put mutable game authority in rendering or leak multiplayer private rules into WASM. Use localized text and semantic buttons, visible focus, readable mobile layout; map keyboard and touch to the same actions. Use shared held-input for held keys/pointers where needed; clear on blur, visibility or pause and cleanup. Avoid globally capturing keyboard when input/control focused. Do not depend solely on hover, sound or color.

For animated games use one requestAnimationFrame loop, elapsed/fixed-step simulation as appropriate, bounded catch-up and frame-independent rules. Canvas backing resolution and CSS dimensions should be measured and capped; map pointer coordinates correctly after resize. Stop animation/timers/listeners on pause, finish and unmount. If no pause in timed authoritative party, explain behavior; never pause server clock from a browser. Provide visible start/error/finish/replay; use explicit local-only record semantics. Native/WASM and real browser tests exercise actual actions and outcome, touch/keyboard as declared, resize, reset and navigation. Follow test-game, optimize-game and submission checklist.
