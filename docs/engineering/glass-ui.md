# Rust Glass-derived liquid material UI (UI-01A)

UI-01A is a source-only visual redesign of the non-gameplay portal surfaces: the catalog hero, portal shell and app bar, mode selector, login and account pages, account controls, error page, offline library, and portable trial shell. It does not change game rules, cartridge rendering, party authority, routing, localization copy, accessible names, or test identifiers. Phase B (party lobby and AppSheet interiors) is separate and follows the overlapping resumable-turns and modal-input work.

## Upstream source and license

The optical reference is [MasterKPG/rust-glass](https://github.com/MasterKPG/rust-glass) at exact source `92ca11a5902f4804cac4dda4d287b0f44c18914d`, version 0.4.0: `crates/rust-glass/src/gpu/glass.wgsl` for the quarter-circle bevel and lens displacement, and the `CLEAR` preset in `crates/rust-glass/src/material.rs` (inner amount 24, inner depth 18, outer amount 4, outer depth 4, dispersion 0.2). No Rust crate, WebGPU/wgpu context, WASM module, or native renderer is a dependency of this web UI. The browser surfaces use ordinary CSS backgrounds, borders, shadows, and bounded `backdrop-filter` enhancement; CSS never claims shader refraction of arbitrary page content.

The small mathematical adaptation in `GlassHeroArt.tsx` is original code written for this repository from the upstream bevel and lens formulas. The full upstream MIT notice is shipped verbatim in `resources/js/features/games/glass-optics-license.txt`, imported as raw text, and embedded in the SVG `<metadata>` element so it survives release distribution:

> MIT License
>
> Copyright (c) 2026 Mohammad Amara
>
> Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## Optical artwork (known-scene vector approximation)

`resources/js/features/games/GlassHeroArt.tsx` is a static, `aria-hidden`, non-interactive SVG (`viewBox` 480×300) mounted only on the hosted catalog home, beside the hero text and never underneath it. Module-level constants compute every path once, deterministically, with no random values, browser globals, timers, canvas, or animation; the component only adds SSR-safe `useId` identifiers for its gradient and clip.

- Backdrop: eight flowing ribbons sampled every 4 px across the artwork width, rendered unchanged.
- Lens: one ellipse. For each backdrop sample inside or near the lens, radial depth and the outward ellipse normal are computed with finite center handling. Depth follows the upstream normalized form `B(t) = 1 - sqrt(max(1 - (1 - clamp(t, 0, 1))², 0))`, and displacement along the outward normal is `outerAmount·B(depth/outerDepth) − innerAmount·B(depth/innerDepth)` with the CLEAR amounts and depths scaled coherently by 1.2 to the artwork size. Each channel (hue −1, 0, +1 for blue, green, red) multiplies the displacement by `1 + dispersion·hue` with dispersion 0.2.
- Mapping: screen points are a single bounded fixed-point step from the backdrop sample, `p = q − n·displacement(depth(q))`, split into runs inside the lens and clipped to it. This is an approximate inverse for this known decorative scene only — the shader's screen-to-backdrop mapping folds near the rim, so a vertex-displaced vector path cannot reproduce arbitrary full-scene refraction. Displaced red and blue copies are drawn at low opacity with multiply blending over the green-channel ribbon color, so separation reads as restrained chromatic fringing at the rim rather than unrelated rainbow overlays. A translucent lens fill, gradient rim, and directional specular arcs complete the layer stack.

Displaced paths carry `data-glass-displaced`, `data-glass-ribbon`, and `data-glass-channel` attributes, and backdrop paths carry `data-glass-backdrop`, so browser qualification can prove the SVG exists, its path data is finite, and displaced data differs from the backdrop.

## Material CSS

`resources/css/app.css` defines the shared system in `@layer components` with `@theme` color tokens (ink teal `#102d32`, action teal `#0b6259`, mint, sky, lavender, pearl). Every glass surface has a solid-color baseline so text stays readable without transparency support; specular inset highlights, fine borders, a restrained chromatic rim on the hero artwork, and colored teal shadows provide the liquid material cues.

| Class | Use |
|---|---|
| `glass-shell` | Pearlescent ambient shell background (warm white with subtle mint, sky, and lavender radial light; no fixed attachment, no whole-page blur) |
| `glass-surface` | Bounded panels and the floating portal header |
| `glass-surface-thick` | Login, account, error, and trial title panels (more opaque, deeper shadow) |
| `glass-action-primary` / `glass-action-secondary` | Capsule actions with hover, disabled, and `focus-visible` states |
| `glass-appbar` | Dark tinted fixed toolbar; the existing 52 px mobile / 56 px desktop heights are unchanged |
| `glass-choice` | Mode selector buttons; `aria-pressed` shows a filled primary state at a minimum 44 px height |
| `glass-card` | Catalog and offline cards: near-opaque tinted surface, stable sizing, shadow-only hover (no movement, no backdrop blur on every card) |
| `glass-hero` | Hero panel whose grid template lives in CSS: one `minmax(0, 1fr)` column below 900 px (text above artwork, fluid `clamp(2.5rem, 6vw, 4.5rem)` headline), two `minmax(0, …)` columns at and above 900 px. The forced-colors and reduced-transparency rules restore the single column when the decorative art is hidden |
| `glass-brand` / `glass-brand-tile` | Brand links and the gradient logo tile |

`backdrop-filter` enhancement is applied only inside `@supports` and only to bounded surfaces: `glass-surface`, `glass-surface-thick`, and the small `glass-appbar`. Catalog cards, hero, actions, and choices intentionally receive no blur. There are no keyframe animations, global selectors, or game-canvas treatments.

Accessibility fallbacks are part of the same stylesheet: `prefers-reduced-motion` removes the glass transitions and transforms; `prefers-reduced-transparency` restores opaque solid surfaces with no backdrop blur and hides the decorative hero art; `forced-colors: active` switches to system colors (Canvas/ButtonFace/Highlight), removes shadows and blur, and keeps a visible Highlight focus outline. Decorative art is always `aria-hidden` and never sits under text.

## Qualification (CI only)

No local tests, builds, or installs are used for this change; evidence comes from GitHub CI at the exact pushed revision through the existing entrypoints:

- `tools/device-capabilities.mjs` (invoked by `tools/browser-smoke.mjs`): in the existing no-WebGL context, before opening Fast Tap, it checks the catalog at 360, 641, 768, 1024, and 1280 px — hero and artwork geometry (stacked below 900 px, side-by-side at and above it, never overlapping), heading `scrollWidth` within its column, header presence, document `scrollWidth` within the viewport (+1 px tolerance), finite and displaced path data, the shipped MIT metadata, no decorative canvas, the offline-library link, and keyboard skip-link focus. Screenshots are written to the existing `BROWSER_ARTIFACTS` directory as `glass-catalog-<width>.png` for each width, preserving the `glass-catalog-360.png` and `glass-catalog-1280.png` evidence. At 360 px the guest portal header must fit a compact two-row layout (≤160 px tall, brand/party then account/locale in DOM order, with the language label visually hidden but still named) in both the English catalog and a separate Malay catalog context that is closed before the original capability checks continue on the restored English page and viewport. Below `sm` the header is an explicit two-column `minmax(0, 1fr)` grid (full-width party and sign-in cells, a `min-w-0` locale select that cannot force the column wide for the longest option), switching to the familiar flex row at `sm` and above. It then emulates reduced motion and forced colors with Playwright `emulateMedia`, asserts no backdrop blur, no decorative art, a restored single hero column, and no transitions, and restores the media afterwards. `prefers-reduced-transparency` has CSS support but no emulation claim is made. Existing no-WebGL and no-WASM rejection assertions are unchanged.
- `tools/offline-smoke.mjs`: asserts the shared `glass-shell` class and responsive no-horizontal-scroll shell at the existing before-game checkpoints, including after the offline reload. Service-worker scope, install/remove behavior, and the no-external-requests checks are unchanged.
- `tools/trial-smoke.mjs`: asserts the shared `glass-shell`, a single shell root, and responsive shell width at the existing before-game checkpoint. Portable no-network and third-party-notice checks are unchanged.

Physical-device rendering, human visual review, and any native adoption of the upstream crate remain separate gates.
