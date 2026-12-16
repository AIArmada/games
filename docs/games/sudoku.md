# Sudoku Prism: Night Garden

Sudoku Prism is a solo 9 by 9 Sudoku. The player wakes a night garden one deduction at a time. Completed rows, columns, and 3 by 3 gardens brighten the board's garden tints; a completed garden gets a crisp amber inset ring on its cells.

The manifest in `games/sudoku/game.json` declares version 0.7.5 and `renderer: "dom"` for solo mode. The board is 81 DOM buttons. WebGL is not required. Rust rules run locally in WASM. The source is `games/sudoku/rules.rs`, exported through `games/sudoku/wasm.rs` and loaded by `games/sudoku/wasm.ts`.

The manifest marks results as `practice-only`. Browser scores, times, and saved puzzles stay on the device. No cartridge code sends them to a server. Treat every browser value as untrusted practice data, not a competitive or account result.

## Implementation map

- `games/sudoku/rules.rs` holds the Rust rules. It owns puzzle generation, placement, pencil notes, conflicts, hints, undo, and transactional checkpoint restore.
- `games/sudoku/Game.tsx` holds the DOM interface and the English and Bahasa Melayu copy dictionaries.
- `games/sudoku/hints.ts` holds candidate calculation, ignited cells, technique classification, and the teaching hint search.
- `games/sudoku/topology.ts` holds row, column, and garden membership, peer checks, and completed unit checks.
- `games/sudoku/checkpoint.ts`, `games/sudoku/preferences.ts`, and `games/sudoku/stats.ts` hold the three local storage contracts.
- `games/sudoku/sound.ts` holds synthesized sound. It ships no audio files.

## Rules and puzzles

- Standard Sudoku rules apply. Every row, column, and 3 by 3 garden holds 1 to 9 once. Given cells are immutable. The puzzle finishes only when every value matches the unique solution.
- Six base puzzles ship in `rules.rs`. Each tier has two puzzles. Calm has 42 clues, Flow has 35 clues, and Master has 28 clues. A native test in `rules.rs` counts solutions for sampled seeds in each tier and asserts exactly one solution.
- A new puzzle takes a seed from `crypto.getRandomValues` in `Game.tsx`. The Rust generator picks one of the two base puzzles for the tier. It then applies seeded band and stack preserving row and column permutations, a digit relabeling, and an optional transpose. These transforms preserve validity and the single solution.
- The tier names describe clue counts. They are not certified human difficulty ratings.
- The player edits empty cells with values or pencil notes. Notes are a 1 to 9 bitset per cell. Erase clears the value and notes in the selected cell. Check marks incorrect entries. A placement completes the puzzle only when the full board equals the solution.
- Conflict and incorrect are different states. Rust marks a conflict when the same digit appears in a peer cell in the same row, column, or garden. Rust marks an incorrect entry when the value differs from the solution. The interface shows the incorrect state only after the player presses Check. The next board change clears that checked state.
- Undo holds up to 256 transactions. A transaction bundles every edit from one action. One undo restores the whole transaction.

## Night Garden stage

- The board sits directly on the section background: there is no stage background container, sky gradient, hills, light strip, or fireflies. Bloom progress is completed units divided by 27 (9 rows, 9 columns, and 9 gardens); it drives the bloom bar and the music intensity.
- A bloom bar shows the same completed unit count out of 27.
- The board is one row-major 9×9 grid of real buttons with clear Sudoku structure: a thick ivory outer frame, 1 px ivory minor cell borders, and explicit 3 px garden divider borders after columns/rows 3 and 6 marking the nine 3×3 gardens (each garden also carries a subtle tint from `GARDEN_TINTS`). Garden boundaries must read at a glance because scanning rows, columns, and boxes is the core gameplay.
- A completed garden gets a crisp amber inset ring on its cells.
- A finished puzzle plays a bloom animation across the gardens with a 140 ms stagger per garden.
- Cell states use color, rings, and marks. Givens use a dark stone gradient with crisp top and bottom insets. Player entries use an amber gradient with crisp top and bottom insets. Conflicts use rose with a cross hatch. The selected cell shows a crisp dark-and-amber inset ring and does not lift or scale; keyboard focus still uses an outline. Peer cells brighten with a static tint. Cells with the same value as the selected cell get an amber-to-orange background with a crisp dark inset outline; a conflicting cell keeps its rose style and hatch and gets a crisp amber inset outline instead. The hint unit gets a sky ring. The classified technique cells get a violet ring. Digit vision homes get a cyan inset ring, layered inside the ignited amber ring or the selected dark-and-amber ring when those cues coincide. Checked incorrect cells dim and show a cross mark. Clicking a number pad button, typing a digit, or selecting a filled tile (click, tap, or keyboard navigation — selection owns the highlight in the same update) recolors every tile holding that digit amber-to-orange (`data-highlighted`) until another number or empty tile is selected; the pad button shows a matching ring and no transition animates the change.
- Animation runs in CSS keyframes in `Game.tsx`. Placement pop, unit waves and garden bloom use transform or opacity rather than animated filters. Persistent per-cell cues use static tints and crisp inset rings instead of blurred shadows, and the ignited center marker is a static amber dot. Peer cells use a static tint; the cascade timer drains with a left-anchored transform instead of changing layout width. The celebration banner uses a near-opaque fill instead of a moving backdrop blur. Reduced motion stops these animations.

## Resonance Cascade, techniques, and Harmony

An ignited cell is an empty cell with exactly one legal candidate. `ignitedCells` in `hints.ts` computes this from placed values on each board state. The interface marks ignited cells with a crisp amber inset ring, a static amber center dot, and a "ready, one candidate" phrase in the cell label.

Placing a digit in a cell that was ignited before the move starts or continues a cascade when it lands inside the chain window. In Restore mode the window is 20 seconds. In Dawn Rush the window is 7 seconds. A placement in a non-ignited cell resets the chain count to zero. A conflict also resets the chain count. The counter shows in the HUD from a cascade of 2. The best cascade in the puzzle persists in the checkpoint. The HUD cascade badge shows from ×2 with a draining timer bar set to the active chain window.

Completing a row, column, or garden triggers a unit celebration (`sudoku-celebration`): the unit's cells wave in order, a particle burst fires from the board centre, and a banner announces the unit (plus "+15s" for Rush gardens). Placement also fires a short shockwave ring on the placed tile. Reduced motion collapses these animations by the shared CSS rule.

Techniques classify against the board before the move. `classifyTechnique` in `hints.ts` checks patterns in a fixed order. The first match wins.

| Key | Display name | Pattern | Harmony bonus |
| --- | --- | --- | --- |
| `spark` | Spark | The cell has exactly one candidate. | 15 |
| `crossfire` | Crossfire | The digit has homes in the same two columns in exactly two rows, or the same two rows in exactly two columns. | 60 |
| `beacon` | Lantern Beam | The digit has only one home in the cell row, column, or garden. | 25 |
| `twin` | Twin Petals | The cell has exactly two candidates, and a related cell has the same two candidates. | 30 |
| `sweep` | Prism Sweep | Inside the garden, every home for the digit lies on one row or one column, with more than one home. | 40 |
| `insight` | Insight | No pattern above matches. This is the fallback class. | 0 |

The interface rings the classified cells in violet for 2.4 seconds. It also shows the matching sentence, and it appends the cascade count when the cascade is at least 2. Insight placements show no technique banner.

Harmony is the practice score. Harmony increases only on a placement with no conflict. Each such placement gains 10 points, plus the technique bonus in the table. A cascade of 2 or more adds 10 times the cascade count. Each newly completed unit adds 50 points. Each newly completed garden adds 100 points. Placing the ninth instance of a digit adds 25 points.

Nothing subtracts Harmony. Notes, erase, conflict placements, undo, and hint placements gain no Harmony and remove none. Undo restores board values and notes. It does not subtract Harmony, lower the best cascade, or remove technique counts. Hint placements also count no technique and reset the chain.

## Digit vision and normal entry

Hold a palette digit for 320 ms to turn on digit vision for that digit. Shift plus a digit key does the same on a keyboard. Vision marks every empty cell where the digit is a legal candidate. Tap one marked cell to place the digit there. Drag across marked cells with the pointer held down to place on each cell the pointer enters. Tapping an empty cell that is not a home announces that the digit cannot go there. The Clear button, a second hold, or Escape ends vision.

While vision is active, tapping a cell tries a vision placement instead of selecting the cell. Notes mode turns vision placement off. Normal entry stays available. The player selects a cell, then taps a palette digit or types the digit.

The notes mode edits the selected cell through a 3 by 3 candidate pad. Each pad button uses the `min-h-11` class and carries `aria-pressed`. The pad sits in the control tray; opening it grows the fixed mobile tray upward as a bottom sheet over the lower board rows while notes are being edited, and closing notes restores the full board. Cell notes also render as a small 3 by 3 grid inside the cell.

## Auto-prune and undo

Placing a nonzero digit removes that digit from the notes of every peer cell. The prune runs inside Rust `place` in `rules.rs`. The placed cell edit and every pruned peer note edit form one undo transaction. One undo restores the previous value and notes of the placed cell, and it restores every pruned note bit. The interface flashes pruned cells in cyan for 900 ms.

The prune applies to player placements and to hint placements, because hints call the same Rust `place` path. The prune also applies when the placed digit conflicts. Conflict placements gain no Harmony. Erase places zero, so erase prunes nothing.

## Teaching hints

The player has 3 hints per puzzle. A hint teaches before it spends. The first press runs `findHint` in `hints.ts`.

- A board with a conflict or an incorrect entry returns no target. The notice tells the player to check the highlighted entries first.
- Otherwise the search prefers the selected empty cell, then scans empty cells for a naked single. It then scans rows, columns, and gardens for a hidden single.
- The interface selects the target cell, rings every cell in the hint unit, and shows the reason. An inline Place button offers the placement and states that it uses 1 hint.
- A second Hint press or the inline Place button spends one hint and fills the cell with the solution digit.
- Selecting a different cell than the hint target clears the hint.
- A spent hint stays spent after undo. Undo restores the board. It does not refund the hint budget.

## Modes: Restore and Dawn Rush

Restore mode has no countdown. The cascade window is 20 seconds.

Dawn Rush is an optional mode with a 240 second countdown. The countdown chip shows in the HUD regardless of the elapsed timer preference. Completing a garden adds 15 seconds per garden. The bonus cannot push the countdown past 240 seconds. The cascade window is 7 seconds in this mode. The Restore/Dawn Rush toggle pills (`sudoku-mode-toggle-restore`, `sudoku-mode-toggle-rush`) overlay the section corner below md and return to their own row at md; switching mode with progress opens the same confirmation as other resets. In Rush the sky darkens as the countdown drains (dawn progress is scaled by remaining time), the countdown pill pulses under 30 seconds, a rose vignette closes in, soft ticks sound in the final 5 seconds, and the music brightens.

When the countdown reaches zero on an unfinished puzzle, night falls. Input blocks. The overlay states that Harmony is safe and offers Finish calmly. That button switches the puzzle to Restore mode. Play continues with no fail state. The player can still finish the puzzle and reach the summary. Pause freezes the rush countdown.

The Settings dialog selects puzzle level and mode. Changing either with progress in the current puzzle opens a confirmation dialog first. New puzzle replaces entries, notes, mode state, score, cascade, and technique counts.

## Timer, pause, and Garden Reading

The elapsed timer preference has three states. Off hides the clock and the summary time. At the end is the default. It hides the clock during play and shows the time in the summary. Always shows the clock during play. The elapsed clock counts during active play. Pause stops it, and the Dawn Rush night falls overlay stops it too.

Pause blocks input and hides the board behind a blurred overlay. The overlay shows Resume. Hiding the document also pauses an unfinished playing puzzle. Escape resumes from pause. Focus moves to Resume when pause opens.

Completion opens the Garden Reading summary. The summary waits 1400 ms on a live finish, and it waits zero ms under reduced motion. A reloaded finished checkpoint shows the summary again. A guard in `Game.tsx` records the sanctuary completion only once. Focus moves to the Discover another puzzle button.

The summary shows elapsed time when the timer preference is not Off. It shows Harmony and hints used. It shows the longest cascade. It shows a solving style from `Game.tsx`. A best cascade of 5 or more reads as Cascade Weaver. Three or more distinct non-Insight techniques read as Pattern Hunter. Everything else reads as Focused Gardener. It lists the count of each technique kind used in the puzzle, including Insight counts from player placements. It also shows the sanctuary totals.

## Sound

`games/sudoku/sound.ts` synthesizes all sound with WebAudio. It ships no audio assets. Placement, garden, conflict, and completion cues pitch by digit and lift with cascade count. A generative pad loop (D–Bm–G–Em, five-second chords through a lowpass master chain) starts on the first placement, gains intensity with bloom progress, sparkles in Dawn Rush, and stops cleanly when sound is toggled off. Completing a unit plays `playUnit`: a staggered chord, low thump, and filtered noise whoosh, bigger for gardens and multi-unit moves. `playTick` blips the final Rush seconds.

Sound defaults to on in preferences. The Settings dialog toggles it. The audio context opens lazily on first use and resumes when suspended. Creation failures are caught and play continues silently.

## Persistence

### Checkpoint version 3

One on-device checkpoint lives under `playroom.sudoku.checkpoint`. Version 3 has exactly 13 fields. They are `version`, `seed`, `difficulty`, `hints`, `seconds`, `selected`, `pencil`, `finished`, `mode`, `rushLeft`, `score`, `bestCascade`, and `cells`. Each cell is a value and notes pair. At most one of value and notes is nonzero per cell.

Validation is strict. The version must be 3. The field count must be 13. Mode must be `restore` or `rush`. `rushLeft` is at most 240. `score` is at most 1000000. `bestCascade` is at most 81. The JSON must fit in 4096 characters. Any failure rejects the whole checkpoint, and the game starts a fresh puzzle. There is no conversion from earlier versions and no acceptance of unknown fields.

Restore is transactional in Rust. `rules.rs` `Checkpoint` stages all 81 cells before it commits. A bad cell rejects the restore and leaves no partial board. Undo history does not persist across reload. A restored puzzle starts with an empty undo stack.

Saves run on a 250 ms debounce after state changes, every 5 seconds during play, and on `pagehide` and visibility change. The HUD shows saved, unsaved, or resumed status. Storage failure never blocks play. One key per origin means tabs share one checkpoint, and the last save wins. The code has no cross-tab merge.

### Preferences version 2

Preferences live under a separate key, `playroom.sudoku.preferences`. Version 2 has exactly 5 fields. They are `version`, `timer`, `reduceMotion`, `coachSeen`, and `sound`. An invalid object, an unknown field, or another version falls back to defaults.

Defaults are timer At the end, sound on, coach not seen, and reduced motion from the operating system `prefers-reduced-motion` setting at load time. There is no graphics quality field in version 2. An older preference object with extra fields fails validation as a whole, so every preference returns to its default.

The first-run coach card shows when no checkpoint loads and `coachSeen` is false. The Got it button sets `coachSeen`.

### Sanctuary statistics

Sanctuary totals live under `playroom.sudoku.sanctuary` in `games/sudoku/stats.ts`. Version 1 holds completed puzzles, gardens lit, best cascade, best Harmony score, and the set of technique kinds discovered. The desktop panel and the Settings dialog show puzzles and gardens. The Garden Reading shows the same totals.

A completion records once per finished puzzle. Reloading a finished checkpoint does not record it again. Technique kinds recorded to the sanctuary exclude Insight. An invalid stored sanctuary falls back to zero totals. Write failures are caught. Gameplay never depends on the sanctuary.

No persistence leaves the device. There is no server save and no leaderboard submission in this cartridge.

## Accessibility and localization

- Every cell is a button with a composed label. The label states row, column, value or empty, given state, notes, conflict or checked incorrect state, and ignited readiness.
- Selection uses a roving tabindex. Arrow keys move selection and focus. The arrow behavior clamps at the board edge.
- Digits enter at the selected cell. Shift plus digit toggles digit vision. N toggles notes mode. Backspace, Delete, and 0 erase. Ctrl or Cmd plus Z undoes. Escape closes the settings dialog, the confirmation dialog, pause, the hint, and vision, in that order.
- Key handling ignores events that start in form fields, editable elements, and dialogs. Enter and Space on buttons keep native button behavior. Placement, erase, note edits, and undo return focus to a cell.
- A polite live region announces placements, conflicts, note edits, erase, undo, hints, technique names, vision state, and completion.
- Settings and confirmation dialogs use dialog roles with modal labeling. The settings close button takes autofocus. Backdrop click closes Settings.
- Reduced motion comes from the preference, which defaults from the operating system setting. It collapses CSS animation and transition durations and removes the summary delay.

English and Bahasa Melayu dictionaries ship in `Game.tsx`. The Bahasa Melayu pass covers controls, dialogs, coach, announcements, and settings. Technique move names (Spark, Lantern Beam, Twin Petals, Prism Sweep, Crossfire) stay as proper names in both languages pending language review.

### Mobile layout

Below the md breakpoint (phones) the play page is a mobile app frame, not a scrolling web page. The portal shell (`PortalLayout` with `appFrame`) renders a fixed 52 px top app bar — back/home, the game title, and info, account, and leaderboard icon buttons that open overlay sheets without unmounting or pausing the game — hides the desktop header, footer, and page title block, and constrains the game area to the remaining viewport height with no page scroll. Below md the shell root is `fixed inset-0` with `overscroll-behavior: none` (the app bar is a flex-none row in that fixed column, not `sticky`), so iOS rubber-band overscroll and pull-to-refresh gestures cannot drag or reload the frame. At md and up (tablets and desktop) the shell returns to normal document flow: the page scrolls like any web page and the game area is bounded only by the container under the app bar. The catalog and party pages keep the standard shell. The Sudoku section fills that height as a flex column below md (`max-md:h-[calc(100dvh-52px)]`). Below sm the board is full-bleed width, height-capped only by the real chrome-plus-tray budget (`min(100%, max(240px, 100dvh-310px))`): at 390×844 the cap does not bind and tiles are about 42 px, while at 390×664 tiles stay about 37 px and the board's last row ends above the tray's mode row instead of being cropped under it. The board is tucked to the bottom of the stage directly above the fixed tray (the stage reserves the collapsed tray height plus the safe-area inset as bottom padding) instead of floating below the notice strip with empty space underneath. The chrome above the stage is also minimized component by component.

- The HUD is a single row of compact pills: tiles, gardens, Harmony, the cascade and Rush countdown pills when active, and elapsed per the timer preference. The save-status line is merged into the same row as a compact pill (a status dot plus truncated saved, unsaved, or resumed text), instead of standing on its own line. Pause and Settings are not in this row on mobile.
- Restore and Dawn Rush are slim toggle pills (`sudoku-mode-toggle-restore`, `sudoku-mode-toggle-rush`) in the fixed tray's top row on mobile; at md the toggles sit in the side panel. Pause and Settings are not duplicated in the tray: Sudoku registers Settings, Pause/Resume, and New puzzle with the shared game-menu hook, so at every size they live only in the shared game-menu sheet in the portal app bar, installed offline library or portable trial header; there is no in-game Settings button at any size. The bloom bar renders from sm up to md, so it takes no height below sm and no height on desktop (where the panel sanctuary card carries the Bloom count).
- Notices live in a slim fixed-height strip above the board (never an overlay on the tiles, never shifting layout): one clamped line on mobile, wrapping at sm and up, carrying hint actions and digit-vision state. The strip is the polite live region. Before the first action it is empty; the first-run coach text shows there only until the first accepted placement or pencil entry dismisses it (persisted via `coachSeen`); the desktop coach card's Got it button does the same.
- There is no in-game hero at any size: the app bar (and the trial and offline-library headers at every size) carries the title and the game-menu overflow, and the difficulty is a pill in the HUD row below md. Instructions and sanctuary cards render at md and up in the side panel; instructions and sanctuary totals stay reachable in the Settings dialog on mobile. At md the section spans the full width under the app bar at exactly the remaining viewport height (`100dvh − 3.5rem`) with no inner max-width cap, and its dark container background, border, and rounding are removed at `md` (transparent, dark text) so the board and panel sit directly on the page background instead of on a blue card; below `md` the dark section background is unchanged for the app-frame tray. Inside that container the layout rearranges freely: the board column takes the remaining width beside a fixed 22rem side panel (the pattern used by NYT Games, Sudoku.com, Sudoku Bliss, and sudoku.coach: board and pad adjacent). The board is sized with container units inside its stage (`min(100cqw, 100cqh)`, capped at 1280px), so it fills the available width and height of its column — and therefore scales with the display size — while the right column stays the same size; the tray scrolls inside its row when the panel column is shorter than the tray content. The stage spans the stats, cascade-bar, and tray rows of the right column, so the stats tiles align with the board’s top row and the tray stacks directly below them in the panel column with no empty band above the board once the coach is dismissed. Cell digits scale with the board (`5cqi` on the board container) so they stay proportionate at large sizes. The number pad becomes a 3×3 grid in the side panel instead of the mobile tray's single row of nine, and Calm/Flow/Master difficulty pills sit at the top of the side panel so the level is visible and switchable without opening Settings. At md and up there is no top HUD bar: the tiles, gardens, Harmony, save-status, cascade, Rush countdown, and elapsed-time stats render as tiles at the top of the right panel above the tray, the coach card sits above the board, and the notice strip hugs its content instead of spanning the container. The full-width Bloom bar is replaced by a Bloom line in the panel sanctuary card, and the Time pill only renders when the elapsed clock is actually shown.
- Controls sit in a fixed bottom tray with safe-area padding below md: the number pad on one row and Notes, Undo, Erase, Hint, Check, and New puzzle on a single action row. Opening the candidate pad grows the fixed tray upward as a bottom sheet over the lower board rows while notes are being edited; closing notes restores the full board. On md and up the tray is the right-side panel with the palette heading, the instructions card, and the sanctuary card.
- The game surface is edge-to-edge below md: the app-frame main has no side padding, and the board frame has zero padding on mobile. The selected tile shows a crisp dark-and-amber inset ring rather than a lifted, scaled tile with a blurred shadow (keyboard focus still uses an outline).
- Acceptance: at 390×844, with the shell title block gone, the whole board, the number pad, and Notes fit the first screen at scrollY 0 (asserted in the browser journey, including opening and closing an app-bar sheet with the game still mounted). At 390×664 the browser journey asserts the board's last cell ends above the tray's mode-toggle row (no cropped last row) and tiles of at least 32 px at 390 px wide. At 320 px wide there is no horizontal overflow. On desktop the browser journey asserts at 1440×900, 1280×720, and 900×700 (fresh profile, coach card visible) that the section spans the full width under the app bar with natural height, the board ends inside the section, the right panel fits within the viewport width, the HUD stats sit in the right-panel column above the number pad with no in-game Settings gear, the app-bar game menu opens Settings on desktop, pad buttons are at least 60 px wide, the pad sits beside the board with the stage hugging it, the whole board fits within and uses the available viewport height, and the side-panel difficulty pills switch between the 42- and 28-clue puzzles.

## Trial and verification status

The catalog route is `/play/sudoku`.

0.4.0 Night Garden evidence at the uncommitted working tree on base `95ebef8` (2026-12-09, local only; exact-head CI pending):

- `cargo test --locked --test cartridge_rules game_sudoku::` passed 6/6, including uniqueness per tier and transactional auto-prune. `cargo clippy --locked --all-targets -- -D warnings`, root `cargo fmt --check`, and per-file `rustfmt --edition 2024 --check` passed.
- `npm run games:test -- sudoku` passed the WASM contract (25,661 bytes), including the auto-prune/one-undo assertions. `npm run games:boundaries`, `npm run types:check`, `npm run check` (165 files), `npm run docs:check`, `node tools/verify-party-assets.mjs`, `npm run build`, and `npm run games:budget` passed; Sudoku incremental transfer measured 29,463 gzip bytes after the spectacle pass.
- `npm run games:verify -- sudoku` passed against a fresh local build and server at `http://127.0.0.1:8000` (release preflight, asset/WASM equality, canvas lifecycle probe reporting 0 observations for the DOM board, full solo journey, and the 390×844 storage-blocked mobile journey). The local run used Playwright 1.64.1 with cached Chromium; CI pins Playwright 1.56.1, so exact-head CI remains the authority.
- The browser journey covers the established flow (notes, undo, check/conflict, two-step teaching hint, completion, finished-checkpoint reload, replay, difficulty levels, malformed/obsolete checkpoint rejection, storage-blocked mobile) plus auto-prune with one-undo restore, ignited-cell state, Harmony increase, and Shift+digit vision toggle. The spectacle pass adds a garden-completion celebration assertion (filling garden 0 makes `sudoku-celebration` visible) and a Rush toggle assertion (countdown appears in Rush, hides in Restore). The mobile assertions check first-screen visibility at 390×844 (at scrollY 0 the last cell, digit 9, and the Notes button all end within the viewport height, and tiles are at least 32 px at 390 px wide), a 390×664 no-overlap assertion (the last cell ends above digit 9, i.e. above the fixed digit tray), and a 320 px tap journey (no horizontal overflow, tap a cell, tap its solution digit, the placement lands). These mobile assertions exist in the working-tree journey; exact-head CI still has to confirm them against the restructured mobile layout. Not browser-asserted: Dawn Rush countdown expiry/bonus/expire-to-calm flow, pointer hold-to-vision and sweep placement, unit-celebration banner text for rows/columns, sanctuary persistence across reload, and the board-cell size at 320 px. The victory screenshot shows the Garden Reading card and updated sanctuary totals.
- `npm run games:trial -- sudoku` produced a 378,909-byte single-file trial; `node tools/trial-smoke.mjs sudoku` played it to completion offline with no external requests. The staging deployment at `https://games.masyuk.com/play/sudoku` was restarted onto the new build and browser-checked live (board loads, garden celebration fires, no page errors).
- Screenshots observed locally: `browser-artifacts/sudoku-board.png`, `sudoku-in-progress.png`, `sudoku-victory.png`, `sudoku-mobile.png`.

Required gates before any completion claim:

- Native rule tests through the cartridge test target, including solution uniqueness, auto-prune with one-undo restore, hint budget, and checkpoint rejection in `rules.rs`.
- The WASM contract script at `games/sudoku/wasm.test.mjs`.
- `npm run games:boundaries`.
- `npm run games:verify -- sudoku` against a fresh local build and server.
- The offline trial through `npm run games:trial -- sudoku`. The trial must play the real puzzle with user-facing controls. It must cover a teaching hint, notes, check, completion, finished checkpoint reload, replay, difficulty change, and Malay copy. It must also cover the new flows. These are digit vision hold and sweep placement, technique classification and cascade scoring, auto-prune flash and one-undo restore, Dawn Rush garden bonus and calm finish, Garden Reading contents, sanctuary recording, and checkpoint version 3 rejection.
Remaining before a completion claim: exact-head CI at the submitted revision, including confirmation of the 390×844 first-screen, 390×664 no-overlap, and 320 px tap assertions against the restructured mobile layout, browser coverage for the Dawn Rush flow and pointer hold/sweep placement, and the human gates below. The harnesses now match the DOM interface (cell, pad, hint, filled/gardens, Harmony, night-stats elements; preferences version 2 has no graphics field); the earlier DOM-order bug the journey caught — garden-major button order scrambling board readback — is fixed by rendering cells in row-major order with per-cell garden gaps.

Physical device performance, screen reader usability, human difficulty and accessibility review, and engagement remain unverified. Do not claim production performance or human-tested fun from automation.

Development cutover: the version 3 checkpoint and version 2 preferences reject unknown fields and unsupported versions, with no conversion path. The browser regression must inject a valid earlier checkpoint and an extra-field checkpoint, and it must require fresh progress instead of resuming either one. That regression is part of the pending verification above.

Settings uses UI SDK Dialog; destructive reset uses UI SDK AlertDialog with explicit cancel/confirm, accessible description and focus containment. Game keyboard shortcuts are blocked while either modal is active. The pause and completed-puzzle region remain gameplay UI, not fake modal dialogs. Browser verification covers focus trapping and both Escape and explicit cancellation preserving the puzzle. No checkpoint format or rule changes.
