# Roadmap and work ledger

Status: VERIFIED = specified automated evidence at named revision; IMPLEMENTED = code exists, current checks pending; ACTIVE = ongoing; TODO = not implemented; BLOCKED = dependency/evidence needed. VERIFIED does not mean production-certified. Prioritize blockers and integration before scope expansion. IDs are stable; GitHub PRs/issues track execution. No arbitrary schedule promises.

| ID | Work | Status / dependency | Acceptance |
|---|---|---|---|
| F-01 | Laravel Rust portal, catalog, discovery | VERIFIED 2224537 main CI | Direct play, unknown game 404, no manual registry |
| F-02 | Fast Tap solo and Memory Match | VERIFIED 2224537 | Native/WASM/browser, replay, localized |
| F-03 | Private lobby, QR, host approval | VERIFIED 2224537 Chromium | Separate contexts, auth/closure, physical QR pending |
| F-04 | Fast Tap party | VERIFIED 2224537 Chromium | Server score, sequence/deadline, replay, shared results |
| EN-01 | Durable handbook, mechanical boundary checks, typed manifest | ACTIVE | PR #9 typed manifest and negative fixtures verified c58a5424; PR #10 browser import ownership gate verified 2de64ab2; merged |
| E-01 | Bevy isolated probe | VERIFIED 2224537; lockfile verified 29b8e2e | Rules/build/browser completion and metrics passed; not production engine approval |
| G-03 | Brain Battle solo | VERIFIED 2788221; merged into main 6005c5f | Native/WASM/TS/browser passed on combined revision |
| E-02 | Optimize Bevy and compare Three.js | VERIFIED 4ab64df; merged PR #3; device qualification pending | Same scene and shared rules passed; Three.js 431 KB estimated gzip vs Bevy 6.69 MB, 166 vs 941 ms local startup; device/quality/memory and production selection pending |
| M-01 | Credential/abuse hardening | ACTIVE; PR #4 merged, shared Redis and no-store verified; PR #13 pending-admission expiry verified 9cd86da and merged; PR #14 browser boundary and #15 scoped rate budgets verified/merged; PR #16 HttpOnly credential cutover verified 002080d8 and merged; PR #17 atomic Redis room authority verified 3d96c38 and merged; bounded browser cookie hygiene verified 25f7a327; merged; global admission quotas verified 49be954a; merged; atomic active-room capacity verified 460a4588; merged; selected-cookie ambiguity hardening verified eb51d100; merged | HttpOnly/rotation or reviewed design, CSP/no-store, origin/CSRF, rate limits, Redis concurrency tests |
| M-02 | Realtime room/event protocol | VERIFIED 8325fae; PR #6 merged and main CI passed; bounded scoring/process-crash recovery verified 651b42ca and merged; bounded client snapshot recovery verified e146dc55; merged; concurrent playlist load verified 9b81f02e; merged; Redis connectivity interruption verified 89688856; merged; opt-in sustained workload routine CI verified 7ee41012; sustained-load label run pending; production load/failover pending | Actual private WS, authorization/revocation/reconnect, bounded queue, load and browser tests; remove replaced transport |
| M-03 | Second party game + generic SDK | VERIFIED 4c072760; PR #7 merged; real browser switch, exact quiz score and private assets passed | Server-only trivia answers, multilingual IDs, round dispatch, two real consumers, no duplicate registry |
| G-04 | First production 3D cartridge | VERIFIED d7ca8e4; PR #8 merged, Chromium keyboard/touch passed; physical-device gates pending | Engine selected by measured evidence, touch/keyboard, lazy load/teardown, real devices, bilingual |
| EN-02 | Agent cartridge generator and harness discovery | VERIFIED 8ce1365; PR #12 merged; native/WASM/browser/factory gates passed | Scoped build/test/list/verify, new game without editing central registry, negative fixtures |
| I-01 | Global localization/content architecture | ACTIVE; version-pinned party content and mixed-language identity verified 07772442; merged | Separate locale/region, versioned content, reviewed Chinese/Tamil, pseudolocale/RTL |
| UX-01 | Party Director/playlists, accessible adaptive controllers | ACTIVE; automatic time-budgeted sessions, cumulative points and cancellation verified 456202c0; merged; host game selection, configurable breaks and five-minute sessions verified 13e01c82; merged; accessible round announcements verified 51cec4eb; merged; snapshot availability/online recovery verified 089d1f6e, combined CI pending | Session length/player constraints, seamless transitions, real user testing |
| D-01 | Family accounts/achievements/durable results | TODO | Privacy review, Postgres ownership/transactions, untrusted solo records isolated |
| G-05 | Expand catalog: Congkak, cooking, racing, drawing, puzzles | ACTIVE; Number Trail verified 8ce1365; Skyline Sprint verified 37bf4e0c; merged; offline trial verified bea3f380; merged; Sudoku Prism verified e3950cfb; merged; local resume verified 8d0cd8d0; merged | Each game independently meets cartridge gates |
| O-01 | Staging, release, observability, backups | BLOCKED on approved hosting target; issue #24 | Actual deployment, HTTPS, Redis/Postgres, rollback and restore verified |
| B-01 | Parent entitlements/payment/monetization | TODO D-01/O-01 | Server prices, signed idempotent webhook, legal review, no child targeting |
| Q-01 | Physical-device, human playtest, independent audit | TODO continuous | Low-end Android/iOS/desktop/TV reference matrix, accessibility, safety, performance |

Current immediate order: qualify sustained load/Redis failover; continue staging, independent safety and device qualification. Future priorities may be changed by user; update this ledger rather than silently changing scope.
