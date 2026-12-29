# Testing Guide

## Test Suites

- **Unit tests (`npm test`)**: Run with Vitest against pure logic and app middleware (`env`, `app` security headers/error envelope, `money`, `normalize`, `storage`). No database required.
- **Integration tests (`npm run test:integration`)**: Run serially against a dedicated PostgreSQL database whose name **must end in `_test`** (`TEST_DATABASE_URL`). Scripts refuse to run against any database not ending in `_test`.

## Coverage Areas

### Unit tests
- Environment validation (missing DB URL, weak JWT secret, wildcard CORS, S3 creds, SameSite/Secure cookie rules)
- Foundation HTTP tests (security headers, 503 readiness masking, 404/invalid JSON envelope, CORS rejection, error hiding)
- Money helpers (BDT to paisa conversion, percentage & fixed discounts, caps)
- Normalization helpers (email, coupon code, transaction ID, slug, YouTube ID extraction & host validation)
- Storage helpers (filename sanitization, UUID key generation, MIME & size rejection, path traversal prevention)

### Integration tests
- Database constraints (`constraints.test.ts`): duplicate enrollments, normalized email, partial unique payment index & resubmission after rejection, cross-user payment FK, cross-course quiz section trigger
- End-to-end API flows (`api.test.ts`):
  - Auth: register, duplicate email, login, invalid credentials, `/auth/me`, refresh rotation, reuse detection revoking family, logout, password change
  - Authorization: student blocked from admin routes, instructor blocked from another instructor's course, unenrolled student blocked from paid lessons, student blocked from another student's submission
  - Courses & enrollments: create, publish, search/filter/pagination, free enrollment, duplicate enrollment blocked, paid direct enrollment returns 402
  - Coupons & concurrency: valid, expired, inactive, min order, course restriction, concurrent `maxUses` protection
  - Orders & payments: create order, 100%-off instant fulfillment, submit payment, amount mismatch, admin reject & resubmit, admin approve + automatic enrollment, duplicate approval returns 409
  - Assignments: submit, deadline/late rejection, grading bounds, unauthorized access
  - Quizzes: answer secrecy (`isCorrect` never leaked before submit), attempt limits, `MCQ_SINGLE` & `MCQ_MULTIPLE` auto-grading, passing score, result secrecy while in progress
  - Progress, reviews & wishlist: lesson completion, completion % calculation, enrolled-only review, duplicate review blocked, wishlist add/list/remove
  - Admin: dashboard KPIs, revenue reporting, user deactivation revoking access

## Running Tests

```powershell
npm test
npm run test:integration
```
