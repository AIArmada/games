---
name: design-game
description: Design original family-friendly games with meaningful interaction, clear progression and feasible scope.
---

Read [platform capability map](../../../docs/games/platform-capabilities.md), [product vision](../../../docs/product/vision.md), [cartridge contract](../../../docs/games/cartridge.md), [reimagine](../reimagine/SKILL.md) and quick start. Begin with a concise game brief: target audience and skill level; one-sentence fantasy/goal; primary action and decision; feedback; progression/difficulty; success/failure; expected session length; replay motivation; actual modes, player range and controls. Choose rules that work across supported devices, not merely a visual mockup. Evaluate the full capability map before narrowing the design: local and private hosted modes, realtime versus turn-based, shared displays, cooperative/team play, input/accessibility, persistence eligibility, rendering, offline and regional language needs. Explain the tradeoffs and missing shared services; design for player value, not technology for its own sake.

Make first meaningful action obvious. Teach through a short playable introduction or clear instructions; make cause/effect readable and recovery quick. Ensure challenge arises from decisions, timing or skill, not unexplained randomness. Use explicit seeded randomness when fairness/testability matters. Design difficulty progression with a beginner path and meaningful mastery; avoid manipulative retention, pay-to-win, fear/harassment, unreviewed child data collection or open chat. For party, distinguish host display from player controls and define fair server-visible events, reconnect and end-of-round scoring. Use mode-specific skill.

Specify EN/MS copy, culturally reviewed content, original/licensed art, non-color-only cues, keyboard/touch accessibility and visual/audio feedback. Define at least one complete real player journey and failure/replay cases before coding. Identify measurable constraints (initial asset budget, device/renderer requirements, timing, input) and assess whether existing contracts suffice. Do not claim fun until observed human playtest: record confusion, completion, difficulty and replay feedback, iterate, and distinguish real observation from proposed design. Use create-game and submission checklist.

## Prove the central action

Describe what a beginner notices, what they can try immediately and what an experienced player could do better. Sketch a safe first encounter, a second that changes one constraint and a final choice that rewards mastery. Name a concrete reason to replay, such as discovering a shortcut or improving a risky landing.

Design the response to a correct action, a near miss and a mistake. Specify the visual cue, sound, motion, timing and next available input for each. Give the game a visual identity through shape, material, light and motion. Check the scene at phone size before adding detail. Follow the [playtest guide](../../../docs/games/playtesting.md) for a playable round and an observed revision.
