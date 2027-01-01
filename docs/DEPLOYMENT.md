# Deployment Guide

## Where Does the Database Live in Production?

**Not on your laptop.** Your local PostgreSQL (`revibe_dev`) is only for development and testing. When published, you do **not** keep your laptop on 24/7. Everything runs in the cloud:

```text
Student Browser
      ↓ (HTTPS)
Cloud App Host (Render / Railway / Fly.io / VPS running Dockerfile)
  ├── Managed Cloud PostgreSQL (24/7 — Neon / Railway Postgres / Render Postgres / AWS RDS)
  └── Private Cloud Object Storage (Cloudflare R2 / AWS S3 / DigitalOcean Spaces)
```

- **App + Frontend:** One container serves both the website (`/`) and the API (`/api/v1/*`).
- **Database:** Provision a managed PostgreSQL 15+ instance, paste its `DATABASE_URL` into the host's environment variables, and run `npm run prisma:deploy` once per release.
- **Files:** Private S3-compatible bucket for assignment submissions, lesson resources, and payment screenshots.

## 1. Prerequisites
- Node.js 24 LTS or 26 LTS (or Docker using the included [Dockerfile](../Dockerfile))
- Managed PostgreSQL 15+ (with SSL and automated backups)
- Private S3-compatible object storage bucket
- HTTPS reverse proxy / platform TLS

## 2. Required Production Environment Variables

| Variable | Description |
|----------|-------------|
| `NODE_ENV` | `production` |
| `PORT` | Server port (e.g., `4000`) |
| `API_PUBLIC_URL` | Public HTTPS URL (e.g., `https://superrevibe.com`) |
| `DATABASE_URL` | Cloud PostgreSQL connection string (`?sslmode=require` recommended) |
| `CORS_ORIGINS` | Comma-separated exact HTTPS origins (never `*`) |
| `LOG_LEVEL` | `info` or `warn` |
| `TRUST_PROXY` | Number of trusted reverse proxies (`1` on Render/Railway/Nginx) |
| `JWT_ACCESS_SECRET` | Random secret, 32+ characters (`node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`) |
| `JWT_ACCESS_TTL` | `15m` (recommended) |
| `JWT_REFRESH_TTL_DAYS` | `14` (recommended) |
| `COOKIE_SAMESITE` | `lax` (same-origin / same parent site) or `none` (requires `COOKIE_SECURE=true`) |
| `COOKIE_DOMAIN` | Optional parent domain (e.g., `.superrevibe.com`) |
| `ORDER_HOLD_HOURS` | `48` (default) |
| `STORAGE_PROVIDER` | `s3` |
| `S3_ENDPOINT` | Provider endpoint (for R2/MinIO/Spaces; omit for AWS S3) |
| `S3_REGION` | Region (`auto` for R2, `ap-southeast-1` for AWS) |
| `S3_BUCKET` | Private bucket name (public access disabled) |
| `S3_ACCESS_KEY_ID` | Scoped bucket access key |
| `S3_SECRET_ACCESS_KEY` | Scoped bucket secret key |
| `S3_FORCE_PATH_STYLE` | `true` for MinIO, `false` for AWS/R2 |

## 3. Build & Migrate Steps

### Docker Container (recommended — includes `public/` frontend)
```bash
docker build -t super-revibe .
docker run --rm --env-file .env.production super-revibe npx prisma migrate deploy
docker run -d --name super-revibe --env-file .env.production -p 4000:4000 super-revibe
```

### Direct Node.js
```bash
npm ci
npm run prisma:deploy   # applies committed prisma/migrations non-interactively
npm run build           # generates Prisma client & compiles TypeScript to dist/
npm start               # runs node dist/server.js (serves UI + API)
```

> **Never run `prisma:seed` in production.** The seed script refuses to run when `NODE_ENV=production`.

## 4. Object Storage Setup (Cloudflare R2 / AWS S3 / MinIO)
1. Create a **private** bucket (block public read/list).
2. Scope IAM credentials strictly to `s3:PutObject`, `s3:GetObject`, and `s3:DeleteObject` on that bucket.
3. If using browser direct presigned uploads (`POST /api/v1/uploads/presign`), enable bucket CORS for `PUT` from your frontend HTTPS origin with `Content-Type`.

## 5. Health Checks & Monitoring
- **Liveness:** `GET /api/v1/health` (returns `200`)
- **Readiness:** `GET /api/v1/health/ready` (verifies PostgreSQL; `200` ready, `503` unavailable)
- Logs are structured JSON via Pino with sensitive headers/tokens redacted.

## 6. Future Payment Gateways (bKash / Nagad / Rocket)
Add adapters under `src/modules/payments/gateways/` for checkout creation and signed webhook verification. Once verified, call the shared `fulfillOrderInTx()` helper in `src/services/fulfillment.ts` inside a PostgreSQL transaction — enrollments, coupon redemption, audit logs, and notifications stay identical.
