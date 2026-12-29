# Super-Revibe API Guide (Frontend Integration)

Base URL (local development): `http://localhost:4000/api/v1`

Interactive Swagger UI: `http://localhost:4000/api/docs`

OpenAPI 3.1 JSON: `http://localhost:4000/api/openapi.json`

## Response Envelopes

### Success
```json
{
  "success": true,
  "message": "Course retrieved successfully",
  "data": {}
}
```

### Paginated Success
```json
{
  "success": true,
  "data": [],
  "pagination": { "page": 1, "limit": 20, "total": 100, "totalPages": 5 }
}
```

### Error
```json
{
  "success": false,
  "message": "You are not enrolled in this course",
  "error": { "code": "COURSE_ACCESS_DENIED" }
}
```

## Authentication Flow (HTML / CSS / JS)

1. **Login or Register**: send credentials via `fetch(..., { credentials: 'include' })`.
   - Store `data.accessToken` **in memory** (or short-lived state). It expires in **15 minutes**.
   - The server sets an `HttpOnly`, `SameSite=Lax` refresh cookie (`sr_refresh`) scoped to `/api/v1/auth`.
2. **Authenticated requests**: attach header `Authorization: Bearer <accessToken>`.
3. **Token refresh**: on `401 INVALID_TOKEN`, call `POST /api/v1/auth/refresh` with `credentials: 'include'`.
   - The refresh cookie is **rotated** on every call. Reusing a rotated token revokes the entire session family.
4. **Logout**: call `POST /api/v1/auth/logout` with `credentials: 'include'`.

> **Localhost note:** `localhost` and `127.0.0.1` are different cookie sites. Match the hostname used in your frontend URL with `CORS_ORIGINS` (e.g., `http://localhost:5500` talking to `http://localhost:4000`).

```js
// Minimal helper for the separate HTML/JS frontend
const API = 'http://localhost:4000/api/v1';
let accessToken = null;

async function apiFetch(path, options = {}) {
  const res = await fetch(`${API}${path}`, {
    ...options,
    credentials: 'include',
    headers: {
      ...(options.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      ...options.headers,
    },
  });
  return res.json();
}
```

## Monetary Values

All prices, discounts, and totals are stored as **integer paisa** (`100 paisa = 1 BDT`). API responses include both:
- `*Minor`: integer paisa (e.g., `150000`) — use this for exact comparisons.
- `*Bdt`: formatted BDT string (e.g., `"1500.00"`) — use this for display.

Input endpoints accept either `priceMinor` / `amountMinor` or `priceBdt` / `amountBdt`.

## Key Business Flows

### 1. Manual Payment Approval Flow
1. Student validates optional coupon: `POST /coupons/validate`.
2. Student creates an order: `POST /orders` `{ "courseIds": ["..."], "couponCode": "WELCOME10" }`.
   - The server calculates prices & discounts, reserves the coupon, and sets a 48-hour hold (`expiresAt`).
   - If the total is `0` (free or 100%-off coupon), the order is fulfilled and enrollments are activated **immediately**.
3. Student optionally uploads payment screenshot: `POST /uploads` (multipart, `folder=payments`, `file=<image>`), receiving `data.storageKey`.
4. Student submits payment proof: `POST /payments` `{ "orderId", "method": "BKASH", "transactionId": "BKS...", "senderPhone": "017...", "amountMinor": 135000, "screenshotKey": "..." }`.
5. Admin reviews pending payments: `GET /admin/payments?status=PENDING`.
6. Admin approves (`POST /payments/:id/approve`) or rejects (`POST /payments/:id/reject`).
   - Approval is atomic: locks payment & order, approves payment, marks order `PAID`, redeems coupon, upserts enrollments, writes audit log, notifies student.
   - Rejection leaves the order `PENDING` so the student can resubmit a corrected payment (even with the same `transactionId`).

### 2. Permission Matrix

| Capability | Anonymous | Student | Instructor (Owner) | Instructor (Other) | Admin |
|------------|-----------|---------|--------------------|--------------------|-------|
| Browse published courses & preview lessons | Yes | Yes | Yes | Yes | Yes |
| View paid lesson video / resources | No | Enrolled only | Yes | No | Yes |
| Create / publish / edit course | No | No | Own only | No | Yes |
| Assign instructors | No | No | No | No | Yes |
| Submit assignment / start quiz | No | Enrolled only | No | No | No |
| Grade assignment | No | No | Own course | No | Yes |
| See quiz `isCorrect` before submit | No | Never | Yes | No | Yes |
| Review course | No | Enrolled only | No | No | No |
| Approve / reject payments | No | No | No | No | Yes |
| Admin dashboard / reports / users / coupons | No | No | No | No | Yes |

### 3. YouTube Video Lectures

Instructors can pass either `youtubeUrl` (e.g., `https://www.youtube.com/watch?v=...`, `https://youtu.be/...`, `/embed/...`) or the 11-character `youtubeVideoId`. The backend validates and stores the canonical 11-character ID and returns `youtubeVideoId`, `youtubeUrl`, and privacy-enhanced `youtubeEmbedUrl` (`youtube-nocookie.com`).

### 4. Quiz Answer Secrecy

- `GET /quizzes/:id` and `POST /quizzes/:id/attempts` **never** include `isCorrect` for students.
- `GET /quiz-attempts/:id/result` returns `409 ATTEMPT_IN_PROGRESS` until the attempt is submitted.
- Supports `MCQ_SINGLE` (exactly 1 correct option) and `MCQ_MULTIPLE` (exact set match grading).

### 5. Complete Endpoint Summary

See Swagger UI at `/api/docs` for every parameter, request schema, and status code.
