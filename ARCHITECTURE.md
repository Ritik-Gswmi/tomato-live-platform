# Tomato Live architecture and deployment

## Architecture diagram

```mermaid
flowchart LR
  Browser[React + Vite on Vercel] -->|HTTP / Socket.IO| API[NestJS API on Render]
  API -->|Prisma| DB[(Neon PostgreSQL)]
  API -->|GEO + presence| Redis[(Redis Cloud)]
  API -->|BullMQ jobs| Queue[(Redis Cloud queue)]
  Queue --> Worker[Dispatch worker in API process]
  API -. optional tool calls .-> LLM[OpenAI-compatible model]
```

Production API: [https://tomato-live-platform.onrender.com/](https://tomato-live-platform.onrender.com/) (`/docs` for Swagger UI).

The API combines HTTP, Socket.IO, the BullMQ worker, and support integration in the same NestJS process. PostgreSQL is the durable source of truth. Redis is a spatial/ephemeral index and queue transport; it must be reachable by the API process. The project has no separate worker entry point or process configuration today.

## Modules and database schema

Nest modules separate authentication, orders, riders, dispatch, tracking, payments, support, evaluation, health, and Prisma access. The principal PostgreSQL entities are:

| Table | Purpose and important constraints |
| --- | --- |
| `users` | Unique email, bcrypt password hash, role enum. |
| `customers`, `restaurants`, `riders` | One-to-one user profiles; restaurant coordinates; rider capacity, active count, availability. |
| `orders`, `order_items` | Customer/restaurant order and paise-denominated line items. Unique `(customer_id, idempotency_key)`; status enum. |
| `rider_offers` | Per-order rider offer, expiry, response. Unique `(order_id, rider_id)`. |
| `rider_assignments` | Assignment history with active/released state. Partial unique index allows one active rider per order. |
| `payments`, `payment_webhook_events` | Payment state and provider event audit. Unique idempotency/provider IDs. |

Foreign keys, coordinate/capacity/amount checks, unique constraints, and indexes are defined in the Prisma schema and SQL migrations. Migrations live under `apps/api/prisma/migrations`; the six checked-in migrations cover initial schema, order idempotency, dispatch guards, assignment capacity triggers, order delivery coordinates, and the dispatch outbox. On 2026-12-29, Prisma reported the configured Neon database schema up to date, and Prisma Client generation passed with v6.19.3.

## Dispatch workflow

1. Restaurant advances an owned order from `ACCEPTED` to `READY`.
2. The API commits the conditional status transition and a dispatch outbox row in the same PostgreSQL transaction. A one-second poller publishes unpublished rows to BullMQ with retries.
3. The worker reads the ready order and restaurant location, queries fresh Redis GEO locations within the configured radius, then filters candidates against PostgreSQL rider availability/capacity.
4. It excludes previously offered riders, locks the order row, expires old offers, and creates a 30-second offer to an eligible rider. A delayed queue job attempts another offer after expiry.
5. Rider lists and accepts an owned offer. Acceptance locks order and rider rows, rechecks expiry, availability, and capacity, creates one active assignment, and rejects other pending offers in a serializable transaction. A PostgreSQL trigger reserves capacity when the assignment is inserted; database constraints and the active-order unique index protect the invariants.

Retries and duplicate jobs re-read current state. Redis GEO supplies candidate IDs only; PostgreSQL is authoritative for availability, capacity reservation, and assignment. The database uniqueness and checks protect core invariants even if Redis candidates are stale. If Redis is unavailable, committed outbox rows remain unpublished and the poller retries them after Redis recovers.

## Concurrency protection

Order creation relies on the database unique `(customer_id, idempotency_key)` constraint and reloads the winning order after a unique-key race. Status advancement uses `UPDATE ... WHERE status = previous_status` and expects exactly one row. Dispatch locks the order while offering; acceptance locks both order and rider and rechecks current state. A PostgreSQL trigger conditionally reserves capacity on active assignment insertion, and a partial unique active-order index prevents double assignment. On `DELIVERED`, the same transaction marks the active assignment released; the database trigger decrements the rider's active count.

## Redis GEO and rider offline detection

`riders:geo` stores each rider as longitude/latitude through Redis GEO. Each location update also writes `rider:last-seen:<riderId>` with a 60-second TTL. A GEO search is filtered through batched last-seen key reads; missing presence means stale/offline for nearby-search purposes. A five-second presence sweep checks riders marked `AVAILABLE` or `BUSY` and changes riders without a fresh Redis presence key to `OFFLINE`. A fresh ping can bring an offline rider back online. PostgreSQL availability and capacity are applied after spatial filtering and rechecked transactionally before assignment. Redis is not authoritative. Coordinates are not persisted to PostgreSQL. The 2026-12-29 deployed-API simulator updated rider locations without errors while assigning 300/300 orders; see README for latency and persisted test data.

## Payment verification

`POST /api/payments/webhook` uses Nest raw-body capture. It accepts `X-Signature: t=<unix-seconds>,v1=<hex>` and verifies HMAC-SHA256 over the exact bytes `timestamp + "." + rawBody`, with timing-safe comparison and configured timestamp tolerance. It validates a `payment.succeeded` event, compares amount in paise with the order, then records the webhook, creates a succeeded payment, and advances a `PLACED` order in one PostgreSQL transaction. Provider event ID uniqueness makes replays idempotent. The implementation is a generic contract, not a connected gateway SDK; `PAYMENT_WEBHOOK_SECRET` must be set in deployment configuration.

## Realtime tracking and ETA

Socket.IO uses namespace `/tracking` and verifies JWTs at connection. Subscription checks that the caller is the owning customer before joining `order:<uuid>`. Rider updates refresh Redis presence and publish location events only for active assignments. REST snapshots also check ownership. When the order has delivery coordinates and is `PICKED_UP`, ETA uses Haversine distance to the customer destination at a fixed 25 km/h plus five minutes. Multi-instance Socket.IO requires a shared adapter for cross-instance broadcasts; none is configured, so deploy a single API instance or add an adapter before scaling horizontally.

## API, errors, and security observations

The global API prefix is `/api`; Swagger UI is `/docs`. DTO validation strips/rejects undeclared fields and transforms input. A global exception filter normalizes responses. JWTs carry role and user ID; service checks enforce resource ownership. Evaluation actor creation is disabled by default and production-gated by an acknowledgement variable. Remaining deployment considerations include Socket.IO CORS reflecting the request origin, no configured rate limiting, placeholder password hashes in the local seed, and a liveness-only health endpoint. The deployed API is `https://tomato-live-platform.onrender.com/`.

## Technology trade-offs

- NestJS modules and Prisma provide explicit transport/domain boundaries and typed PostgreSQL access; SQL migrations carry partial indexes/checks Prisma cannot represent.
- PostgreSQL owns correctness and durable history. Redis GEO gives efficient candidate discovery but introduces operational dependence and stale-data reconciliation needs.
- BullMQ keeps dispatch off request latency and provides retries, at the cost of queue/database dual-write recovery work.
- Socket.IO supports bidirectional low-latency updates; current single-process room delivery limits horizontal scaling until a shared adapter is installed.
- The model is optional. Read-only tools and deterministic fallback favor grounded answers and availability, but the model-generated prose is not presently used, so the AI portion is limited.

## Deployment checklist

### Neon PostgreSQL

- [ ] Create production database and least-privilege application role; enable TLS.
- [ ] Set `DATABASE_URL` to Neon pooled connection string for runtime.
- [ ] Set `DIRECT_URL` to direct connection string for migration execution.
- [ ] Run `npm run db:generate` and `npx prisma migrate deploy --schema apps/api/prisma/schema.prisma` from a controlled release job.
- [ ] Confirm migration status and constraints against the target database; do not run local seed in production.
- [ ] Set connection pool limits suitable for Render instance count.

### Redis Cloud

- [ ] Create a private production database/user and rotate generated credentials.
- [ ] Set `REDIS_URL` to the TLS `rediss://` URL reachable from Render.
- [ ] Verify GEOSEARCH, GEOPOS, TTL, and BullMQ operations with the selected plan/version.
- [ ] Set persistence/eviction policy appropriate to queue durability; do not use an eviction policy that can evict queue keys.
- [ ] Monitor memory, connections, queue failures, and stale location behavior.

### Render API

- [ ] Deploy `apps/api` (or workspace-aware root) with Node 20+; build API with `npm run build --workspace @tomato-live/api` and start with `npm run start --workspace @tomato-live/api` after build.
- [ ] Add all server env vars: `NODE_ENV=production`, `PORT` from Render, `DATABASE_URL`, `DIRECT_URL`, `REDIS_URL`, `JWT_SECRET` (random 32+ chars), `PAYMENT_WEBHOOK_SECRET`, and any intentional support model settings.
- [ ] Keep `EVAL_ENDPOINTS_ENABLED=false` unless required; enabling it also requires `EVAL_ENDPOINTS_PRODUCTION_ACK=true`.
- [ ] Add a Render pre-deploy migration command using `prisma migrate deploy`; do not use `migrate dev` in production.
- [ ] Configure health check `/api/health` (liveness only) and review logs for Redis/DB connectivity and BullMQ worker startup.
- [ ] Before scaling beyond one instance, configure Socket.IO Redis adapter and verify one dispatch worker strategy. Current in-process worker starts per API instance.
- [ ] Verify TLS, request size limits, CORS policy, rate limits, and webhook provider signature contract.

### Vercel web

- [ ] Import the monorepo and set project root to `apps/web` (or configure workspace build accordingly).
- [ ] Build with `npm run build --workspace @tomato-live/web`; output directory is `apps/web/dist`.
- [ ] Set `VITE_API_BASE_URL` to the public Render API base including `/api`, for example `https://<api-host>/api`.
- [ ] Configure SPA fallback for client routes and allow the Vercel origin in the API's HTTP and Socket.IO CORS policy.
- [ ] Confirm browser HTTP and WebSocket connectivity, auth flows, and no server secrets in Vite environment variables.

### Release verification

- [ ] Run test/build/lint in CI; local verification as of 2026-12-28 reports 18 test suites/56 tests, a passing API build, passing API/web lint, and a passing web build from the earlier verification run (details in README).
- [ ] Apply migrations to a disposable deployment database and test registration/login, order flow, rider offer/accept, webhook signature/replay, support ownership, and WebSocket room behavior end-to-end.
- [ ] Test queue recovery after worker/Redis interruption; READY transitions are durably recorded in the PostgreSQL outbox and unpublished rows are retried by the poller.
- [ ] Create usable staff accounts through a trusted provisioning path; never use the current placeholder seed credentials.
- [ ] Confirm monitoring, backup/restore, secrets rotation, and rollback procedures.

The deployed-API simulator run on 2026-12-29 assigned 300/300 orders in 48.6 seconds with 100 riders at capacity 3, zero duplicate assignments, and zero capacity violations. It ended with 300 active persisted assignments and did not report cleanup for assigned test orders (see README). Evaluator actor tokens are generated by the enabled `/api/eval/actors` endpoint (see README).
