# Tomato Live Platform

Tomato Live is a food delivery order, dispatch, payment webhook, and live tracking platform. The repository is an npm workspace monorepo with a NestJS API and a React/Vite customer web app. This is an engineering audit snapshot; statuses below describe the code and checks currently present, not a production deployment certification.

## Architecture

See [ARCHITECTURE.md](ARCHITECTURE.md) for the service diagram, schema, dispatch and concurrency design, Redis GEO behavior, payments, tracking, trade-offs, and a deployment checklist for Vercel, Render, Neon, and Redis Cloud.

## Live deployment

The deployed API is available at [https://tomato-live-platform.onrender.com/](https://tomato-live-platform.onrender.com/). Swagger UI is at `/docs`, and the health endpoint is `/api/health`.

## Local setup

Prerequisites: Node.js 20+, npm, and Docker Compose. From the repository root:

```sh
npm install
cp apps/api/.env.example apps/api/.env
docker compose up -d
npm run db:generate
npm run db:migrate
npm run db:seed --workspace @tomato-live/api
npm run dev:api
```

In another terminal run `npm run dev:web`. The API listens on port 3000, the Vite app on 5173, health is `GET http://localhost:3000/api/health`, and Swagger UI is `/docs` on the API origin. Vite proxies `/api` to localhost:3000 by default. Docker and the local API were unavailable during this audit. Configured remote PostgreSQL and Redis connectivity was checked, but the setup flow was not exercised end to end.

## Environment variables

API variables are in `apps/api/.env.example`:

| Variable | Purpose |
| --- | --- |
| `NODE_ENV`, `PORT` | Runtime mode and HTTP port. |
| `DATABASE_URL` | PostgreSQL connection string used by Prisma. Use the Neon pooled URL at runtime. |
| `DIRECT_URL` | Direct PostgreSQL connection for Prisma migration operations. |
| `REDIS_URL` | Redis URL used by rider presence/GEO and BullMQ. Supports `redis://` and `rediss://`. |
| `RIDER_SEARCH_RADIUS_KM` | Default nearby rider search radius (5 km). |
| `JWT_SECRET` | Required, at least 32 characters; use a unique generated value in production. |
| `JWT_EXPIRES_IN` | JWT lifetime (default `15m`). |
| `EVAL_ENDPOINTS_ENABLED` | Enables `/api/eval/actors` only when set to `true`. Default false. |
| `EVAL_ENDPOINTS_PRODUCTION_ACK` | Must be `true` to enable eval route in production. |
| `PAYMENT_WEBHOOK_SECRET` | HMAC signing secret. Configure a private production value. |
| `PAYMENT_WEBHOOK_TOLERANCE_SECONDS` | Accepted webhook timestamp skew (default 300 seconds). |
| `SUPPORT_LLM_BASE_URL`, `SUPPORT_LLM_MODEL`, `SUPPORT_LLM_API_KEY`, `SUPPORT_LLM_TIMEOUT_MS` | Optional OpenAI-compatible support model configuration. Without key/model, support uses deterministic database-derived answers. |

Web variable: `VITE_API_BASE_URL` (default `/api`) controls the API base URL at build time. Do not put server secrets in Vite variables. The checked-in local `.env` was not printed or included in this report.

## API documentation and endpoint contracts

Swagger is generated from Nest controllers at `GET /docs`; there is no separately checked-in OpenAPI contract. All paths below include the global `/api` prefix. Authenticated routes use `Authorization: Bearer <token>`.

| Method and path | Contract / access |
| --- | --- |
| `POST /api/auth/register` | Customer registration body: name, email, password, optional phone. Returns access token and user. |
| `POST /api/auth/login` | Email/password; returns access token, token type, expiry, user. |
| `GET /api/auth/me` | Authenticated profile. |
| `POST /api/orders` | Customer; requires `Idempotency-Key`, body `restaurantId`, non-empty `items[]`, and paired optional `deliveryLatitude`/`deliveryLongitude`. Supply delivery coordinates to receive a customer-destination ETA. Creates order `PLACED` and payment `PENDING` atomically. |
| `GET /api/orders/:id` | Owning customer order. UUID path parameter. |
| `GET /api/orders/:id/track` | Owning customer snapshot with status, rider, fresh location, delivery destination, and ETA to the customer coordinates after pickup. |
| `POST /api/orders/:id/status` | Restaurant/rider role and ownership/assignment checks; body `{ "status": "READY|PICKED_UP|DELIVERED" }` subject to state machine. `ACCEPTED` is webhook-only after verified payment. |
| `POST /api/orders/:id/cancel` | Owning customer may cancel an unpaid order while it is still `PLACED`. The pending payment is cancelled atomically. |
| `GET /api/riders/:id/offers` | Owning rider; returns `{ offers: [{ offer_id, order_id }] }`. |
| `POST /api/riders/:id/offers/:offerId/accept` | Owning rider accepts a still-live offer. |
| `POST /api/riders/:id/location` | Owning rider; body latitude/longitude; refreshes 60-second presence. |
| `GET /api/riders/nearby?latitude=…&longitude=…&radiusKm=…&requiredCapacity=…` | JWT-authenticated route (the riders controller guard applies) returning fresh available riders meeting capacity. It does not enforce a specific role. |
| `POST /api/payments/webhook` | Raw JSON body and `X-Signature: t=<unix-seconds>,v1=<64-hex-hmac>`; HMAC-SHA256 over `<timestamp>.` plus exact raw body. Event body `{ id, type: "payment.succeeded", data: { order_id, amount } }`, amount in paise. |
| `POST /api/support/ask` | Authenticated owning customer; body `{ orderId, question }`. The configured model must call read-only order/location/ETA/delay tools; answers are composed from verified application facts. Deterministic fallback works when the model is unavailable. |
| `GET /api/support/orders/:id/delay` | Admin-only live operational delay classification from current order state, rider assignment/location, and ETA. |
| `GET /api/health` | Process liveness only; does not check database or Redis readiness. |
| `POST /api/eval/actors` | Disabled unless evaluation flag is enabled. Body `{ riders, restaurants, customers, near: { lat, lng }, rider_capacity }`; counts 1–100, capacity 1–20. Returns arrays of actors; rider entries are `{ id, token, capacity }`, restaurant/customer entries `{ id, token }`. HTTP 201. |

The WebSocket namespace is `/tracking` on the API origin. Authenticate in Socket.IO handshake `auth: { token }` or bearer header. `tracking:subscribe` body `{ orderId }` is customer-owner checked and acknowledges the current snapshot; `tracking:unsubscribe` body `{ orderId }` leaves the room. Events: `tracking:location` carries rider coordinates and a recalculated customer-destination ETA after pickup; `order:status` carries status changes. Clients must resubscribe after reconnect.

### Provisioning restaurant, rider, and admin accounts

Registration creates customer accounts only. Provision staff with the one-shot CLI from the repository root; it hashes the supplied password, refuses to overwrite an existing account, and prints no password:

```sh
STAFF_EMAIL=ops@example.com STAFF_PASSWORD='use-a-unique-password-of-at-least-12-chars' STAFF_ROLE=ADMIN npm run provision:staff --workspace @tomato-live/api
```

For `RESTAURANT`, also set `STAFF_NAME`, `STAFF_ADDRESS`, `STAFF_LATITUDE`, and `STAFF_LONGITUDE`. For `RIDER`, optionally set `STAFF_RIDER_CAPACITY` (default `2`). Run this only in a trusted environment with `DATABASE_URL` configured.

Before deploying this revision, apply the additive dispatch outbox migration with `npx prisma migrate deploy --schema apps/api/prisma/schema.prisma`. The API publishes committed outbox rows to BullMQ and retries unpublished rows on its one-second poll.

## Verification results

```sh
npm test
npm run build
npm run lint
```

Verification run on 2026-12-24:

| Check | Result |
| --- | --- |
| `npm test` | Rechecked 2026-12-28: passed, 18 suites and 56 tests. |
| `npm run build` | API Nest build rechecked 2026-12-28: passed. The web TypeScript/Vite production build passed in the earlier verification run. |
| `npm run lint` | Rechecked 2026-12-28: passed for both API ESLint and web TypeScript lint. The API permits explicit `any` in Jest spec files for partial mock shapes; production source remains covered by the rule. |
| PostgreSQL / Redis | Configured endpoints answered read-only `SELECT 1` and `PING`. |
| Redis GEO / BullMQ | Disposable GEO search and one uniquely named BullMQ worker job passed; temporary keys and queue were removed. |
| Migration status | Rechecked 2026-12-29: Prisma found 6 migrations and reported the configured Neon database schema up to date. Prisma Client generation also passed with v6.19.3. |
| API / simulator | On 2026-12-29, the simulator against the deployed API created and assigned 300/300 orders with 100 riders at capacity 3 in 48.6 seconds. It recorded zero duplicate assignments, capacity violations, timeouts, or rider location errors; assignment latency was p50 16.7s and p99 41.1s. The run ended with 300 `READY` orders and 300 active persisted assignments; the simulator output did not show cleanup of assigned test orders. Competing offer accepts returned HTTP 409 conflicts, while all orders were eventually assigned. |
| Real database concurrency | The 2026-12-26 simulator exercised concurrent API dispatch and persisted assignment checks against the configured database. It is a load run, not a standalone race-test suite. |

## Evaluator logins

Evaluator accounts and their bearer tokens are generated on demand by `POST /api/eval/actors`; there are no fixed test passwords to publish. For example:

```sh
curl -X POST https://tomato-live-platform.onrender.com/api/eval/actors \
  -H 'Content-Type: application/json' \
  -d '{"riders":1,"restaurants":1,"customers":1,"near":{"lat":22.7196,"lng":75.8577},"rider_capacity":2}'
```

Use the returned `token` with `Authorization: Bearer <token>` for each actor. The route must be enabled on the deployment with `EVAL_ENDPOINTS_ENABLED=true`; production also requires `EVAL_ENDPOINTS_PRODUCTION_ACK=true`. Seeded local accounts have placeholder password hashes and are not usable logins. Do not place production staff passwords in this repository.

## Requirement status

| Requirement | Status | Evidence / limitation |
| --- | --- | --- |
| M1 Authentication and roles | Implemented with operator provisioning | JWT auth, bcrypt registration/login, role/ownership checks, and a one-shot staff provisioning command exist. Evaluator accounts are created on demand by the enabled evaluation endpoint. |
| M2 Order state machine and idempotency | Implemented | Conditional status updates, customer/key uniqueness, and request-body matching exist. Reusing a key for a different normalized order request returns `409`. Owning customers can cancel only while an order is `PLACED` and its payment is `PENDING`. |
| M3 Rider locations and offline detection | Implemented | Redis GEO and 60-second last-seen expiry drive a five-second sweep that marks silent available or busy riders `OFFLINE`; a fresh rider ping brings an offline rider back online. |
| M4 Asynchronous dispatch and concurrency safety | Implemented and load-tested | BullMQ worker, expiring offers, DB row locks, capacity trigger, unique active-order index, and a transactional PostgreSQL outbox. The outbox poller retries unpublished rows. The 2026-12-29 deployed-API simulator assigned 300/300 orders with no duplicates or capacity violations; see the simulator row for latency and persisted test data. |
| M5 Realtime tracking and ETA | Implemented with destination coordinates | Authenticated Socket.IO rooms, owner authorization, Redis location snapshots, rider-location ETA recalculation to delivery coordinates. ETA is unavailable until coordinates are supplied and status is `PICKED_UP`; estimate uses fixed speed and buffer. |
| M6 Payment webhook verification and idempotency | Implemented for the mock provider | Raw-body HMAC, timestamp tolerance, timing-safe comparison, event-ID idempotency, and transactional payment/order transition. `PAYMENT_WEBHOOK_SECRET` is required from deployment configuration; no code fallback. |
| M7 AI support and delay classification | Implemented with grounded deterministic output | Customer support requires order/location/ETA/delay tool calls when the model is configured; the returned facts and answer are composed from application data. Admins can read live delay classifications from `/api/support/orders/:id/delay`. |

### Order and payment transitions

Order and payment statuses are independent. Order creation atomically creates `order=PLACED` and `payment=PENDING`. A verified, fresh, correctly signed `payment.succeeded` webhook with a matching order ID and exact amount atomically changes `payment=PENDING → SUCCEEDED` and `order=PLACED → ACCEPTED`. Only then may the restaurant advance `ACCEPTED → READY`; an assigned rider advances `READY → PICKED_UP → DELIVERED`. The status endpoint cannot set `ACCEPTED`, and there are no other forward transitions. Invalid signatures/payloads, amount mismatches, non-pending payments, non-PLACED orders, and duplicate event IDs do not accept an order; the transaction rolls back both record changes on failure. Payment status remains separately visible and is never inferred from order status.

Cancellation behavior: the owning customer can cancel only while the order is `PLACED` and payment is `PENDING`. The payment and order are updated in one database transaction, so a payment webhook racing with cancellation cannot leave only one record changed. Later cancellation and refund behavior is not supported.

## AI usage log

The application optionally calls an OpenAI-compatible chat completions endpoint from `apps/api/src/support/llm-provider.ts`. It supplies these four read-only tools: `get_order_details`, `get_rider_location`, `get_order_eta`, and `classify_delay_reason`. The API checks order ownership before the call and validates tool order IDs. The final response is composed from application database/tracking facts; the model’s natural-language response is not surfaced. If no model key/model is configured or the call fails, deterministic output is returned. No provider call was made during this audit.
