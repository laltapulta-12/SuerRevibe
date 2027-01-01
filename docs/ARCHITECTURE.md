# Architecture

SuperRevibe is a **full-stack modular monolith** combining a zero-build HTML/CSS/JS frontend (`public/`) and a TypeScript/Express 5/Prisma 7 REST API (`src/`), backed by PostgreSQL and configurable S3-compatible object storage.

```mermaid
flowchart LR
  U["Student / Instructor / Admin Browser"] -->|HTTPS| S["Express 5 Server (Dockerfile / Node 24+)"]
  S -->|"/"| FE["Static Frontend (public/)"]
  S -->|"/api/docs"| SW["Swagger UI (OpenAPI 3.1)"]
  S -->|"/api/v1/*"| API["Modular REST API (src/modules/*)"]
  API --> DB[("PostgreSQL 15+ (Cloud Managed in Prod)")]
  API --> OBJ[("S3 / Cloudflare R2 / MinIO (Private Bucket)")]
  FE -.->|"youtube-nocookie.com iframe"| YT["YouTube Hosted Lectures"]
```

## Project Structure

```text
├── Dockerfile              # Multi-stage non-root production container
├── docker-compose.yml      # Local Postgres 17 + optional MinIO (--profile storage)
├── public/                 # Integrated frontend (served at /)
│   ├── index.html
│   ├── styles.css
│   └── app.js
├── prisma/
│   ├── schema.prisma       # 35-model Prisma 7 schema (UUID v7, integer paisa)
│   ├── sql/constraints.sql # Extra CHECK constraints & PL/pgSQL triggers
│   ├── migrations/         # Committed SQL migrations (init + constraints)
│   └── seed.ts             # Development sample data (refuses production)
├── scripts/
│   ├── add-constraints-migration.mjs
│   └── migrate-test-db.mjs
└── src/
    ├── app.ts              # Express factory (Helmet CSP, CORS, static UI, Swagger, routers)
    ├── server.ts           # Runtime bootstrap, storage selection, graceful shutdown
    ├── config/             # Zod env validation & Pino logger with redaction
    ├── middlewares/        # Auth JWT/RBAC, error handler, rate limits, multer upload
    ├── services/           # Prisma client, access guards, audit/notifications, fulfillment, storage
    ├── modules/            # 18 feature modules (auth, users, academic, categories, courses,
    │                       #   lessons, enrollments, coupons, orders, payments, assignments,
    │                       #   quizzes, progress, reviews, wishlists, notifications, uploads, admin, health)
    ├── openapi/spec.ts     # OpenAPI 3.1 specification
    ├── types/              # Express augmentation & AppContext
    └── utils/              # AppError, crypto, money, normalize, pagination, response
```

## Key Technical Decisions

- **Prisma 7 (`~7.10.0`), not 8.** Pinned to the 7.x line with `@prisma/adapter-pg` and `partialIndexes` preview feature.
- **UUID v7 primary keys** across tables for safe external exposure and index locality.
- **Integer paisa money storage (`100 paisa = 1 BDT`)** eliminates floating-point rounding bugs.
- **Coupon reservation lifecycle (`RESERVED -> REDEEMED | RELEASED`)** with PostgreSQL `SELECT ... FOR UPDATE` row locking prevents concurrent overselling.
- **Single fulfillment entry point (`fulfillOrderInTx`)**: used today by manual admin approval and 100%-off coupons, designed so future bKash, Nagad, or Rocket gateway webhooks call the exact same transaction helper.
- **Pluggable object storage (`STORAGE_PROVIDER=local | s3`)**: uses local HMAC-signed files during development and switches to AWS S3 / Cloudflare R2 / MinIO in production via environment variables only.
- **YouTube lecture videos**: validates and stores canonical 11-character video IDs only; embeds via `youtube-nocookie.com`.
- **Single-service deployment:** serving `public/` from Express simplifies local dev and cloud hosting while keeping `/api/v1/*` decoupled for any future standalone frontend.
