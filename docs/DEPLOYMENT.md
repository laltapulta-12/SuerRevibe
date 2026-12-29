# Deployment Guide

## 1. Prerequisites
- Node.js 24 LTS or 26 LTS
- Managed PostgreSQL 15+ (with daily backups and SSL enabled)
- S3-compatible object storage (AWS S3, Cloudflare R2, DigitalOcean Spaces, or self-hosted MinIO)
- Reverse proxy (Nginx, Caddy, Cloudflare, or cloud load balancer) terminating HTTPS

## 2. Required Production Environment Variables

| Variable | Description |
|----------|-------------|
| `NODE_ENV` | `production` |
| `PORT` | Server port (e.g., `4000`) |
| `API_PUBLIC_URL` | Public HTTPS URL of the API (e.g., `https://api.superrevibe.com`) |
| `DATABASE_URL` | PostgreSQL connection string (`?sslmode=require` recommended) |
| `CORS_ORIGINS` | Comma-separated exact frontend HTTPS origins (never `*`) |
| `LOG_LEVEL` | `info` or `warn` |
| `TRUST_PROXY` | Number of trusted reverse proxies (`1` behind a single proxy/LB) |
| `JWT_ACCESS_SECRET` | Random secret, 32+ characters (`node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`) |
| `JWT_ACCESS_TTL` | `15m` (recommended) |
| `JWT_REFRESH_TTL_DAYS` | `14` (recommended) |
| `COOKIE_SAMESITE` | `lax` (same parent site) or `none` (requires `COOKIE_SECURE=true`) |
| `COOKIE_DOMAIN` | Optional parent domain (e.g., `.superrevibe.com`) |
| `ORDER_HOLD_HOURS` | `48` (default) |
| `STORAGE_PROVIDER` | `s3` |
| `S3_ENDPOINT` | Provider endpoint (required for R2/MinIO/Spaces; omit for AWS S3) |
| `S3_REGION` | Region (e.g., `auto` for R2, `ap-southeast-1` for AWS) |
| `S3_BUCKET` | Private bucket name (block public access) |
| `S3_ACCESS_KEY_ID` | Scoped bucket access key |
| `S3_SECRET_ACCESS_KEY` | Scoped bucket secret key |
| `S3_FORCE_PATH_STYLE` | `true` for MinIO, `false` for AWS/R2 |

## 3. Build & Migrate Steps

### Direct Node.js
```bash
npm ci
npm run prisma:deploy   # applies committed prisma/migrations without interactive prompts
npm run build           # generates Prisma client and compiles TypeScript to dist/
npm start               # runs node dist/server.js
```

### Docker Container (using included `Dockerfile`)
```bash
docker build -t super-revibe-api .
docker run -d --name super-revibe-api --env-file .env.production -p 4000:4000 super-revibe-api
# Run migrations during release step:
docker run --rm --env-file .env.production super-revibe-api npx prisma migrate deploy
```

> **Never run `prisma:seed` in production.** The seed script refuses to run when `NODE_ENV=production`.

## 4. Object Storage Configuration (S3 / Cloudflare R2 / MinIO)
1. Create a **private** bucket (disable public listing/read).
2. Configure CORS on the bucket if using `POST /api/v1/uploads/presign` from the browser (`PUT` allowed from frontend origin with `Content-Type` header).
3. Use an IAM key scoped strictly to `s3:PutObject`, `s3:GetObject`, and `s3:DeleteObject` on that bucket.

## 5. Health Checks & Monitoring
- **Liveness:** `GET /api/v1/health` (returns `200`)
- **Readiness:** `GET /api/v1/health/ready` (returns `200` when PostgreSQL responds, `503` otherwise)
- Logs are structured JSON via Pino; ship stdout to your log aggregator.

## 6. Future Payment Gateway Integration (bKash / Nagad / Rocket)
Add a new module under `src/modules/payments/gateways/` implementing checkout initiation and verified webhook handling. Once a gateway confirms payment, call the existing `fulfillOrderInTx()` helper in `src/services/fulfillment.ts` inside a PostgreSQL transaction — enrollments, coupon redemption, audit logs, and notifications are reused identically.
