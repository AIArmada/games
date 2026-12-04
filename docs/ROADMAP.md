# Roadmap and work ledger

Status: VERIFIED = specified automated evidence at named revision; IMPLEMENTED = code exists, current checks pending; ACTIVE = ongoing; TODO = not implemented; BLOCKED = dependency/evidence needed. VERIFIED does not mean production-certified. Prioritize blockers and integration before scope expansion. IDs are stable; GitHub PRs/issues track execution. No arbitrary schedule promises.

| ID | Work | Status / dependency | Acceptance |
|---|---|---|---|
| F-01 | Laravel Rust portal, catalog, discovery | VERIFIED c314c79 main CI | Direct play, unknown game 404, no manual registry |
| F-02 | Fast Tap solo and Memory Match | VERIFIED c314c79 | Native/WASM/browser, replay, localized |
| F-03 | Private lobby, QR, host approval | VERIFIED c314c79 Chromium | Separate contexts, auth/closure, physical QR pending |
| F-04 | Fast Tap party | VERIFIED c314c79 Chromium | Server score, sequence/deadline, replay, shared results |
| EN-01 | Durable handbook, mechanical boundary checks, typed manifest | ACTIVE | Handbook and resume checkpoint committed; actual negative fixtures and ownership checks still TODO |
| E-01 | Bevy isolated probe | ACTIVE PR #1 | Rules/build passed; final movement test fix, full browser outcome/metrics, lockfile |
| G-03 | Brain Battle solo | ACTIVE PR #2 | Native/WASM/TS passed; formatter fixes and full browser verification |
| E-02 | Optimize Bevy and compare Three.js | TODO after E-01 | Same rules/assets scene, gzip and cold start, frame timing, devices, compare engine cost |
| M-01 | Credential/abuse hardening | TODO before public launch | HttpOnly/rotation or reviewed design, CSP/no-store, origin/CSRF, rate limits, Redis concurrency tests |
| M-02 | Realtime room/event protocol | TODO after M-01 design | Actual private WS, authorization/revocation/reconnect, bounded queue, load and browser tests; remove replaced transport |
| M-03 | Second party game + generic SDK | TODO after G-03/M-02 | Server-only trivia answers, multilingual IDs, round dispatch, two real consumers, no duplicate registry |
| G-04 | First production 3D cartridge | BLOCKED E-01/E-02 | Engine selected by measured evidence, touch/keyboard, lazy load/teardown, real devices, bilingual |
| EN-02 | Agent cartridge generator and harness discovery | TODO after two runtimes | Scoped build/test/list/verify, new game without editing central registry, negative fixtures |
| I-01 | Global localization/content architecture | TODO | Separate locale/region, versioned content, reviewed Chinese/Tamil, pseudolocale/RTL |
| UX-01 | Party Director/playlists, accessible adaptive controllers | TODO M-03 | Session length/player constraints, seamless transitions, real user testing |
| D-01 | Family accounts/achievements/durable results | TODO | Privacy review, Postgres ownership/transactions, untrusted solo records isolated |
| G-05 | Expand catalog: Congkak, cooking, racing, drawing, puzzles | TODO | Each game independently meets cartridge gates |
| O-01 | Staging, release, observability, backups | TODO | Actual deployment, HTTPS, Redis/Postgres, rollback and restore verified |
| B-01 | Parent entitlements/payment/monetization | TODO D-01/O-01 | Server prices, signed idempotent webhook, legal review, no child targeting |
| Q-01 | Physical-device, human playtest, independent audit | TODO continuous | Low-end Android/iOS/desktop/TV reference matrix, accessibility, safety, performance |

Current immediate order: fix E-01 final-target assertion and obtain evidence; G-03 fix formatting and verify; reconcile stacked PR #2 into foundation only with explicit merge authorization/integration; lock Bevy dependencies and compare optimized engine results; harden multiplayer before public deployment; advance second party game and first production 3D based on evidence. Do not treat prototype as shipped. Future priorities may be changed by user; update this ledger rather than silently changing scope.
