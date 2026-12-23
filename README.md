# Tomato Live Platform

Tomato Live is a food delivery backend and customer web app designed for a single city handling up to 50,000 orders per day.

## Architecture

See [ARCHITECTURE.md](ARCHITECTURE.md) for module boundaries, data ownership, and the staged implementation plan.

## Prerequisites

- Node.js 20+
- npm 10+
- Docker Desktop with Compose

## Local setup

1. Copy `apps/api/.env.example` to `apps/api/.env`.
2. Start local services with `docker compose up -d`.
3. Run `npm install` and `npm run db:generate`.
4. Start the API and web app in separate terminals with `npm run dev:api` and `npm run dev:web`.

The API health endpoint is `http://localhost:3000/api/health`, Swagger is at `http://localhost:3000/docs`, and the web app is `http://localhost:5173`.

## Authentication

The API exposes `POST /api/auth/register` for customer registration, `POST /api/auth/login` for login, and `GET /api/auth/me` for the authenticated account. Send access tokens as `Authorization: Bearer <token>`. Registration always creates a `CUSTOMER`; `RESTAURANT`, `RIDER`, and `ADMIN` accounts must be provisioned through a trusted administrative workflow.

Set `JWT_SECRET` to a unique random value of at least 32 characters before deployment. The access token lifetime is controlled by `JWT_EXPIRES_IN` (defaults to `15m`). Swagger documents the auth endpoints at `/docs`.

The web app provides `/login` and `/register`; successful customer authentication opens the protected dashboard at `/`. It loads the signed-in profile from `GET /api/auth/me` and revalidates the session after refresh. The access token stays in tab-scoped `sessionStorage` and is cleared by sign out. During local development, Vite proxies `/api` to the API at `http://localhost:3000`; set `VITE_API_BASE_URL` when the API is hosted elsewhere.

## Workspace commands

- `npm run build` builds both applications.
- `npm test` runs API unit and HTTP integration tests.
- `npm run lint` checks both applications.
- `npm run db:migrate` creates/applies a local Prisma migration.

## Orders

`POST /api/orders` requires a customer bearer token and an `Idempotency-Key` header (up to 255 characters). The body contains `restaurantId` and a non-empty `items` array. Each item contains `itemName`, `quantity` (1–100), and `unitPricePaise`; the server calculates `totalPaise` and always creates the order as `PLACED`. Reuse of a key by the same customer returns the original order, including when concurrent requests race. Prices are accepted as integer paise because this foundation has no restaurant menu/catalog model yet.

`POST /api/orders/:id/status` accepts `{ "status": "..." }`. Restaurant users may move their own restaurant’s orders from `PLACED` to `ACCEPTED` and `ACCEPTED` to `READY`. Only an actively assigned rider may move an order from `READY` to `PICKED_UP` and `PICKED_UP` to `DELIVERED`. A `READY` transition enqueues an idempotent BullMQ dispatch job on Redis (`REDIS_URL`, default `redis://localhost:6379`). Dispatch is handled by a queue worker, not by the controller.

Cancellation rule: customers may cancel only while an order is `PLACED`; restaurants may cancel while it is `PLACED` or `ACCEPTED`. No cancellation is allowed after the restaurant marks an order `READY`, and riders cannot cancel orders. Cancellation is not currently exposed by the status endpoint because its required transition payload only advances through the delivery lifecycle; a dedicated cancellation endpoint can be added when order cancellation is surfaced to clients.

## Live order tracking

`GET /api/orders/:id` returns an order only to its owning customer. `GET /api/orders/:id/track` returns the current status, assigned rider ID, most recent fresh rider coordinates, and ETA when available. Both endpoints require `Authorization: Bearer <access-token>`.

Connect a Socket.IO client to `/tracking` on the API origin and provide the same access token in `auth: { token }` (or as an `Authorization: Bearer <token>` handshake header). Tokens are verified with the API JWT issuer and audience settings; missing or invalid tokens receive `tracking:error` with `UNAUTHORIZED` and are disconnected.

Send `tracking:subscribe` with `{ "orderId": "<uuid>" }`. The server verifies that the token belongs to the order's customer before joining the private `order:<uuid>` room. The acknowledgement is `{ ok: true, orderId, status, riderId, location, etaMinutes }`. Failed ownership checks return `{ ok: false, error: "FORBIDDEN" }`; missing orders return `ORDER_NOT_FOUND`. `tracking:unsubscribe` with the order ID leaves that room. Clients should reauthenticate and resubscribe after reconnect; room membership is per connection and is not restored automatically.

Room events are `tracking:location` (`orderId`, `riderId`, `latitude`, `longitude`, `etaMinutes`, `updatedAt`) and `order:status` (`orderId`, `status`, `updatedAt`). Only active assignments receive rider location broadcasts. Rider writes still use authenticated `POST /api/riders/:id/location`; the rider must own that rider profile.

ETA is recalculated on every accepted rider location update using Haversine straight-line distance to the restaurant coordinates, a fixed 25 km/h travel speed, and a 5 minute handling buffer, rounded up and bounded to at least one minute. The current schema has no customer delivery coordinates, so this is a provisional distance estimate rather than a route-aware customer doorstep ETA. The REST snapshot provides `null` ETA unless the order is `PICKED_UP` and a fresh rider location exists.
