---
name: reimagine
description: Invent games from first principles or radically reimagine existing games by breaking genre conventions across mechanics, space, scoring, timing, missions, rivalry and sensory craft.
---

Read [platform capability map](../../../docs/games/platform-capabilities.md), [product vision](../../../docs/product/vision.md), [cartridge contract](../../../docs/games/cartridge.md) and [design-game](../design-game/SKILL.md). Use this skill before locking a concept so the game is genuinely original rather than a textbook clone or surface reskin.

## 1. Choose a creative path

1. **From nothing to existence (first-principles invention)**: Do not start from a genre label or copy a reference cartridge's loop. Start from zero: an atomic physical, mental or social tension (rhythm, balance, prediction, spatial folding, momentum, bluffing, cooperation or discovery), one tactile core verb, and a vivid world metaphor. Derive the rules, space, win/loss conditions and progression directly from that core. Ask provocative first-principles questions before sketching UI: *What if time only advances when you act? What if the space folds, rotates or phases between layers? What if scoring rewards audacity, chaincraft or harmony instead of raw survival? What if every move reshapes the board for your rival?*
2. **Breaking the status quo (reimagining an existing game)**: When building on a classic or an existing cartridge under `games/<slug>`, list the default assumptions players expect (flat grid, linear score, static clock, passive turns, predictable difficulty curve, plain board UI) and deliberately overturn at least two load-bearing assumptions while keeping the core promise immediately legible. Under the repository cutover rule, reimagining an existing cartridge replaces the canonical implementation cleanly—no legacy mode toggles, compatibility shims or leftover assets—and bumps the cartridge version.

## 2. Twist across creative axes

Combine twists across multiple axes rather than stopping at a visual reskin:

- **Theme, world and characters**: Original silhouettes, living stages that evolve with progress, and fresh cultural or global inspirations without stereotypes or protected IP.
- **Shape, form and dimensionality**: Non-rectangular or shifting topologies, layered 2D, sculptural or spatial 3D (`renderer: "webgl2"`), or 4D-style mechanics (time-layer projections, parallel phase states, hyper-slices or echoes of past moves) expressed cleanly within supported renderers.
- **Scoring, timing and pacing**: Cascade or combo chains, technique bonuses, risk-reward banking, dynamic clocks, tempo shifts, time dilation, rush phases or escalating pressure curves.
- **Missions, mutators and progression**: Dynamic mid-run objectives, rule-bending round modifiers, environmental hazards or adaptive stage shifts that make every replay feel distinct.
- **Rivalry and social dynamics**: Asymmetric roles, indirect chain pressure, rival ghosts, cooperative synergy, team twists, or shared-screen host spectacle paired with private phone-controller decisions in party mode.
- **Graphics, animation, color and sound**: Bespoke color worlds, expressive motion and impact feedback, and reactive procedural WebAudio or original trimmed audio.

## 3. Anti-cliché check

Before committing to a design, reject these defaults unless a specific twist justifies them:

- Surface-only reskins where the underlying rules, pacing and scoring are identical to a textbook clone.
- Static, lifeless arenas that never react to momentum, streaks, danger or nearing completion.
- Flat, one-dimensional scoring (`+1` per action) with no skill expression, combo tension or style identity.
- Unchanging round pacing with no mid-run shift, escalation, mission or twist.
- Generic wireframe/cardboard UI or silent feedback where bespoke typography, color shifts, motion and reactive WebAudio can make every action tactile.

## 4. Coherence filter and Reimagination Pitch

Creative freedom is not gimmickry. Every twist must sharpen player decisions, emotional contrast or replay motivation, and remain understandable within seconds on first play. Reject decorative noise that harms mobile ergonomics, frame pacing or input precision. Record this concise **Reimagination Pitch** in the design brief and PR before coding:

- **Origin path**: First-principles invention OR reimagination of `<classic or existing slug>`.
- **Status quo broken**: 2–3 specific conventions overturned (or the atomic first-principle tension invented from zero).
- **Signature twists**: 2–4 concrete twists spanning mechanics, form/space, pacing/missions/rivalry and sensory craft.
- **First-10-seconds hook**: What the player sees, feels and understands on their very first action.
- **Why it deepens play**: How each twist creates better decisions, tension or replay value rather than novelty clutter.
- **Capability map fit**: Exact modes, renderer (`dom | webgl2`), authority model and any shared gap.

## 5. Non-negotiable platform boundaries

Creative freedom operates strictly inside the platform's engineering and safety contracts: pure deterministic Rust rules (`rules.rs` / server-authoritative `party.rs`), verified manifest capabilities (`dom | webgl2`, no invented enums or unreviewed dependencies without a coordinated platform PR), the smallest applicable delivery tier from the cartridge contract (startup/total gzip MiB per mode), original or licensed assets with provenance via [create-game-assets](../create-game-assets/SKILL.md), family-friendly safety, EN/MS copy, keyboard/touch parity, non-color/sound-only cues and reduced-motion fallbacks. Hand off into [design-game](../design-game/SKILL.md) and [create-game](../create-game/SKILL.md) to formalize rules, verification and evidence; never claim fun until observed human playtest.
