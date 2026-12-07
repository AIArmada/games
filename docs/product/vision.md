# Product vision and requirements

## Objective

A global, family-friendly game portal that begins in Malaysia but is international from its first design. Anyone can open the website and play directly without downloading an app, making an account, owning a TV, or using another device. Shared-screen parties are an additional first-class mode, not a prerequisite. Build a reusable game factory capable of hundreds of distinctive, polished games, not a collection of incompatible mini-sites.

Playroom is a placeholder brand. Brand, domain, visual identity, pricing and commercial launch dates are not approved. Use original characters, environments, sound and licensed assets. No copying protected game art, branded characters or proprietary question banks.

## Audiences and experiences

Families with children, friends, couples, school groups and event organizers; design for mixed ages and skill levels. Keyboard, mouse and touch first; gamepad, TV, tablet and accessible alternate controls as supported. Low-end Android and iOS Safari matter as much as desktop. Screen size, input, performance, network and device capabilities are independent.

Modes (per cartridge, no unsupported claims): solo/practice/time trial, AI opponents, shared-device local, private online on separate devices, TV/host screen with smartphone controllers, party playlists and event/tournament mode. Direct play must not require a network connection to an authoritative game server for purely local rules; offline/PWA installation is a separate browser-only feature. Private join via QR or four-letter code, verify pairing with host, approve/lock/remove/close. Host is initially a spectator/director; later games may support host participation explicitly.

Proposed features: Party Director assembles a session from player count, age range, session time, mood and game compatibility; a 15-minute family tournament; seamless rounds, game voting, family trophy room, co-op, child-friendly difficulty/handicap, custom quiz studio, optional family/parent account, accessible instructions and reconnect. No open stranger matchmaking, open text chat, public child profiles, behavioral ads aimed at children or pay-to-win. Public competitive leaderboards and aggregate first-party analytics (country, device, optional age/gender demographics) are approved product directions; activation depends on the [competition and analytics policy](competition-and-analytics.md). Parent-facing contextual offers only after safety/legal review.

## Native gameplay and display capability requirement

Owner direction, 2026-12-06: the shared platform must provide the full range of gameplay and screen configurations from initial release, with actual verified consumers before advertising support. These are launch scope, not claims that all are implemented. Each cartridge declares only its actual supported combinations. Direct play and no-account private sessions remain fundamental.

- Solo practice and time trials, AI opponents, offline play; same-device shared controls, pass-and-play, simultaneous local and split-screen play; private online cooperative, competitive and team play on separate devices, whether co-located or remote; asynchronous turn-based sessions; low-latency continuous simulation and large private event sessions.
- Shared TV/projector/monitor, host display, separate presentation/spectator display, individual private player screens, phone controllers, keyboard/touch/pointer and multiple gamepads, split screen, multi-location shared displays; external casting only through supported and verified device integrations. A display-only role must not inherit host authority or receive private player data.
- Practice, casual, ranked and tournament sessions are distinct from connectivity and screen placement. Local scores remain untrusted for competitive records. Matchmaking beyond known private groups, public spectators, durable asynchronous identities and public rankings need separately reviewed safety, consent and eligibility policies; no open stranger lobby or chat is authorized by this technical scope.

## Internationalization and culture

English and Bahasa Melayu first. Prioritize Simplified Chinese and Tamil for Malaysia when reviewed. Then Indonesia, Thailand, Vietnam, Philippines and other ASEAN languages; later Japanese, Korean, Traditional Chinese, Hindi, Urdu, Bengali, Arabic, Spanish, Portuguese, French, German and others as demand and review warrant. BCP 47 language tags, Unicode fonts, RTL and pluralization; no flag-as-language assumptions. Locale, region/cultural content, jurisdiction, currency and timezone are separate dimensions. Players in one room can use different languages; canonical IDs and version-pinned game content preserve synchronization. Content packs are playable worldwide unless a legal restriction applies.

Game examples: globally familiar racing, puzzles, trivia, drawing, cooking and platformers; Malaysia Congkak, Baling Selipar, peribahasa and kampung games; Indonesia Bakiak, Japan Karuta/Kendama, Korea Ddakji/Yut Nori, India Carrom/Kho Kho, Thailand Makruk, Brazil football/Peteca, Nigeria Ayo Olopon. Examples are inspiration, not exclusivity or approval of cultural claims. Local experts review names, mechanics, translations, art and factual claims. Document sources and license. Avoid stereotypes.

## Game portfolio

Fast Tap (reaction), Memory Match (puzzle), Brain Battle (solo and private party trivia, PR #7 merged), Treasure Island (first solo 3D candidate, PR #8), 3D collect challenge (isolated benchmark). Next candidates: Congkak, Turbo Kart, Kitchen Chaos, Treasure Island, drawing/guessing, tower physics, fishing, football, obstacle course, traditional regional games. Prioritize distinct reusable systems and actual fun. One small game every 1–3 days is an aspirational mature-factory cadence, not a guarantee; major 3D games need substantially more playtesting and art. Do not equate catalog count with quality.

## Business hypotheses and success metrics

Proposed free four-player rooms, RM4.90 72-hour weekend pass for larger rooms, RM9.90 monthly family plan, RM29.90 event pass. These are unapproved hypotheses; current lobby supports eight approved guests without billing. No checkout or entitlements implemented. Test family value, ad-free offerings and parent-friendly affiliate goods; prohibit manipulative monetization and child behavioral tracking. Price and tax must be server-controlled and localized per market.

Initial targets, not measurements: >98% successful joins, >90% round completion, five games/session, >20 minute sessions, 30% seven-day return, 99.5% crash-free sessions, 2–5% paid conversion. Establish privacy-safe definitions, consent and measurement before tracking. Release by evidence, not an arbitrary date.

### Connectivity boundary (owner correction, 2026-12-07)

The product is an internet-first web portal. Solo, pass-and-play, simultaneous same-device and split-screen gameplay use browser-local rules; an installed/cached public game library may play these modes offline without private room data. All multi-device play, including phones in the same room or on the same Wi-Fi, uses the same hosted HTTPS/WSS private room and QR/link admission. TVs, monitors and remote presentation devices join through the existing display role; casting uses supported verified integrations. No separate LAN-only multiplayer transport, consumer-hosted server, database or Redis installation, network discovery, certificate setup or native server distribution. Never expose these as user requirements. Temporary local developer/CI servers are testing infrastructure, not a product mode.
