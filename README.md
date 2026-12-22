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

Dispatch, payment, and tracking business behavior is intentionally not included in this foundation stage.
