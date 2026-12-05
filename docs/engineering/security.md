# Security, privacy, accessibility and release safety

## Non-negotiable product safeguards

Private rooms only, host pairing/approval, no stranger lobby, public child profiles, open text chat, child behavioral ads, gambling-like loot boxes or pay-to-win. Guest-first; collect minimum data. No unnecessary device fingerprinting, location, photos, microphone/camera or personal information. Account/family/parent features, marketing, payments and analytics require age-appropriate privacy/consent review per jurisdiction. Malaysia-first does not exempt COPPA, GDPR/UK children's requirements or other applicable laws when serving those markets; obtain qualified legal review before launch. Never assume a family label or optional registration removes obligations.

## Threat model and current mitigations

Room enumeration: four-letter locator is not authority; random per-role token and host approval. Guessing/abuse: throttle routes, bounded pending/approved roster, five-minute pending deadline and room TTL; shared-IP limits and global creation abuse require load review. Spoofing: constant-time digest matching, participant/round/sequence/deadline validation; no client scores. Replay: unique round ID, monotonic sequences. Cross-room leakage: role-filtered snapshots, host-only mutation. Removal/closure: revoke token and expire cache. Cache concurrency: atomic add and bounded lock; verify distributed store/lease failures. Browser storage: tab-scoped bearer token is JS-readable; XSS could compromise it. This is a known release blocker, not a certified secure production architecture.

## Browser boundary (M-01 follow-up)

Private room HTTP routes and the native Reverb authorization endpoint reject mismatched Origin and non-same-origin Sec-Fetch-Site when supplied, including duplicate/malformed values. Requests without these browser headers remain available to native clients under the existing bearer and throttle policy. This is a browser cross-origin defense, not native-client authentication; do not treat absent headers as proof of trust. The trusted-proxy middleware must only accept forwarded headers from actual proxies. The framework CORS configuration remains intact. Room routes use native 4 KiB body and multipart limits; no application upload route is added.

Compiled portal documents enforce a CSP with same-origin scripts and WASM compilation, no inline executable scripts, no objects, no framing, no base URL, same-origin forms, same-origin assets and explicitly scoped public Reverb connections. Inline styles remain allowed for dynamic presentation, and data/blob images for local graphics; no broad WebSocket scheme wildcard. Public VITE_REVERB_HOST, VITE_REVERB_PORT and VITE_REVERB_SCHEME must be identical at asset build and application runtime. Invalid endpoint components do not widen CSP. Local Vite hot mode is the only CSP exception; do not deploy public/hot or a local/debug environment. Referrer-Policy no-referrer and X-Frame-Options DENY are retained in hot mode. Automated tests and built-browser verification are required; HTTPS, production CDN/proxy/Reverb configuration and independent audit remain open.

## Admission and room-instance abuse budgets (M-01)

Use Laravel's shared-cache token bucket after authenticating the actual admission or resolving the existing room instance, never keyed by arbitrary presented tokens or requested channel names. Separate read, input, management and subscription counters. Charge join attempts against the resolved room instance before entering the room lock, then reject code reuse across instances. Reauthorize mutations under the lock after preflight. The outer IP ceilings remain abuse boundaries; they are sized for a typical full room and may still be exhausted by sustained traffic from a shared IP. The per-admission input rate of 40/s leaves headroom over the current Fast Tap 35ms scoring interval; it is not a guarantee of accepted scoring or infrastructure throughput. No per-input database writes. Actual cross-server rate-limit and load evidence is required. Leave has a separate IP bucket, so management quota exhaustion does not directly block exit. Deployment-level global quotas and DDoS controls remain open.

## Pending hardening gates

- Design HttpOnly Secure SameSite credentials or equally justified short-lived scoped token flow with rotation/revocation, no tokens in logs/URLs, CSRF and strict origin validation. Prove multi-tab/host/guest isolation and refresh.
- Restrictive CSP, no unnecessary third-party scripts, frame restrictions, safe asset/content handling, HTTPS, secure cookies and cache-control/no-store on admissions/snapshots. Test browser behavior; do not claim headers until verified.
- Abuse throttles with actor and shared-IP fairness, bounded request size, queue/connection limits, explicit timeouts and backpressure, denial-of-service budget, observability with redaction.
- Redis/Valkey shared-state integration passed two-process CI in PR #4; process crash/lease expiry race testing, production load and cleanup certification remain. Production data retention/deletion policy and backup/recovery evidence.
- Server-side entitlements/pricing, signed idempotent payment webhooks, authorization at operations; no payments implemented.
- User-generated trivia/drawing or communication needs moderation design and privacy review first. No untrusted code executed in shell; future third-party games sandboxed and permissions actually enforced.
- Accessibility: semantic controls, keyboard focus, touch target, contrast, reduced motion, captions, language, no flashing hazards, adaptive difficulty. Test assistive technology and real devices. Human cultural/safety review before release.

Report findings with reproducer, scope, severity, actual exploitability and verified fix. Prefer minimal root cause correction; add negative tests. No secret values in docs, issues, screenshots, artifacts or logs. Use environment variables and secret manager; never commit .env. If a secret is exposed, rotate/revoke promptly and review history/impact. Security approval is not inferred from CI green.
