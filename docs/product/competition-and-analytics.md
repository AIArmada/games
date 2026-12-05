# Competition, demographic research and analytics

## Decision record

Owner direction, 2026-12-05: public leaderboards to encourage competition; useful first-party product and market intelligence including country, device, age and gender to guide game development. These objectives are approved. Specific account eligibility, retention, consent, data processing and leaderboard publication policies below are proposed launch defaults, not consent/legal approval or an instruction to enable tracking. Issues [#58](https://github.com/AIArmada/games/issues/58), [#61](https://github.com/AIArmada/games/issues/61) and [#62](https://github.com/AIArmada/games/issues/62) own execution. Direct guest play remains mandatory and independent of all three.

## Public competition

Proposed first release: opt-in adult participants with generated/moderated aliases, separate boards per game version, competitive mode and difficulty; global, country, daily, weekly, monthly and all-time. Later seasonal challenges and private family rankings. Country display is optional and user-confirmed; analytics geography must never silently become public geography. No public child profiles, public individual child results or unknown-age publication; consider age-appropriate alternatives only after explicit review. Age, gender, real names, exact locations, account IDs, room codes, admission IDs and private histories never appear in leaderboard responses. No open messaging or stranger matching.

Only authoritative completed results can qualify. A local WASM or browser score is a personal/practice record, not competition evidence. Server receipt of client-reported numbers does not make them authoritative; games requiring ranked solo play need a real independently validated competitive mode. Define each game's score ordering, eligibility, ties, period boundaries (UTC), version and difficulty before activating it. Server-owned publication consent, withdrawal, moderation/reporting, disqualification and cache invalidation are mandatory. Ranking has no authority over gameplay.

## Analytics purposes and collection boundaries

Use first-party data for aggregate product research, compatibility, localization, prioritization and market planning. No ad targeting or behavioral profiles of children, fingerprinting, cross-site tracking, precise location, marketing tracking of children or persistent guest identifiers. Do not infer gender or age from names, behavior, images or device signals. Never condition play on demographic disclosure. Do not combine analytics with public ranking or private player IDs. Operational security logs are distinct, tightly restricted and separately retained.

| Dimension | Proposed permitted source / shape | Purpose |
|---|---|---|
| Game, version, mode | Validated catalog and server context | Demand, reliability and comparability |
| Outcome and engagement | Start/finish/failure/replay counts, bounded duration buckets; server-confirmed when available | Completion, friction, replay |
| Country | Coarse country code from vetted server-side edge/provider, otherwise unknown; no stored source IP | Localization and market prioritization |
| Device | Mobile/tablet/desktop/TV/unknown; bounded OS/browser family, viewport bucket; no raw UA, model identifiers or fingerprint | Compatibility |
| Locale | Selected supported language or unknown | Translation priorities |
| Performance | Coarse load, latency, frame-time and capability buckets; sampled/bounded, no per-frame events | Optimization |
| Age | Voluntary age band, not DOB, with eligibility and authorization checked outside analytics | Age-appropriate portfolio research |
| Gender | Voluntary self-description using reviewed bounded categories; prefer not to disclose/unknown | Inclusive product planning |
| Acquisition | Allowlisted campaign codes and coarse referral category only for eligible consenting adults; no raw URL, search query or third-party pixels | Adult campaign performance |

Proposed age bands for reporting: under 7, 7–12, 13–17, 18–24, 25–34, 35–44, 45–54, 55–64, 65+, unknown. Proposed gender values: male, female, another/self-described category (no free text in analytics), prefer not to disclose, unknown. The bands are for aggregate reporting, not legal age determination. Eligibility for publication/consent is a separate verified policy; a self-reported band alone must not unlock an age-restricted feature. Adults can voluntarily disclose; collection of child demographics is disabled pending a reviewed guardian-authorization design and applicable rules. Unknown consent/age is not permission. For unknown-age/guest traffic use only minimal operational or aggregate measurement specifically approved for that context. Do not persist a profile for guests. No individual child-level analytics view or marketing attribution.

## Proposed data lifetime and reporting defaults

Approve an explicit field inventory, purposes, regional eligibility/consent and retention before enabling collection. Suggested starting point: no retained raw personal analytics events; aggregate as early as feasible using bounded ingestion, transient deduplication and coarse daily counters. Proposed aggregate retention 12 months; transient deduplication maximum 24 hours; review security logs independently. Suggested reporting threshold 20 independently counted contributors when contributor counts can lawfully be established, not 20 events; if distinct contribution cannot be established without tracking, suppress demographic breakdowns rather than label session counts as unique people. No arbitrary dimension combinations, row-level exports or small-cell drilldowns; enforce primary and complementary suppression and repeated-query/differencing defenses, including overlapping periods. Counts alone do not prove anonymity. Consent withdrawal and deletion remove identifiable source data and public ranks; truly irreversible aggregate handling must be explicitly reviewed and documented, not assumed. No permanent raw event warehouse or identifier merely to support retention metrics. Retention/cohort measurements requiring linkage are restricted to separately approved contexts.

Reports are restricted to authorized staff and show event/session denominators, coverage/unknowns, sampling and suppressed cohorts. Compare games within equivalent versions/modes and disclose sample size bias, rather than stereotyping users by age/gender. Use results to plan game content and adult market outreach, not individual ads or personalization based on children's traits. No inferred demographics, public demographic ranking or demographic exports to marketing vendors.

## Shared architecture and delivery order

Separate data owners: identity/consent, private player results, leaderboard projection, analytics aggregation, operational/security logging. PostgreSQL for approved durable records, Redis for bounded transient state where appropriate; UUIDv7 identities and UTC timestamps, typed fields, constraints and transactional/idempotent operations. Analytics is failure-isolated, bounded, and must never block playing. No per-frame or per-action persistence. Game cartridges consume approved shared contracts only; no direct tracking calls, private analytics store or standalone leaderboard.

1. D-01: settle ownership, eligibility and consent with #58; define authoritative result persistence after completion, permissions and lifecycle. Test rollback/retry/concurrency/ownership and actual backup/restore.
2. L-01: implement public ranking on verified eligible results and safe projection; explicit publication/withdrawal, moderation and integrity, version/period isolation, deterministic ties and bounded reads. Test forged scores, private/minor/unknown-age users, duplicate finalization, concurrent updates, pagination, period rollover, opt-out and deletion. No client-authoritative rank.
3. AN-01a: review minimal operational/product field inventory and retention; implement closed typed inputs, rejection of unknown fields/dimensions, approved server derivations, aggregation, bounds, idempotency, privacy and outage isolation with synthetic data before activation. Test opt-out and invalid consent, no raw identifiers, failure/overflow/rate limits. No live collection until review.
4. AN-01b: optional demographic research and adult attribution after eligibility and purpose-specific authorization; aggregate at ingestion, approved bounded categories, no child-level linkage. Test missing consent and small-cell/differencing suppression; deny arbitrary queries.
5. AN-01c: restricted dashboard for game popularity, completion, market/device/locale coverage, aggregate age/gender research and reliability; separate event counts from unique players. Verify query budgets, authorization, retention/deletion, denied exports and actual UI. Human privacy/security review before release.

## Remaining decisions before activation

- Family/account ownership, eligible ranked participants and explicit publication consent; who can read, export, delete and withdraw records; how results become durable.
- Exact retention periods for identifiable results, consent, logs, transient analytics and aggregates; deletion and restore behavior.
- Regional eligibility and lawful collection/consent, guardian handling, age assurance appropriate to the feature, demographic survey design, country derivation provider and public display; review by qualified privacy/legal professionals for intended markets.
- Cohort suppression/aggregation policy, measurement definitions, administrative roles, approved marketing channels and initial games/ranking definitions.

These are blockers to personal-data persistence, publication and live analytics collection, not independent game development. Do not treat this policy document as implementation evidence. Record exact tests, approvals, and actual deployment separately.
