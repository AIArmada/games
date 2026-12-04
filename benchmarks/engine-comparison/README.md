# Engine comparison

A non-production, independently built pilot. Bevy 0.20.1 is evaluated first with WebGL2; WebGPU and Three.js are separate future candidates, not compatibility fallbacks.

The collect challenge has four fixed target locations, an arena, bounded movement and deterministic input-driven rules in rules.rs. Keep scene dimensions, camera, mesh counts, resolution and input sequence identical when implementing another renderer. The current pilot supports keyboard input; touch and production cartridge integration are not implemented.

Run the pure rules tests with rustc --edition=2024 --test rules.rs -o /tmp/engine-rules && /tmp/engine-rules from this directory. The Engine probe workflow resolves dependencies, builds the standalone crate to WebAssembly, creates version-matched wasm-bindgen bindings, runs a Chromium gameplay journey and uploads the lockfile, screenshots, byte sizes and browser timings. The exact successful dependency resolution from artifact 15859154254 is committed as bevy/Cargo.lock (519 packages, SHA-256 646e298ab6525f4ba8078d4de32c7a0318907c5c7908493dac8b673c1bb558d5). All builds use --locked. No engine is approved until physical devices and a comparable alternative are measured.

The verified optimization pipeline applies pinned Binaryen version 133 wasm-opt -Oz --strip-debug after wasm-bindgen and measures before/after gzip bytes. The same Chromium gameplay/restart test runs against optimized output. If the optimized bytes fail to shrink or actual gameplay breaks, the experiment fails. Size target is reported separately; it is not a fabricated passing performance gate.

Measure compressed transfer size, cold startup, frame times, resource cleanup, peak memory and developer iteration time. CI software-rendered results establish functionality, not mobile frame rates. Record browser version, hardware, network and resolution when comparing engines. Initial compressed transfer target is 5 MB, not a claim or an automatic rejection criterion.

Reference: https://bevy.org/examples/3d-rendering/3d-scene/ and https://docs.rs/crate/bevy/0.20.1/source/examples/README.md

Verified at 87e26c5, [run 47372914156](https://github.com/AIArmada/games/actions/runs/47372914156): raw 75,745,270 -> 20,212,108 bytes; gzip 10,460,747 -> 6,552,113 bytes (37.36% reduction), above 5 MB target. Chromium completion and restart passed; startup 919.5 ms, animation-frame median 133.3 ms, p95 150 ms on CI software GPU. Compare alternatives and physical devices before production.
