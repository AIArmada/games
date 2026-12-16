# Skyline Sprint — advanced 3D racing trial

G-05 trial requested independently of the multiplayer security and recovery work. Solo direct-play browser racing, designed as a short family-friendly 620 m time/rank challenge (55 active seconds). Three scripted rival trajectories compete on the same course; rivals are non-colliding to keep the challenge readable. Automatic acceleration, continuous lateral steering, braking and energy-limited boost. Six visible turquoise gates replenish energy when crossed in the correct lane; six orange barriers slow the player when crossed. Rank compares the player's progress/finish time to the three deterministic rival trajectories. No competitive online claim or account-backed record. Course curves and elevation are rendered relative to the authoritative longitudinal/lateral coordinates; steering is an arcade track-relative model, not a free-body vehicle physics simulator.

## Progressive scenery

Solo and local split use the standard WebGL2 delivery tier. The coastal track, traffic, gates and base city are available before play. From 10 m into a solo race, Standard and High import the harbour skyline. High also generates a 512 × 1024 window texture from original drawing code in a separate module. Low and split screen stay with the base city. Downgrading releases the texture. Failed downloads leave the race playable. Offline installation includes both chunks and the portable trial embeds them.

## Ownership and controls

- Manifest: solo and two-player local split screen, rust-wasm, webgl2 with Three.js, keyboard/touch/pointer, EN/MS.
- Rules: pure Rust fixed 60 Hz steps; finite input, capped frame delta, bounded lateral position, crossing tests, deterministic rivals, finish/timeout freeze. Rust/WASM exposes geometry-independent course events and state. JS cannot write an authoritative multiplayer score.
- Render: existing Three.js 0.187.0, procedural road strip with curves/elevation, instanced lane markings, rails, pylons, buildings, islands and lamps, coastal fog/lighting, three rival cars and original racer models, gates/barriers/checkered finish, perspective chase camera and boost effect. No third-party models, textures, sounds or external services. Original code and thumbnail SVG created for this repository. No added dependencies.
- Keyboard A/D or left/right; S/down brakes; Space/up boosts. Multi-pointer controls support simultaneous steering/boost, with release/cancel/blur handling. Explicit pause, visibility/blur pause, retry on WebGL loss, replay, adaptive pixel ratio with standard/low ceilings, reduced-motion boost camera behavior, responsive HUD and GPU resource disposal.
- Game trial route: /play/skyline-sprint through existing automatic catalog discovery. No public host has been provisioned.

## Verification

Run `npm run games:test -- skyline-sprint`, `cargo test --locked --test cartridge_rules game_skyline_sprint::`, frontend type/lint/build, then `node tools/browser-smoke.mjs skyline-sprint` on a built local portal. Native rules test gates/hazards, boost/brake, fixed-step frequency, bounds/invalid time, completion/rank and timeout; actual WASM test repeats authority and terminal/reset checks, 100 KiB cap. Chromium drives keyboard acceleration, first gate, boost, pause/resume, steering, finish, replay, actual CDP mobile touch, low graphics and navigation; screenshots are CI artifacts. Full CI required before merge. No production throughput, frame pacing, phone compatibility or fun claim without physical device/human verification.

The earlier measured same-scene engine comparison favored Three.js over Bevy for web transfer/startup/software rendering; this trial reuses the installed renderer for the distinct racing workload rather than adding another unqualified runtime. Evaluate future requirements and compare real device metrics before changing engines.

## Verified trial evidence

CI [47486161032](https://github.com/AIArmada/games/actions/runs/47486161032) passed both jobs at 37bf4e0c. Actual Chromium race, finishing, reset, pause/resume and CDP touch/mobile journey passed. WASM artifact 55,714 bytes. Shared lazy Three.js chunk 544.72 kB raw / 135.39 kB estimated gzip; network/device metrics remain open. PR #19 merged into main 09d1ca39. No public server deployment or real device certification.

Portable trial delivery is implemented in PR #22: build with `npm run games:trial -- skyline-sprint`, open `trial-artifacts/skyline-sprint.html` directly. Same cartridge/rules/graphics, embedded assets and script-hash CSP; no server or internet needed. Real offline Chromium finish, locale and replay passed at fc584b28 (Rust job 145575720126 of CI 47488515568); actual artifact [15919966228](https://github.com/AIArmada/games/actions/runs/47488515568/artifacts/15919966228) contains the verified 882,854-byte HTML and screenshot. Final CI 47490318454 passed at bea3f380, including offline play and complete dependency notices; PR #22 merged. Public hosting and real-device tests remain open.

The portable builder includes installed license/notice text for all npm packages in the actual bundled module graph, plus the Tailwind stylesheet package. Notices are embedded in the standalone HTML itself, and the offline test verifies React, React DOM, Scheduler, Three.js and Tailwind notices. Do not redistribute the earlier trial without the complete notices; build again from a verified revision.
