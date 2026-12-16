# Sudoku Prism: Three.js rendering and UX audit

Optional research for [Sudoku Prism](sudoku.md), not a platform-wide contract. The [Three.js guide](../engineering/threejs-games.md) and [competition policy](../product/competition-and-analytics.md) take precedence. These are implementation candidates, not approved gameplay changes or proof of performance.

## Evidence status

Source snapshot available for inspection: [PR #72 initial head](https://github.com/AIArmada/games/tree/6f4531a598b6453268ed09a6c51a9d7d989cdc0d) (documentation-only relative to its base; inspect `games/sudoku/scene.ts` and `Game.tsx`). The original audit did not record the exact measurement revision, raw traces, probe scripts, viewport/DPR, device/browser/GPU or repetition counts for all its figures. Treat static counts as estimates and reported probe numbers as unreplicated observations. Reproduce from a locked build before adopting budgets or claiming improvements: record source SHA, seed, quality, viewport/DPR, browser/GPU, all frame passes, texture estimates, warm/cold repetitions and raw results. See [verification](../engineering/verification.md) for the existing runner. Physical-device, screen-reader and human playtest evidence is still missing.

## Cartridge audit

### 1. Current shape

- `Game.tsx` owns React state, the WASM adapter, checkpoint, input and UI copy.
- `scene.ts` owns the Three.js renderer, board geometry, tile colors, canvas digit textures, selection/animation and projected hit areas.
- `rules.rs` owns puzzle generation, uniqueness, placement, notes, conflicts, hints, undo and completion.
- Measured / code-derived scene cost: **276 meshes, 275 visible draws, 45,942 triangles** (46,710 with the 96 celebration sparkles).
- Tiles are **243 meshes (81 under + 81 body + 81 digit)** and account for **88% of draws and 84% of triangles**.
- **174 material instances** and **82 textures** (~6.83 MiB GPU with mipmaps): 81 per-tile 128² canvases plus one contact-shadow texture.
- Per-change uploads: 1 normal move/note, up to ~20 on a conflict, up to 81 on first load/new puzzle/reset.
- Mobile estimates: at 320 px the tile body is ~18 px, hit target ~21 px, digit ~12.5 px, note ~3.9 px; at 390 px, ~23 / ~27 / ~16 / ~4.9 px.
- 405 WASM boundary calls per board read; the 1 Hz timer and save effect re-render the 81 buttons and synchronously write localStorage every second.

Draw-call ladder (code-derived baseline; targets are code-derived):

| State | Draw calls | Notes |
|---|---:|---|
| Today | 275 visible | 81 × 3 tile meshes + 33 set-dressing meshes |
| Stage 1: instanced bodies + underlays + plinths/gems | ≤120 | keeps 81 digit planes |
| Stage 2: shared glyph atlas + static merge | ~20–44 | depends on how much of the 33 set-dressing draws are merged |
| Transmission on all tiles | ~550 | full extra scene render; do not do this |
| Bloom | +~14 | full-screen passes; quality-gated |

### 2. What is already good

- Fixed orthographic camera keeps the nine gardens readable.
- Rust owns the rules and completion; browser state is untrusted.
- Projected DOM buttons expose the 3D board to keyboard, touch and screen readers.
- Render-on-demand scheduling with reduced-motion fallbacks.
- Bounded checkpoint and explicit teardown.

### 3. Forma probe (board base)

A throwaway `forma-3d` bake produced a shallow inlay tray: 12 meshes, 2,432 triangles, 27 KB GLB / 9.7 KB gzip. It looks more crafted than the stacked slabs, but:

- It saves ~6% of full-board triangles and ~4–5% of draw calls; the tiles/text dominate.
- It adds ~24.5 KB gzip for `GLTFLoader`, plus ~9.7 KB for the GLB (~34 KB total).
- A deep-well version was rejected because the wells sit below the tile support plane; the tiles would float.
- Forma's reported GPL-3.0-or-later tool licence requires review before adoption; generated output is not automatically GPL merely because a GPL tool produced it. Review actual output, linked runtime and asset provenance.

Verdict: a credible art-direction option, not a performance fix. Do not adopt it to solve frame time.

### 4. Rendering upgrade sequence

This is the rendering sub-sequence. The full player-first order, including mobile, feedback and completion fixes, is the player-visible backlog below.

Ordered by player-visible impact and by dependency: cheap global wins before expensive passes.

1. **Studio IBL + physically correct gold.** Add `RoomEnvironment` + `PMREMGenerator` before the first render; switch gold to `metalness: 1`, roughness ~0.22, linear gold albedo; keep jade/porcelain opaque with clearcoat. This is the biggest material upgrade and costs no per-frame draws.
2. **Instance the repeated board geometry.** Tile bodies + underlays: 275 → ~116; also instance the 18 plinth pieces and the 6 gems → ~95 draw calls while keeping 81 digit planes. Shared geometry/material, `setColorAt` for the pale jade/alternating plinth variation, a single overlay for selection/conflict highlight (per-instance emissive is not supported by `instanceColor`). Keep the existing projected hit areas; if raycasting, use `instanceId`. Set `frustumCulled = false` or compute a bounding sphere that includes the maximum lift.
3. **Replace 81 digit textures with a static glyph atlas + instanced quads.** ~95 → ~36–44 draw calls (or ≤20 if the 33 static set-dressing draws are also merged), ~5.3 MB → ~1.3 MB texture memory, if the value/note update path does not require repainting the whole atlas. Use the system font; no font download and no new dependency. If dynamic notes force an atlas repaint, keep per-cell textures for notes or split values/notes into separate layers. SDF/MSDF is not justified for a fixed orthographic camera.
4. **Fix the presentation details before adding effects.** Shadow texture sRGB; shadow offset away from the key; fixed underlay under lifting tiles; digit anisotropy capped at the renderer's supported maximum (test up to 8); add ~0.4 world units of vertical camera margin and widen the minimum half-width to ~6.1 so the outer ring and celebration rise do not clip; darken bad-state ink for contrast; re-check projected hit areas after the frustum change.
5. **Bloom chain + HDR completion pulse, quality-gated (optional).** `RenderPass → UnrealBloomPass → OutputPass`; threshold 1.0 and only the completion highlight above 1.0. Skip on low quality and older iOS; the composer adds ~14 full-screen draws and render-target memory. The conservative default is no post-processing.
6. **Crystal gems: transmission + dispersion, six gems only, quality-gated (optional).** `transmissionResolutionScale = 0.5`; never on the 81 tiles. The conservative default is opaque gems.
7. **Selection rim: Fresnel injection or a cheap `BackSide` outline.** One extra draw or one shared program; clearer than 1 px WebGL lines.
8. **Difficulty and hints.** The three tiers are clue counts; add technique-based rating and a teaching hint ladder (point → name/highlight → place), with 3×3 notes and auto-pruning.
9. **Accessibility and calm defaults.** Live-region coverage, colorblind-safe states, timer off by default, pause hides the board, independent sound/haptic toggles.
10. **Celebration camera fly-to (optional).** Only at completion, angle preserved, input disabled, hit areas recomputed, reduced-motion snap. Highest interaction risk; do it last.

Do not start with SDF text or transmission on all tiles. The first two steps (IBL, instancing) make every later effect cheaper and more legible.

### 5. Experience principles from the market

The market study found that the category's table stakes are notes, hint/check, undo, highlighting and a daily puzzle. The differentiator is teaching without punishing. For Sudoku Prism:

**Candidates to validate**
- 3×3 notes with automatic pruning and a one-tap hide; never a linear note row.
- A three-tier hint ladder: point at the unit/pattern → name and highlight the technique → place the digit with a short explanation. No time or coin penalty.
- Redundant conflict/error encoding: shape + colour + material, not hue alone. Default to conflict-only marking; make "wrong vs solution" an explicit opt-in.
- Timer off by default; optional time at end. Pause hides the board and quiets audio.
- A DOM 9×9 grid of accessible buttons over the canvas, with roving tabindex, arrow keys, digits, notes, undo and live-region announcements.
- Tap-to-lift a 3D cell, then tap the keypad; press-and-hold a keypad digit to write a note. No modal notes mode.
- Focus mode: dim impossible cells and let possible cells catch the light.
- Technique-based difficulty labels and a practice dojo, not clue counts alone.
- Consider a date-seeded local daily with an open archive; offline practice has no published scores. An optional server-validated competitive mode can be considered separately under the platform policy.
- Diegetic onboarding: one nearly complete board, one empty cell, one beam of light; then notes; then a hint. Micro-pulse per unit, a calm macro celebration at completion, with reduced-motion parity.

**Avoid**
- Mistake limits, lives, "Game Over" and monetised continues.
- Interstitial or rewarded ads, third-party ad tech, cross-app tracking, persistent internet.
- Punitive streaks, coercive social-proof copy and monetized progression. Coins, XP, achievements and tournaments are product decisions, not renderer constraints. Public leaderboards are approved platform direction; only independently validated eligible results can be published through shared infrastructure.
- Timer pressure, best-time shaming and hint time penalties.
- Linear-only notes and clue count as the sole difficulty signal.
- Free orbit that destroys row/column alignment; keep the fixed camera and use tap-to-lift for tactility.

The market study's strongest references are Good Sudoku (technique diagnosis), Apple News Sudoku (gentle hint ladder, optional timer, press-and-hold notes), Andoku 3 (technique-ordered tutorials), Enjoy Sudoku (input grammars and candidate styles), The Room (fixed-object tactility, progressive hints) and Monument Valley (wordless, serene composition). The clearest anti-pattern is Sudoku.com's lives/ads/"Second Chance"/social-proof funnel.

### 6. Player-visible backlog (audit-ranked)

The cartridge audit ranks by player-visible impact ÷ (effort × risk). Proposed order, subject to instrumentation, product review and measured results:

1. **Mobile first screen.** Remove the duplicate hero, move difficulty/graphics into a disclosure, replace three stat cards with a one-line HUD, make the board full-bleed, and put the 1–9 palette in a sticky tray. Fix the 21–27 px touch targets and 4–5 px note glyphs. Acceptance: board + palette visible at `scrollY = 0` on 390×844; targets ≥24 px at 320 and ≥30 px at 390; no horizontal overflow.
2. **Feedback semantics.** Fix the stale selected emissive; add a non-colour selected outline; differentiate conflict from checked-wrong with shape/icon; add hover and a polite live region; make states readable in grayscale. Acceptance: a grayscale screenshot distinguishes selected, conflict and wrong; one announcement per move/conflict.
3. **Completion moment.** Let the wave play, then show a compact summary with time, hints, gardens and a focusable "Discover another puzzle"; move focus into the card; add nine persistent garden markers; handle a reloaded finished checkpoint without re-celebrating. Acceptance: summary + replay visible on 390×844 without scrolling; card covers ≤15% of the board; Enter replays.
4. **Contact shadows + PMREM.** Add a soft contact shadow batch under the tiles (one draw, scale with lift) and a one-time procedural environment for gold/jade/gems. No real-time shadow map. Acceptance: +≤2 draws, PMREM ≤50 ms, ≤2 MiB, grounded board, gold/gem reflections, low quality can skip.
5. **Instancing phase 1.** Instance tile underlays/bodies, plinths/trims and gems; keep digit planes for now. Target ≤120 draws, ≤100 materials, visual parity, selection/lift works, `frustumCulled = false` or a lift-aware bounding sphere.
6. **Digit/note rendering + candidate pad.** Evaluate anisotropy up to 8 within the supported device maximum; build one runtime glyph atlas; add a 3×3 selected-cell candidate pad with ≥40 px note toggles and `aria-pressed`. Target ≤1.5 MiB digit texture memory, 0 per-move uploads, ≥10 px notes via the pad. SDF only if the atlas still fails screenshots.
7. **Onboarding + keyboard continuity.** Add a compact EN/MS first-run coach; return focus to the selected cell after palette/action clicks; focus the selected cell on keyboard-first load. Acceptance: one Tab from the controls reaches a cell; arrows/digits/notes/undo work after palette/hint/undo; no scroll jump.
8. **Garden separation + unit narrative.** Make the 3×3 boundaries readable at 320 px and in grayscale (wider inlay/channel or medallions), add persistent row/column completion cues, and make the copy agree on "filled" vs "correct". Acceptance: nine markers map 1:1; wrong-but-full garden does not claim correctness; ≤2 extra draws.
9. **Persistence and pacing.** Isolate the timer so it does not re-render 81 buttons; throttle saves to ~5 s + pagehide/visibility; persist quality/motion/sound/timer preferences; add pause; handle finished checkpoints; confirm destructive resets. Acceptance: ≤6 saves in 30 s idle; preferences survive reload; pause freezes the timer.
10. **Hint teaching + note hygiene.** Replace the silent fill with a ladder: point at the unit → name/highlight the technique → place with explanation. Add optional peer-note auto-prune with multi-cell undo. Acceptance: EN/MS explanation names the unit/technique; auto-prune restores all affected notes on one undo; WASM within the existing enforced cartridge budget.

Do not start with a renderer rewrite. The audit's sequence is: instrument, low-risk player wins, instancing, glyph atlas, narrative/hints, then optional daily/sound/2D fallback.

## Candidate tools and libraries

All package sizes and timings below are historical reported estimates or observations, not current verified measurements. Adopt means a candidate to validate in a separate implementation PR, not blanket dependency approval.

The default is **core Three.js plus small, local code**. A dependency must earn its bytes and survive the offline CSP.

### Candidates to validate

| Tool / technique | Licence | Cost | Why |
|---|---|---|---|
| Core Three.js `WebGLRenderer` + addons already in the package | MIT | already installed | No new dependency; 0.187.0 at the source snapshot |
| One static glyph atlas + `InstancedMesh` | own code + font licence | ~1 MiB atlas; 9–10 draws | Replaces 81 digit textures/draws, no worker |
| `RoomEnvironment` + `PMREMGenerator` | MIT (Three.js addon) | ~1–2 KB gzip; ~1–2 MiB GPU; one-time | Gives gold/jade/gems reflections without an HDRI |
| `renderer.compileAsync` + `initTexture` | core | zero bundle | Avoids first-render shader/texture hitch |
| One 512² lossless WebP digit atlas | own art / font licence | ~5.3 KB inline; ~1.33 MB VRAM | Replaces 81 canvases; no codec dependency |
| CSS vignette / static gradient backdrop | CSS / canvas | ~0 | Presentation polish without a post pipeline |

### Prototype (branch only, measure)

| Tool / technique | Licence | Cost / caveat |
|---|---|---|
| Troika `BatchedText` | MIT (check the exact version) | 1 draw for 81 digits + 729 notes, ~1 MiB SDF, ~246 ms cold; experimental/untyped; default blob worker blocked by trial CSP, use `useWorker:false` |
| `postprocessing` lean bloom/vignette | check package licence | ~16.6 KiB (18.4 with tone mapping) if bloom is truly required; adds render targets and full-screen passes |
| Core `TextGeometry` + `FontLoader` | MIT | For a few hero labels only, never 81 digits |
| Quality-gated transmission on 6 gems | core | One extra scene render while visible; `transmissionResolutionScale = 0.5`; skip on low quality |

### Avoid for this app

| Tool / technique | Why |
|---|---|
| GSAP / Anime.js / Theatre.js | 27 / 45 / 31 KiB for motion the game can hand-roll; no measured need |
| `camera-controls`, `maath` | The Sudoku camera is fixed; no orbit/controls requirement |
| `three-mesh-bvh` | No complex raycasting; projected DOM hit areas already work |
| R3F / drei / `three-stdlib` | The cartridge is a plain Three.js scene inside React; no second renderer abstraction |
| lygia | Noncommercial licence |
| threepipe | Ships a modified Three.js 0.168; version conflict |
| MSDF WebGPU / MSDF utils | WebGPU-only or overkill; fixed ortho camera removes the benefit |
| Draco / meshopt / KTX2 | Worker configurations may violate trial CSP; reported Sudoku probe overhead outweighed its small asset. Re-evaluate for larger assets with an actual offline build. |
| Forma WASM / GLB base | Tool licence requires review; output licensing depends on actual assets/code and provenance. Base is only ~8% of estimated draws. |
| TSL shader packs / Hero Effects | WebGPU-only or licence-complex; not drop-in for WebGLRenderer |
| Third-party HDRIs | Offline trial and startup budget; `RoomEnvironment` is enough |

### Dev-only

- Spector.js, Three.js DevTools and Needle Inspector for draw-call/frame inspection. Do not ship them in the cartridge.
- `renderer.info` is already enough for the first pass; add a private `scene.stats()` for Playwright assertions.

## Research references

Repository:

- [Cartridge contract](../games/cartridge.md)
- [Quick start](../games/quick-start.md)
- [Submission checklist](../games/submission.md)
- [Verification](../engineering/verification.md)
- [Engine comparison](../../benchmarks/engine-comparison/README.md)
- [Treasure Island](../games/treasure-island.md), [Skyline Sprint](../games/skyline-sprint.md), [Sudoku Prism](../games/sudoku.md)
- [develop-3d-game skill](../../.agents/skills/develop-3d-game/SKILL.md), [optimize-game](../../.agents/skills/optimize-game/SKILL.md), [test-game](../../.agents/skills/test-game/SKILL.md), [review-game](../../.agents/skills/review-game/SKILL.md)

External (verify version compatibility before use):

- [Three.js manual](https://threejs.org/manual/), [docs](https://threejs.org/docs/), [examples](https://threejs.org/examples/)
- [Three.js Resources guides](https://threejsresources.com/guides/) — lighting, materials, shadows, soft shadows, color management, instancing, post-processing, transparency, depth precision, deterministic animation, text, textures, performance, mobile performance, GLB size, extrude geometry, responsive canvas, UI/HUD, raycaster, camera
- [Mobile shadows: five options](https://threejsresources.com/blog/three-js-shadows-mobile), [why is my scene slow](https://threejsresources.com/blog/why-is-my-three-js-scene-slow), [camera animation](https://threejsresources.com/blog/three-js-camera-animation-gsap)
- [State of Three.js r187](https://threejsresources.com/state-of-threejs), [TSL guide](https://threejsresources.com/tsl), [WebGPU](https://threejsresources.com/webgpu)
- [Tool directory](https://threejsresources.com/tools), [free GLB optimizer](https://threejsresources.com/3d-tools/glb-optimizer), [physical materials (CC0)](https://threejsresources.com/tool/physically-based)
- [Terms](https://threejsresources.com/terms) — original guide code is copyrighted; reimplement patterns and cite the URL, do not paste code blocks into this repo
- [MDN WebGL best practices](https://developer.mozilla.org/en-US/docs/Web/API/WebGL_API/WebGL_best_practices)

Market and UX references used in the Sudoku case study:

- [NYT Sudoku help](https://help.nytimes.com/360011158491-New-York-Times-Games/30467696592148-Sudoku) — redundant error encoding, candidate mode, optional checking
- [Sudoku.com](https://sudoku.com/) and [Easybrain](https://easybrain.com/sudoku) — lives/"Second Chance"/ads anti-patterns
- [Good Sudoku press kit](https://www.playgoodsudoku.com/presskit/) — technique diagnosis and Focus Mode
- [Apple News Sudoku guide](https://support.apple.com/guide/iphone/solve-sudoku-puzzles-iph9b53d2906/ios) — gentle hint ladder, optional timer, press-and-hold notes
- [Enjoy Sudoku manual](http://www.enjoysudoku.com/manual.html) and [web play](http://www.enjoysudoku.com/webplay/) — technique levels, input grammars, candidate styles
- [Andoku 3](https://play.google.com/store/apps/details?id=com.andoku.three.gp) — technique-ordered tutorials
- [The Room UX analysis](https://uxmag.com/articles/player-centric-design-the-ux-of-the-room) — fixed object, zoom-to-inspect, progressive hints
- [Monument Valley](https://ustwogames.co.uk/our-games/monument-valley/) — wordless, serene composition
- [Accessible Sudoku](https://www.applevis.com/apps/ios/games/accessible-sudoku) — proof that a full VoiceOver 9×9 is feasible
- [Puzzmo daily challenge](https://blog.puzzmo.com/posts/2026/10/19/daily-challenge-release/) — streak recovery and the "streaks are unhealthy" discussion

