# Engine comparison

A non-production, independently built pilot. Bevy 0.20.1 is evaluated first with WebGL2; WebGPU and Three.js are separate future candidates, not compatibility fallbacks.

The collect challenge has four fixed target locations, an arena, bounded movement and deterministic input-driven rules in rules.rs. Keep scene dimensions, camera, mesh counts, resolution and input sequence identical when implementing another renderer. The current pilot supports keyboard input; touch and production cartridge integration are not implemented.

Run the pure rules tests with rustc --edition=2024 --test rules.rs -o /tmp/engine-rules && /tmp/engine-rules from this directory. The Engine probe workflow resolves dependencies, builds the standalone crate to WebAssembly, creates version-matched wasm-bindgen bindings, runs a Chromium gameplay journey and uploads the lockfile, screenshots, byte sizes and browser timings. The initial lockfile must be reviewed and committed after CI generates it; subsequent builds must use --locked. No engine is approved until physical devices and a comparable alternative are measured.

Measure compressed transfer size, cold startup, frame times, resource cleanup, peak memory and developer iteration time. CI software-rendered results establish functionality, not mobile frame rates. Record browser version, hardware, network and resolution when comparing engines. Initial compressed transfer target is 5 MB, not a claim or an automatic rejection criterion.

Reference: https://bevy.org/examples/3d-rendering/3d-scene/ and https://docs.rs/crate/bevy/0.20.1/source/examples/README.md
