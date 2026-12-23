# India AI Open Round 2 engineering evaluation

Audit date: 2026-12-23. This report is based on source inspection and commands run in this workspace. No live deployment or connected database/Redis service was available. “Completed” means verified in code and tests; “Partially completed” means the primary flow exists with material gaps; “Not implemented” means no implementation was found for the stated requirement.

## Mandatory requirements

| Requirement | Result | Evidence and tests | Known limitations |
| --- | --- | --- | --- |
| M1 Authentication and roles | Partially completed | JWT login/register/profile, bcrypt password verification, guards, role and owner checks. `auth.integration.spec.ts`, auth service and guard suites passed. | Registration creates customers only; no trusted staff provisioning/API. Seeded accounts have invalid placeholder hashes. Admin role has no clear operational workflow. |
| M2 Order state machine and idempotency | Partially completed | `PLACED → ACCEPTED → READY → PICKED_UP → DELIVERED` role-bound transitions; optimistic conditional update and unique customer/idempotency-key constraint. Order integration and service tests passed. | Cancellation is in enum but no cancellation endpoint/path. Reuse of a key with different body returns the first order without payload mismatch detection. |
| M3 Rider locations and offline detection | Partially completed | Redis GEO writes, 60-second last-seen TTL, stale filtering, bounds validation, authenticated ownership. Rider/store tests passed. | No explicit offline-status mutation or periodic detector. `AVAILABLE` can remain set while last-seen filtering hides the rider. Redis connection not verified live. |
| M4 Asynchronous dispatch and concurrency safety | Partially completed | BullMQ worker/queue, retry configuration, expiring offers, row locks, serializable acceptance, conditional capacity claim, SQL constraints and unique active-order index. Dispatch unit tests passed. | READY DB commit and Redis enqueue are a dual write with no outbox/recovery sweeper. Delivery path does not release assignment/decrement active count, potentially exhausting capacity. Worker and queue not run against Redis in this audit. |
| M5 Realtime tracking and ETA | Partially completed | JWT-protected Socket.IO handshake and private owner-checked rooms; REST snapshot; rider location event; tested gateway/service logic. | ETA uses rider-to-restaurant straight-line distance and fixed speed/buffer, not customer destination or road routing. No cross-instance Socket.IO adapter. |
| M6 Payment webhook verification and idempotency | Partially completed | Raw body HMAC-SHA256, timestamp window, timing-safe signature check, transaction, provider event unique key. Payment service tests passed. | Generic provider event contract, not a real gateway integration. Test-secret fallback in code. Database-backed replay/idempotency path was unit-tested with mocks, not live DB. |
| M7 AI customer support with database-grounded tool calling | Partially completed | Ownership checked before model call; tool names allowlisted and read facts from a scoped tracking snapshot; deterministic fallback. Support service tests passed. | Model natural-language answer is discarded and final answer is deterministic; actual remote model tool-call exchange was not verified. |

## API paths and contracts

The exact current paths, request/response summaries, auth rules, WebSocket namespace/events, and evaluation route contract are listed in [README.md](README.md#api-documentation-and-endpoint-contracts). The API global prefix is `/api`. Evaluation endpoint currently present is only `POST /api/eval/actors`, protected by `EVAL_ENDPOINTS_ENABLED` and production acknowledgement. Its actor counts are 1–100, capacity is 1–20, and generated actor response shapes are specified in README and tested by `evaluation.integration.spec.ts`. The test is HTTP-level against mocked dependencies, not a live database/Redis contract test.

Swagger UI is mounted at `/docs` by `main.ts`. It was verified by source inspection, not by launching the server. Swagger is generated from decorators; endpoint schemas should be checked against an actual started server before submission/deployment.

## Engineering checks

| Check | Result | Details |
| --- | --- | --- |
| API tests | Passed | `npm test`: 14 suites, 36 tests passed. |
| API and web build | Passed | `npm run build`: Nest build and Vite/TypeScript production build passed. |
| Lint | Failed | `npm run lint`: 63 errors, including `any` types, unused variables, and `Buffer` undefined in ESLint configuration. |
| Database migrations | Inspected only | Three SQL migrations are present and include checks/indexes. Not applied because Docker daemon was unavailable and no external DB was validated. |
| Redis connectivity | Not verified | Docker daemon unavailable; no direct Redis ping was possible. |
| BullMQ operation | Not verified live | Queue and worker are created by API service code; no Redis service was available to observe processing/retries. |
| Error handling | Partially verified | Global HTTP exception filter and focused tests exist; no general DB/queue outage HTTP integration was run. |
| Security | Partially verified | Auth, ownership, DTO validation, webhook HMAC and eval gating inspected/tested. See limitations below. |
| Deployment readiness | Not ready for reliable production claim | Lint fails; staff credentials, queue recovery, delivery capacity release, payment secret hardening, Socket.IO multi-instance scaling, and live infrastructure verification remain. |

## Cross-cutting limitations and deployment risks

- `GET /api/health` is liveness only, not a DB/Redis readiness probe.
- Socket.IO CORS uses a permissive reflected origin setting; API HTTP CORS configuration is not explicitly set in bootstrap.
- No rate limiting is configured.
- Payment HMAC secret falls back to a known test value when unset.
- Queue publication is not transactionally coupled to READY order state.
- Rider capacity is incremented on acceptance but no release/decrement was found in delivery transition handling.
- Redis is required for location and dispatch operations, yet was unreachable during verification.
- Customer delivery coordinates and a real route/ETA provider are absent.
- `.env.example` includes local/test settings; production values must be independently provisioned. The local `.env` contents were not disclosed in this audit.

## Overall assessment

The repository is a substantive prototype with tested core service logic and passing builds. It is not yet a verified reliable deployment: external service connectivity and migrations have not been exercised, lint fails, and the dispatch and capacity lifecycle gaps can affect production correctness. Prioritize transactional outbox/recovery, assignment release, runtime readiness checks, secret hardening, lint cleanup, then deployment smoke tests against disposable Neon and Redis Cloud resources.
