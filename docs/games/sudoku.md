# Sudoku Prism — luminous 3D crystal Sudoku

Requested G-05 standalone trial: standard 9×9 Sudoku transformed into a sculptural jade, porcelain and gold crystal garden. The board remains readable and logical, not a free-orbit 3D camera puzzle. A fixed orthographic angled camera preserves the nine distinct 3×3 gardens and every cell's row/column alignment. Every digit is an actual Three.js tile with a beveled surface and dynamically painted number/note texture; the accessible DOM hit areas are projected from the board's world geometry.

## Rules and gameplay

- Six generated base puzzles (two per clue-count tier: Calm 42, Flow 35, Master 28); independent native solution-count tests enforce exactly one solution. Seeded row/band and column/stack permutations, optional transpose and digit relabeling preserve validity and uniqueness. The tiers are clue-count levels, not certified human-solving difficulty ratings.
- Standard Sudoku constraints, immutable givens, editable entries, peer and matching-digit highlighting, conflict feedback, pencil notes (1–9 bitset), erase, bounded 256-edit undo, explicit check and three optional hints. Hints are nonrefundable even after undo. Complete only when every entry matches the unique solution. New puzzle resets state; no time limit, punitive streak, external scores or persistence.
- Rust owns the state transition and completion logic. Browser WASM is local and untrusted for any future competitive or account result. The visible stopwatch measures active visible time and does not limit play.
- Full keyboard: select cell by click or roving focus, arrows navigate, digits enter, N toggles notes, Backspace/Delete/0 erase, Ctrl/Cmd+Z undo. Large touch number palette and accessible labels expose givens, notes, selected and invalid states. English/Bahasa Melayu.
- Three.js 0.187.0 reuses the measured existing renderer. Procedural beveled geometry, gold trims, jade platforms, porcelain tiles, contact shading, environmental gems, selected-tile rise, placement bounce, new completed-unit pulses, cascading solved-board wave and 96 finite instanced victory particles. Render only on updates/short animation windows; low pixel ratio option; system reduced motion removes animated lifts/bounces/particles. Original procedural art and thumbnail; no new asset/runtime dependency or external request.
- WebGL context loss offers retry, resources and animation frames are disposed on navigation. Actual physical-device performance, screen-reader usability and difficulty playtest remain unverified.

## Trial and verification

Catalog route `/play/sudoku`; `npm run games:trial -- sudoku` produces `trial-artifacts/sudoku.html`, a single-file script-hash CSP artifact with embedded WASM, React/Three.js and installed dependency notices. Offline journey uses the actual puzzle and independently solves it through user-facing controls. CI publishes `sudoku-trial` with actual board, in-progress and victory screenshots; the portal's mobile screenshot is in browser-verification. No hosting target is configured.

Native rule tests validate puzzle uniqueness, seeded transformations, immutable clues, conflicts, notes, hints, undo and completion. WASM tests repeat the state contract and enforce a 100 KiB rules budget. Real desktop and mobile Chromium test keyboard/touch, difficulty, complete/replay, check, notes, undo and hint; offline also verifies locale switching, no external requests/errors and licenses. Full CI required before merge. Do not claim production performance or human-tested engagement from automation.
