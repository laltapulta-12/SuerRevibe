# Architecture

A **modular monolith** following `routes -> services -> Prisma`. Controllers/routes handle HTTP concerns (Zod validation, status codes, cookies, envelopes), while services contain business rules, authorization checks, and database transactions.

## Project Structure

```text
src/
├── app.ts                  # Express app factory (security, CORS, Swagger, all routers)
├── server.ts               # Runtime bootstrap, storage selection, graceful shutdown
├── config/
│   ├── env.ts              # Zod-validated environment configuration
│   └── logger.ts           # Pino logger with sensitive-field redaction
├── middlewares/
│   ├── auth.ts             # JWT verification, requireAuth, optionalAuth, requireRoles
│   ├── error-handler.ts    # Consistent error envelopes + Prisma/PG/Zod mapping
│   ├── rate-limit.ts       # Auth & API rate limiters
│   └── upload.ts           # Multer memory upload middleware
├── services/
│   ├── prisma.ts           # Prisma 7 + pg adapter factory
│   ├── access.ts           # Role, course ownership, and enrollment guards
│   ├── audit.ts            # Audit logs and in-app notifications
│   ├── fulfillment.ts      # Atomic order fulfillment & expired-order release
│   └── storage.ts          # S3-compatible + local signed storage abstraction
├── modules/
│   ├── health/             # Liveness & PostgreSQL readiness checks
│   ├── auth/               # Register, login, refresh rotation, logout, password change
│   ├── users/              # Profile & instructor profile management
│   ├── academic/           # Institutions, departments, semesters
│   ├── categories/         # Course categories CRUD
│   ├── courses/            # Course CRUD, publish/unpublish/archive, instructor assignment
│   ├── lessons/            # Sections, YouTube lessons, resources (paid content gated)
│   ├── enrollments/        # Direct free enrollment & enrollment listing
│   ├── coupons/            # Coupon CRUD, validation, row-locked reservation logic
│   ├── orders/             # Order creation, 100%-off auto-fulfillment, cancellation
│   ├── payments/           # Manual payment submission, admin approve/reject
│   ├── assignments/        # Assignment CRUD, multipart submissions, grading
│   ├── quizzes/            # Quiz CRUD, MCQ_SINGLE/MULTIPLE, auto-grading, answer secrecy
│   ├── progress/           # Lesson completion & required-lesson % calculation
│   ├── reviews/            # Enrolled-only reviews & ratings
│   ├── wishlists/          # Student course wishlists
│   ├── uploads/            # Direct upload, S3 presign, HMAC-signed local download
│   └── admin/              # KPIs, user/course/order/payment admin, reports, audit logs
├── openapi/spec.ts         # OpenAPI 3.1 specification
├── types/                  # Express augmentation & AppContext
└── utils/                  # AppError, crypto, money, normalize, pagination, response
```

## Key Technical Decisions

- **Prisma 7 (`~7.10.0`), not 8.** Kept on the 7.x LTS line with `@prisma/adapter-pg` and `partialIndexes` preview feature.
- **UUID v7 primary keys** across all tables for safe external exposure and index locality.
- **Integer paisa money storage (`100 paisa = 1 BDT`)** — eliminates floating-point rounding bugs; APIs return both `*Minor` integers and `*Bdt` formatted strings.
- **Coupon reservation model (`RESERVED -> REDEEMED | RELEASED`)** with PostgreSQL `SELECT ... FOR UPDATE` row locking prevents pending orders from overselling limited coupons under concurrency.
- **Single fulfillment entry point (`fulfillOrderInTx`)**: used today by manual admin approval and 100%-off coupons, and ready to be called by future bKash, Nagad, or Rocket gateway webhook handlers.
- **Pluggable storage (`STORAGE_PROVIDER=local | s3`)**: works seamlessly on local dev without Docker/MinIO, and switches to AWS S3 / Cloudflare R2 / MinIO via environment variables alone.
- **YouTube lecture videos**: validates and stores canonical 11-character video IDs only, never video binaries.
