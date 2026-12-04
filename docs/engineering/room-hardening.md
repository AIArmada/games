# M-01 room lifecycle hardening

Independent follow-up from main 6005c5f, while PR #3 engine comparison runs. This addresses specific domain/HTTP defects, not complete production security.

- Explicit leave revokes the calling pending or approved credential and releases capacity under the room lock. If the host leaves while recovering, the room closes; the normal host UI uses Close room. A failed network request does not falsely report server revocation. A 404 means no remaining admission. No browser-only leave for active admissions.
- Room::join owns uniqueness/validity of member identity, pending pairing code and credential, including host credential collision. The service chooses an available pair but domain state enforces the invariant. Pending removal permits reuse of that pairing code.
- Create takes the same lock as mutation/closure to prevent a code being allocated while closure holds its lease. This is not a fencing guarantee after lease expiry; distributed Redis race and crash tests remain required.
- Native invariant and HTTP leave/revocation tests added. Initial CI 47377596454 failed on a nullable recovery-state guard and Rust formatting; both corrected. Combined verification pending. No claim of full production authentication, cache headers, CSP, origin protection, abuse/load, realtime or HttpOnly credentials. Version-matched framework documentation is required for subsequent middleware/credential changes.

API addition: DELETE /api/rooms/{code}/admission with current bearer credential; null on success, 404 absent or invalid; host closes, player removes own membership. Host-only administrative deletion remains DELETE /api/rooms/{code}. New scope is M-01; do not merge before actual CI and user authorization. Update canonical roadmap/handover when integrated, keeping independent PRs separate until then.
