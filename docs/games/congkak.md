# Congkak

Traditional Malaysian two-player seed-sowing mancala game, implemented as an
independent cartridge (`games/congkak/`, slug `congkak`, version `0.1.0`).
Evidence for this cartridge is recorded in its pull request; this guide is the
durable design and contract record. Related issues: #60 (independent agent
onboarding) and #132.

## Brief

- Fantasy/goal: out-sow your opponent and finish with more seeds in your
  store (rumah) than they have in theirs.
- Signature action: pick up all seeds from one of your pits and sow them one
  by one around the carved board. A relay chain — your last seed landing in a
  pit that already holds seeds, so you pick those up and keep sowing — is the
  moment the game teaches itself.
- Session: one game is a single race to empty one side of the board
  (typically a few dozen moves). Replay is a fresh board.
- Audience: families and first-time players. No account, no timer, no score
  submission; every result is practice-only.
- Human playtest: pending. No observation is claimed until a person has
  played a cold-start round; automated journeys are not a fun verdict.

## Rules (implemented variant)

The board has two rows of seven pits plus one store per player (16
positions). Each pit starts with seven seeds (98 total). Player 1 moves
first.

1. On your turn, choose one of your non-empty pits. Pick up all its seeds and
   sow them one by one into succeeding pits anticlockwise (increasing ring
   index), skipping your opponent's store. Your own store receives seeds
   like any other pit.
2. Relay: if your last seed lands in a pit that already contained seeds,
   pick all of them up and keep sowing within the same move.
3. Extra turn: if your last seed lands in your own store, sow again.
4. Capture: if your last seed lands in an empty pit on your side and the
   opposite pit holds seeds, capture the last seed plus the opposite seeds
   into your store. If the opposite pit is empty, the seed simply stays.
5. End: when either side's seven pits are all empty after a move, the game
   ends immediately (an earned extra turn does not continue it). Remaining
   seeds on each side are swept into their owner's store. More seeds in the
   store wins; equal stores draw.

Regional variants differ (seed counts, relay and capture details). This
cartridge implements the variant above, stated in the in-game instructions,
with no hidden rules. Rules live in `games/congkak/rules.ts` as pure,
deterministic functions (`createGame`, `legalMoves`, `applyMove`,
`bestMove`) with no networking, timers or randomness.

## Modes and controls

| Mode | Players | Opponent | Runtime |
|---|---|---|---|
| `solo` | 1 | Computer (player 2), deterministic depth-4 alpha-beta search over the same pure rules | TypeScript / DOM |
| `local-turns` | 2 (same device) | Another person sharing the board; turn passes after each completed move unless an extra turn is earned | TypeScript / DOM |

- Input: pointer, touch and keyboard. Every pit is a real button with a
  localized label naming owner, pit number and seed count; disabled pits
  (opponent's, empty, or during the computer's turn) cannot be activated.
  Keyboard focus is visible; seed counts are text, never colour-only.
- Feedback is textual and visual: the last move is narrated (sowed from,
  relays, captures, store landing), the source and landing pits are ringed,
  and stores always show their counts. Play is fully understandable muted
  and with reduced motion (moves apply immediately; there is no animation
  loop to pause).
- Responsive layout: below the `sm` breakpoint the stores become a compact
  bar above the pits and each row of seven pits wraps four-plus-three, so
  every pit keeps a touch target of at least 44px at 320px wide and stays
  visible without horizontal scrolling; instructions start collapsed on
  small screens. The fixed mobile shell clips its `main` region, so the
  cartridge's own stylesheet (`board.css`, scoped with
  `main:has(> [data-congkak-board])`, inert when the board is unmounted)
  lets that region scroll on small screens instead — no shared layout
  change and no effect on other games. Pit order and labels are unchanged.
- `New game` resets instantly at any point, including during the computer's
  pending move (its timer is cleared on state change/unmount). There is no
  pause because there is no clock; a turn-based board needs none.

## Capability selection

Per [platform capabilities](platform-capabilities.md):

| Capability | Decision | Reason / evidence |
|---|---|---|
| Solo direct play | Used | One-player game against the built-in computer; no account. `browser.test.mjs` plays a full game to a result and replay. |
| Local same-device turns | Used | Traditional pass-and-play on one shared board; `local.test.mjs` plays a full two-player game. |
| Private hosted party (Reverb/Redis rooms) | Excluded | A two-player board game is complete on one device; adding server authority would need a shared-platform party contract for turn-based mancala that no current consumer requires. No duplicate room code was written. |
| Rust/WASM rules | Excluded | Device-only cartridge: TypeScript rules are the canonical runtime (`tools/cartridges.mjs` contract), tested directly in `rules.test.mjs`. No party mode exists to force Rust. |
| Persistence (PostgreSQL/Redis) | Excluded | Practice-only local results; no durable player records (gated by #58). Nothing is written anywhere. |
| Accounts/auth, leaderboards, analytics | Excluded | Blocked product features (#58/#61/#62); direct play needs none of them. |
| Renderer | DOM | Semantic buttons and text counts; no canvas/WebGL benefit for a board. Delivery tier defaults to lightweight. |
| Offline installation | Not claimed | The portal's generic offline library may cache the public assets, but no offline-specific journey was implemented or verified for this cartridge. |
| EN/MS i18n | Used | Manifest translations plus full in-game EN/MS copy (instructions, labels, narration, results). |

No shared-contract gap was needed: the existing `typescript` runtime with
`solo` + `local-turns` modes covers this game. The cartridge was authored
directly against the factory contract (`tools/cartridges.mjs`,
`tools/mode-contract.mjs`, `docs/games/cartridge.md`); see the PR for why the
local generator was not run under this assignment's scope.

## Assets and provenance

All assets are original and created for this cartridge: `thumbnail.svg` is
hand-authored SVG (wooden board, pits, stores, two-tone seeds); the board
itself is CSS/DOM with generated seed dots. No third-party art, fonts,
audio, trackers or external requests. No licence notices are required
beyond the repository licence.

## Verification

Runtime-specific tests are shipped as source and run in CI:

- `rules.test.mjs` — initial position, illegal-move rejection, store landing
  and extra turn, opponent-store skip, relay-then-capture, empty-opposite
  capture, end-of-game sweep (win and draw), seed conservation, deterministic
  `bestMove`, and consistent board validation (16 non-negative integer counts
  totalling at most 98 with a valid turn; inconsistent states have no legal
  moves and reject moves, while valid states always yield a move).
- `browser.test.mjs` (solo) — keyboard Enter for the first move, pointer
  clicks thereafter, a full game against the computer to a verified result
  (stores sum to 98 and match the announced winner), replay reset, EN→MS
  switch with a 390px no-overflow check and screenshot.
- `local.test.mjs` (local-turns) — asserts the declared mode, alternates
  real clicks for both players through the shared board to a verified
  result, and checks `New game` reset.

Exact CI runs, head SHA and any blockers are recorded in the PR description
and updated there as verification progresses. Human playtesting, physical
devices and accessibility review by people remain separate pending gates.
