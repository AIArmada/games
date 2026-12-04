# Current handover — resume here

Repository [AIArmada/games](https://github.com/AIArmada/games). Working name Playroom. Checkpoint records observed revisions before this integration commit. Fetch live heads, PRs and CI; do not assume this snapshot is current. Read [handbook index](README.md), [roadmap](ROADMAP.md) and [AGENTS](../AGENTS.md).

## Integration

- [PR #1](https://github.com/AIArmada/games/pull/1) merged into main with user authorization at 0651daeb81e3cf16fa36e5aa021de92cc6bc3914. Verified head 22245372f29a15130e90e60ed35f327c0e76adf3.
- [PR #2](https://github.com/AIArmada/games/pull/2) retargeted to main; previous verified head e6437af91fedc5ed1e0a86bc1352a748ec486952. This integration incorporates main as a second parent and preserves both the foundation handbook and the twelve trivia-specific files. Combined CI must pass before merging. Check live PR status. User authorized integration of these two PRs; no blanket future merge authorization.

- [PR #3](https://github.com/AIArmada/games/pull/3) verified permanent lock at 29b8e2e0657a5db348d0010814866361a1bb440a: [main CI 47374882928](https://github.com/AIArmada/games/actions/runs/47374882928) and [engine CI 47374883378](https://github.com/AIArmada/games/actions/runs/47374883378) green. Same optimized size 6,552,113 gzip bytes; startup 992.7 ms, software GPU median 183.4 ms, p95 200.1 ms, demonstrating timing variability. This follow-up adds Three.js 0.187.0 comparison on same runner, exact Rust rules, actual browser journey, total payload estimates and screenshots. Comparison run 47376683238: shared WASM tests and Bevy journey passed, Three.js startup failed. Artifact 15861019008 HTTP log proves missing /node_modules/three/build/three.module.min.js (404). Main CI 47376683300 Rust passed; one browser.mjs formatting hunk failed. Corrected by resolving the installed package entrypoint at build time, adding request failure diagnostics and applying exact formatter hunk. New CI pending; do not merge without authorization.

## Evidence

- Foundation [CI 47369870533](https://github.com/AIArmada/games/actions/runs/47369870533) and [Bevy 47369870494](https://github.com/AIArmada/games/actions/runs/47369870494) passed on 2224537. Portal, two solo games, private lobby, QR and host/phone gameplay verified in Chromium. Bevy playable benchmark completed and restarted; startup 837.2 ms on CI, animation-frame median 133.4 ms, p95 166.7 ms; software GPU, not mobile/desktop device certification. WASM gzip 10,460,747 bytes (above target), raw 75,745,270. See decisions.
- Trivia [CI 47369984911](https://github.com/AIArmada/games/actions/runs/47369984911) passed on e6437af, including actual browser journey, native/WASM and frontend. Combined revision passed and merged.
- Handbook link audit: 34 relative links, zero missing at 2224537. Physical device, human playtest, independent security review and production deployment remain pending.

- Optimization [run 47372914156](https://github.com/AIArmada/games/actions/runs/47372914156) passed: raw 75,745,270 -> 20,212,108 bytes, gzip 10,460,747 -> 6,552,113 (37.36% reduction). Startup 919.5 ms, software-GPU frame median 133.3 ms, p95 150 ms. Gameplay and replay passed. Target 5 MB not met. Main [CI 47372914163](https://github.com/AIArmada/games/actions/runs/47372914163) passed at same SHA.

## Resume order

1. Review measured comparison and get authorization to integrate verified PRs; sync PR #3 with accepted baseline before merge. No engine mandated universally.
2. Three.js is the preferred first production 3D candidate based on this measured browser workload; retain shared Rust rules. Qualify physical devices and touch before release; evaluate Bevy where workload/ECS value justifies its larger runtime. No production certification.
3. M-01 credential/abuse hardening and Redis concurrency evidence, then M-02 realtime transport using installed version-matched Laravel Rust docs. Remove replaced gameplay transport cleanly. No server-trusted browser scores.
4. M-03 second party game and dispatch after real second consumer; G-04 production 3D only with measured engine/device evidence. Continue remaining roadmap items.

No WebSocket gameplay, production credential redesign, durable results, family accounts, billing, broad locale support or deployment yet. Follow repository rules: no legacy/shims/dead code; avoid unneeded CI cancellations; update handover with actual evidence. No private conversation required.
