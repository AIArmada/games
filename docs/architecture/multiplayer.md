# Multiplayer protocol and lifecycle

## Implemented contract

All API paths below are prefixed /api. See src/routes/api.rs and src/features/rooms for exact implementation. JSON responses, bearer credential on protected routes; no account required. Code is uppercase ASCII A–Z, exactly four characters. Pairing code is six alphanumeric uppercase characters, distinct among pending players. Credential is 48 random alphanumeric characters; server stores SHA-256 digests and compares in constant time. Host and guests have separate credentials. Browser stores credentials in sessionStorage per tab; this is not HttpOnly and requires further hardening. Do not put credentials in invitation URLs, logs or screenshots.

| Method | Path | Authority / result |
|---|---|---|
| GET | /games | Public catalog |
| POST | /rooms | Create room; admission with code, token, room snapshot |
| POST | /rooms/{code}/members | Request admission; pending role, pairing code |
| GET | /rooms/{code} | Valid credential; role-filtered snapshot |
| POST | /room-broadcast/auth | Native Reverb channel authorization, exact current admission bearer and instance |
| DELETE | /rooms/{code}/admission | Calling admission; revoke guest access or close own host room |
| POST | /rooms/{code}/members/{id}/approval | Host; approve pending player |
| DELETE | /rooms/{code}/members/{id} | Host; remove member, revoke credential |
| POST / DELETE | /rooms/{code}/lock | Host; lock/unlock new join requests |
| DELETE | /rooms/{code} | Host; close and return null |
| POST | /rooms/{code}/rounds | Host; start Fast Tap round |
| POST | /rooms/{code}/rounds/{id}/taps/{sequence} | Approved round participant; submit input, return snapshot |

Missing/invalid authority or room returns 404; invalid lifecycle transitions 409; throttles 429; creation exhaustion 503. Exact error behavior is tested where implemented; review untested edge cases. Throttle buckets: create 10/min, join 20/min, read 600/min, manage 60/min, tap 2400/min. Shared-IP behavior and abuse controls need load/security review. Current cache key party:room:{code}, atomic add for creation and 30-second lock with 2-second blocking acquisition for mutations; expiration absolute two hours, save preserves remaining TTL. Maximum eight pending and eight approved, approval may fail when full. No persistent leaderboard or account.

Snapshot includes code, revision, expires_at (epoch seconds), role host/player/pending, channel (admission-scoped private channel without wire prefix), locked, players, pending, own_id, pair, round, server_now_ms. Pending sees no roster or round; pending list only host. Round view id, starts_at/ends_at epoch ms, scores (id, number, score, sequence). Scores sorted descending then player number. Never expose digests or raw tokens in snapshot. Host approval should compare the displayed pairing code on a known device. QR encodes only application origin /party?code=CODE; join still requires approval.

Round: no approved participant => reject start; three-second countdown, ten-second play; server arrival time and increasing sequence determine accepted inputs. Shared Fast Tap rules reject outside deadline and taps closer than 35 ms. A too-close valid sequence can advance sequence without increasing score; no client-supplied score. Participant roster fixed at round start; late-approved guests may watch but cannot submit to the existing round. Revoked guests cannot act. New round after previous end, unique round ID invalidates replay. Current UI uses Echo/Reverb invalidation events followed by coalesced authenticated snapshot reads; no periodic polling. One tap HTTP request in flight per controller, thus actual score depends on latency. Server time snapshots drive display; not a claim of fair realtime competition. Host closing revokes access; browser refresh restores tab credentials.

## Realtime notification contract and remaining requirements

PR #6 implements per-admission private channels, unique room instance IDs and framework-native signed subscription grants. Broadcasts carry only an empty invalidation object, never a snapshot or credential. Pending guests receive only their own approval/removal and closure notices; approved guests and host receive relevant updates. Removed admissions receive a terminal invalidation, then no further events. Reconnect and subscription success request an authoritative snapshot. Each browser coalesces invalidations; a one-shot expiry timer and explicit reconnect handle lifecycle recovery. No client whispers are accepted for scoring. A publish error is reported after state is saved, not represented as a failed mutation. A missed notification can require reconnect; reliable delivery/load/failure qualification remains open. See [realtime](../engineering/realtime.md) for test evidence.

Follow the [Laravel Rust framework reference policy](../engineering/laravel-rust.md). The official [framework overview](https://laravel.com/rust) describes Reverb broadcasting and Inertia live props; verify the locked release's broadcasting, WebSockets and channel-authorization guides before adopting them. Use these built-in capabilities where appropriate for low-frequency updates, then choose measured design for high-frequency gameplay. Establish session credentials not exposed to client JS where feasible; authenticated WebSocket handshake, origin/CSRF protections, per-room channel authorization, role/participant filtering and revocation on kick/close/expiry. Do not embed credentials in query strings. Use one room authority/actor or a fenced lease, immutable round membership, bounded queues/messages, monotonic per-player sequences and revisioned snapshots. Separate reliable lifecycle events from frequent game input/snapshots; no broadcast job per frame. Reconnect gets authenticated snapshot then resumes with last accepted sequence; stale inputs rejected, disconnected clients expire safely. No client-supplied outcome or authoritative timestamp.

Initial high-frequency target 20–30Hz simulation with client interpolation/prediction as appropriate; 60FPS rendering independent. Measure p95 input receipt and input-to-display, RTT, load, queue/backpressure and recovery across regional hosts. Low-frequency trivia can use cheaper transport. Periodic HTTP polling is replaced by Reverb; authenticated snapshot reads and commands remain the authoritative HTTP boundary until measured high-frequency requirements justify a different transport. No parallel polling fallback. Write protocol tests for cross-room authorization, duplicate/out-of-order/oversized inputs, deadline, reconnect, simultaneous actions, lease expiry, host closure and throttles; real browser host and multiple guests plus load test. No realtime claim until verified.
