# Security Controls

## Authentication & Sessions
- **Passwords:** Hashed with **Argon2id** (`memoryCost: 19456`, `timeCost: 2`, `parallelism: 1`). Plaintext passwords are never stored or logged.
- **Access tokens:** Short-lived (`15m`) HS256 JWT with `iss`, `aud`, and `typ: 'access'` verification. Kept in memory only on the frontend (never `localStorage`).
- **Refresh tokens:** 48 bytes CSPRNG opaque tokens; only their **SHA-256 hash** is stored in `refresh_sessions`. Delivered in an `HttpOnly`, `SameSite`, `Secure` (in production) cookie scoped to `/api/v1/auth`.
- **Rotation & reuse detection:** Every refresh atomically marks the old row `rotatedAt` using compare-and-set inside a transaction. Presenting a rotated token revokes the **entire session family** and writes an audit log.
- **Password change & account deactivation:** Immediately revoke all active refresh sessions.

## Authorization & IDOR Prevention
- Role-based access control (`STUDENT`, `INSTRUCTOR`, `ADMIN`) enforced by middleware.
- Self-registration **always** assigns `STUDENT`; client-supplied roles are ignored.
- Instructors can manage **only** courses they are assigned to via `course_instructors` (and view only their own courses via `GET /api/v1/courses/mine`).
- Students can access paid lessons, assignments, quizzes, and reviews **only** with an `ACTIVE` or `COMPLETED` enrollment.
- Students can view/modify **only** their own orders, payments, submissions, quiz attempts, notifications, and reviews.
- Quiz answer keys (`isCorrect`) are omitted from student-facing endpoints until after attempt submission.
- Non-public user fields (`email`, `phone`, `isActive`) are never exposed to other users.

## Commerce Integrity
- Server-side price & discount calculation in integer paisa (`price_minor`). Client-supplied prices, discounts, and payment statuses are ignored.
- `coupons` rows are locked with `SELECT ... FOR UPDATE` inside transactions during order creation to prevent concurrent over-redemption.
- `orders` and `payments` rows are locked with `SELECT ... FOR UPDATE` during payment approval/rejection.
- Partial unique indexes enforce at most one open (`PENDING`/`APPROVED`) payment per order and per `(method, transaction_id)`.
- Composite foreign key `(order_id, submitted_by)` -> `orders(id, user_id)` prevents paying for another user's order.
- CHECK constraints enforce normalized lowercase emails, uppercase coupon codes, uppercase transaction IDs, non-negative amounts, and balanced order totals (`total = subtotal - discount`).

## File Upload Safety
- Files are buffered with size limits (`STORAGE_MAX_FILE_BYTES`, default 10 MB) and allow-listed MIME types per folder.
- Client filenames are sanitized for display only; stored object keys are random UUIDs (`<folder>/<uuid>.<ext>`).
- Path traversal checks block invalid storage keys.
- Private files (assignment submissions, payment screenshots, lesson resources) are accessed only through short-lived S3 presigned URLs or HMAC-signed local URLs.

## HTTP, Frontend & Repository Hardening
- **Helmet CSP:** Enforces `script-src 'self'`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, and allows iframes only from `'self'` and `https://www.youtube-nocookie.com`. CSP is relaxed only on `/api/docs` for Swagger UI assets.
- **XSS prevention in `public/app.js`:** Zero inline `<script>` / event handlers; all dynamic API strings are escaped through `esc()`.
- **Strict CORS allow-list (`CORS_ORIGINS`);** wildcard `*` is rejected at startup.
- **Rate limiting** on all API routes and stricter limits on authentication endpoints.
- **Pino log redaction** hides `authorization`, `cookie`, `set-cookie`, passwords, and tokens.
- **Centralized error handler** never leaks stack traces, SQL errors, or secrets.
- **Git hygiene:** `.gitignore` and `.dockerignore` anchor `/uploads/`, `/dist/`, `/node_modules/`, `/src/generated/`, `/files.zip`, and `*.pdf`, while excluding `.env`.

## Known Limitations / Production Considerations
- Refresh cookie assumes frontend and API share a site (same origin by default). If moved to unrelated domains with `SameSite=None`, add an explicit CSRF token header check.
- Rate limiting currently uses in-memory storage; for multi-instance horizontal scaling, back `express-rate-limit` with Redis.
- Email verification and password reset email delivery require wiring an SMTP/email provider (e.g., Resend/SES).
- Local disk upload storage (`STORAGE_PROVIDER=local`) is for development only; use S3/R2/MinIO in production.
