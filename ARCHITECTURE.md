# Tomato Live architecture

## System shape

```text
React + TypeScript (Vite) ──HTTP / Socket.IO──> NestJS API
                                                  ├── PostgreSQL (Prisma, source of truth)
                                                  └── Redis (BullMQ + GEO + ephemeral state)
```

The monorepo uses npm workspaces. `apps/api` contains the modular NestJS service and Prisma schema; `apps/web` contains the customer-facing React app. Deploy the web workspace to Vercel, the API to Render, PostgreSQL to Neon, and Redis to Redis Cloud. Local PostgreSQL and Redis are provided by Docker Compose.

## Backend module boundaries

- **Auth** validates credentials and issues/verifies JWTs.
- **Users** owns identities and role policy; **Customers**, **Restaurants**, and **Riders** own their domain profiles.
- **Orders** owns order lifecycle and persisted order data.
- **Dispatch** owns assignment policy and BullMQ producers/workers. An order READY transition enqueues work; the worker chooses/claims a rider. PostgreSQL transactions and uniqueness/conditional updates enforce one assignment and rider capacity; Redis GEO narrows nearby candidates but is not authoritative.
- **Payments** owns provider webhook verification and idempotent payment state transitions.
- **Tracking** ingests rider coordinates and broadcasts order updates through Socket.IO; Redis GEO is the current-position index and PostgreSQL stores durable state as needed.
- **AI Support** grounds responses in authorized database lookups and does not treat model output as a source of truth.
- **Health** exposes service readiness/liveness checks.

Controllers handle transport and DTO validation, services coordinate use cases, repositories isolate persistence, and workers execute asynchronous jobs. Queue jobs must be idempotent and safe to retry. API errors are normalized centrally and logs use structured output.

## Initial implementation stage

This foundation creates the workspaces, local infrastructure, Prisma setup, environment examples, and minimal liveness endpoints. Dispatch, payments, tracking, authentication, and AI behavior remain later stages. Health endpoints initially confirm that each app process is responding; dependency readiness checks will be added when those clients are introduced.

## Capacity and correctness decisions

50,000 orders/day averages about 0.58 orders/second, but traffic is bursty. Keep HTTP requests short and move dispatch to BullMQ. PostgreSQL is the final authority for assignment and capacity, while Redis GEO supports fast spatial candidate lookup. Add measured indexes, worker concurrency, queue retention, and observability as realistic load data becomes available.
