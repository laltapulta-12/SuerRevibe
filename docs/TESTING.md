# Testing Guide

## Test Suites

- **Unit tests (`npm test`):** 3 files, **17 tests**. Run with Vitest without requiring a database.
- **Integration tests (`npm run test:integration`):** 2 files, **10 tests**. Run serially against a dedicated PostgreSQL database whose name **must end in `_test`** (`TEST_DATABASE_URL`). Scripts refuse to run against any database not ending in `_test`.

## Coverage Areas

### Unit tests (17/17)
- `env.test.ts` (5): defaults/CORS split, required DB URL & JWT secret, wildcard CORS rejection, S3 credentials requirement, `SameSite=none` requires `COOKIE_SECURE=true`.
- `app.test.ts` (6): liveness + security headers, 503 readiness masking, 404/invalid JSON envelopes, CORS rejection, `/` serves integrated frontend with CSP allowing `youtube-nocookie.com`, unexpected error masking.
- `utils.test.ts` (6): BDT-to-paisa conversion, percentage discount with cap, fixed discount cap, normalization (email/coupon/trx/slug), YouTube video ID extraction & host validation, storage filename sanitization/key validation/MIME & size rejection.

### Integration tests (10/10)
- `constraints.test.ts` (5): duplicate enrollment rejected, non-lowercase email rejected, one open payment per order & resubmission after rejection, cross-user payment FK rejected, cross-course quiz section trigger rejected.
- `api.test.ts` (5 comprehensive end-to-end flows):
  - Auth: register (ignores spoofed role), duplicate email, login, invalid credentials, `/auth/me`, refresh rotation, reuse detection revoking family.
  - Authorization & OpenAPI: student blocked from admin, unauthenticated blocked, OpenAPI 3.1 JSON valid.
  - Academic/courses/lessons/enrollments: institutions, categories, course creation, cross-instructor edit blocked, YouTube URL extraction, publish, preview vs locked paid lesson gating, direct paid enroll returns 402, free enroll + duplicate blocked, search & pagination.
  - Commerce & concurrency: limited coupon concurrency (`FOR UPDATE`, exactly 1 wins `[201, 409]`), expired coupon, amount mismatch, reject & resubmit same transaction ID, approve + atomic enrollment, duplicate approval 409, unlocked paid lesson access.
  - Learning, engagement, dashboards & admin: assignment multipart PDF upload, cross-student submission blocked, grading bounds, quiz `MCQ_SINGLE` & `MCQ_MULTIPLE` auto-grading + answer secrecy (`isCorrect` never leaked before submit), attempt limits, progress % based on required lessons only, enrolled-only reviews + duplicate blocked, wishlist add/list/remove, `GET /courses/mine`, `GET /courses/:courseId/enrollments` (+ cross-instructor 403), `GET /assignments/me/submissions`, `GET /quizzes/:id/attempts/me`, `/notifications` list/read/read-all, admin dashboard KPIs & reports, user deactivation immediate revocation.

## Running Tests

```powershell
npm run lint
npm run typecheck
npm test
npm run test:integration
npm run build
```
