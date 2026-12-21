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

## Workspace commands

- `npm run build` builds both applications.
- `npm test` runs API unit tests.
- `npm run lint` checks both applications.
- `npm run db:migrate` creates/applies a local Prisma migration.

Dispatch, payment, and tracking business behavior is intentionally not included in this foundation stage.
