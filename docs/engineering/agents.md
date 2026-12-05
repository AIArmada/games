# Agent operating procedure

## Resume without conversation

Read AGENTS.md, docs/README.md, HANDOVER.md and ROADMAP.md. Inspect live PR/branch/head/target/CI, check working tree and compare with documented checkpoint. Read relevant rules, installed framework docs, existing feature tests. For framework work, follow [Laravel Rust reference policy](laravel-rust.md): consult exact Cargo.lock-version bundled guides and record actual sources and verification. The official overview, installation and development links are orientation; do not treat online examples as proof of the installed API. Pick highest unblocked roadmap item or user-directed item. Never rely on prior chat or assume a branch did not move. If connector-only, read exact file revisions and use compare-and-set branch updates; local tool limitations are not passing checks.

## Execution

Use one coherent change for a meaningful batch. Respect existing work; isolate worktree/branch for concurrent agents. Prefer GitHub issues/PRs over parallel private trackers; roadmap is canonical work sequence, PR/issue discussion contains detailed review. No per-package PR explosion. If active expensive CI would be cancelled, use a deliberately stacked branch/PR with explicit base and integration plan, or complete independent local work. Never overwrite another agent's head. No merge without user authorization for current PRs.

For each task: identify owner, contract, user journey and failure cases; choose shortest implementation, add regression, run targeted and full relevant verification, inspect exact diff, update affected documentation and handover. Keep no legacy/backward compatibility/shims/leftovers and no narrative comments. Public contract documentation and legally required notices are acceptable; code should enforce invariants. If a repeated error occurs, correct structurally first, types/lints second, behavior test third, prose last; show negative fixture fails and correct path passes. Do not add suppression just for green CI.

## Parallel roles

Lead owns architecture decisions, dependency boundaries and acceptance; implementation agents own bounded cartridge/features; content/art agents own reviewed licensed assets and localized packs; verification agent independently drives real UI, audits authorization and benchmarks; release agent checks exact SHA and evidence. No role implies an autonomous background process. A different model may pick up any role using repository documentation. Split by file ownership, not duplicate simultaneous edits to shared files. Use independent review for critical security/authority, not self-certification.

## Handover checkpoint template

For substantial shared-platform work, update HANDOVER.md before ending the session, especially when usage/time/tool limits approach. Independently assigned game agents use the game PR evidence fields in [submission checklist](../games/submission.md) and game-specific guide instead; the platform lead consolidates global status. Include UTC/local date if known, repo, PR/base/head SHA observed before the handover commit, branch, status of actual CI by SHA and run link, changes completed, tests actually executed, pending/unverified, blockers, next smallest actions and integration ordering. Record local changes if not pushed; do not commit secret data. Keep task IDs in ROADMAP; close only with evidence. If current SHA cannot be in a commit that contains itself, document predecessor/evidence SHA and explicitly say check live head. Do not write fake future results.

Minimum handover prompt for any replacement agent:

> Continue AIArmada/games. Read AGENTS.md, docs/README.md, docs/HANDOVER.md and docs/ROADMAP.md at the latest intended branch. Fetch live PRs and CI, resolve drift, then execute the highest unblocked task. Preserve Rust-first technology freedom, international Malaysia-first product, conventional feature ownership, no legacy/shims/dead code, private family safety and real verification. Work on existing PR when appropriate, no merge without authorization. Update the repository handover with exact evidence before stopping.

No private conversation is required. Prefer checking source over asking the owner to repeat documented intent.

## Platform and cartridge workstreams

Assigned game agents begin with [quick start](../games/quick-start.md) and the applicable repository skills; one owned slug per PR, no global tracker conflict. The platform lead prioritizes mandatory shared contracts, build/test gates, authority, persistence and operations. Game agents own only their cartridge directories and associated game-specific documentation; coordinate proposed shared contract changes with the platform lead rather than duplicating room, identity, runtime or catalog code. Merge isolated game PRs only with real native/WASM/browser evidence. Keep direct play independent of accounts and commercial features.

Source isolation: the static browser import gate rejects direct filesystem/Vite-internal paths, private directory aliases, extensionless private JSON/test imports, import-equals and bracket-form globs. It remains a source-policy check, not a sandbox; production bundle/private content checks and review remain necessary.
