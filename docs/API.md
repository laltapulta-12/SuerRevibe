# Super-Revibe API Guide (Frontend Integration)

- **Integrated Website:** `http://localhost:4000/`
- **API Base URL:** `http://localhost:4000/api/v1`
- **Interactive Swagger UI:** `http://localhost:4000/api/docs`
- **OpenAPI 3.1 JSON:** `http://localhost:4000/api/openapi.json`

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

## Authentication Flow

1. **Login or Register**: send credentials via `fetch(..., { credentials: 'include' })`.
   - Store `data.accessToken` **in memory** (never `localStorage`). It expires in **15 minutes**.
   - The server sets an `HttpOnly`, `SameSite=Lax` refresh cookie (`sr_refresh`) scoped to `/api/v1/auth`.
2. **Authenticated requests**: attach header `Authorization: Bearer <accessToken>`.
3. **Token refresh**: on `401`, call `POST /api/v1/auth/refresh` with `credentials: 'include'`.
   - The refresh cookie is **rotated** on every call. Reusing a rotated token revokes the entire session family.
4. **Logout**: call `POST /api/v1/auth/logout` with `credentials: 'include'`.

> **Note on same-origin vs separate host:** When using the built-in frontend at `http://localhost:4000/`, use relative `/api/v1` paths (already configured in `public/app.js`). If hosting a separate frontend, match hostnames (`localhost` vs `127.0.0.1` are different cookie sites) and include the origin in `CORS_ORIGINS`.

## Monetary Values

All prices, discounts, and totals are stored as **integer paisa** (`100 paisa = 1 BDT`). API responses include both:
- `*Minor`: integer paisa (e.g., `150000`) — use this for exact comparisons and requests.
- `*Bdt`: formatted BDT string (e.g., `"1500.00"`) — use this for display.

Input endpoints accept either `priceMinor` / `amountMinor` or `priceBdt` / `amountBdt`.

## Key Business Flows

### Manual Payment Approval Flow
1. Student validates optional coupon: `POST /coupons/validate`.
2. Student creates an order: `POST /orders` `{ "courseIds": ["..."], "couponCode": "WELCOME10" }`.
   - Server computes prices & discounts, reserves the coupon, sets a 48-hour hold (`expiresAt`).
   - If the total is `0` (free or 100%-off coupon), the order is fulfilled and enrollments activate **immediately**.
3. Student optionally uploads screenshot: `POST /uploads` (multipart, `folder=payments`, `file=<image>`), receiving `data.storageKey`.
4. Student submits payment proof: `POST /payments` `{ "orderId", "method": "BKASH", "transactionId": "BKS...", "senderPhone": "017...", "amountMinor": 135000, "screenshotKey": "..." }`.
5. Admin reviews pending payments: `GET /admin/payments?status=PENDING`.
6. Admin approves (`POST /payments/:id/approve`) or rejects (`POST /payments/:id/reject`).
   - Approval is atomic: locks payment & order, approves payment, marks order `PAID`, redeems coupon, upserts enrollments, writes audit log, creates student notification.
   - Rejection leaves the order `PENDING` so the student can resubmit a corrected payment (even with the same `transactionId`).

### Permission Matrix

| Capability | Anonymous | Student | Instructor (Owner) | Instructor (Other) | Admin |
|------------|-----------|---------|--------------------|--------------------|-------|
| Browse published courses & preview lessons | Yes | Yes | Yes | Yes | Yes |
| View paid lesson video / resources | No | Enrolled only | Yes | No | Yes |
| List own draft/published/archived courses (`/courses/mine`) | No | No | Own only | Own only | All |
| List enrolled students (`/courses/:courseId/enrollments`) | No | No | Own course | No | Yes |
| Create / publish / edit course | No | No | Own only | No | Yes |
| Assign instructors | No | No | No | No | Yes |
| Submit assignment / start quiz | No | Enrolled only | No | No | No |
| List own submissions (`/assignments/me/submissions`) & quiz attempts (`/quizzes/:id/attempts/me`) | No | Own only | No | No | No |
| Grade assignment | No | No | Own course | No | Yes |
| See quiz `isCorrect` before submit | No | Never | Yes | No | Yes |
| Review course | No | Enrolled only | No | No | No |
| Read/mark own notifications (`/notifications`) | No | Own only | Own only | Own only | Own only |
| Approve / reject payments | No | No | No | No | Yes |
| Admin dashboard / reports / users / coupons | No | No | No | No | Yes |

### Complete Endpoint Groups (see `/api/docs` for full schemas)
- **Health:** `GET /health`, `GET /health/ready`
- **Auth:** `POST /auth/register`, `/auth/login`, `/auth/refresh`, `/auth/logout`, `/auth/logout-all`, `/auth/change-password`, `GET /auth/me`
- **Users:** `GET /users/me`, `PATCH /users/me`, `GET /users/:id`, `PATCH /users/:id/instructor-profile`
- **Academic:** `GET/POST /institutions`, `/departments`, `/semesters`
- **Categories:** `GET/POST /categories`, `PATCH/DELETE /categories/:id`
- **Courses:** `GET /courses`, `GET /courses/mine`, `GET /courses/:slug`, `POST /courses`, `PATCH/DELETE /courses/:id`, `POST /courses/:id/publish|unpublish|archive`, `POST /courses/:id/instructors`, `DELETE /courses/:id/instructors/:instructorId`
- **Sections, Lessons & Resources:** `POST /courses/:courseId/sections`, `PATCH/DELETE /sections/:id`, `POST /sections/:sectionId/lessons`, `GET/PATCH/DELETE /lessons/:id`, `POST /lessons/:lessonId/resources`, `DELETE /resources/:id`
- **Enrollments:** `POST /courses/:courseId/enroll`, `GET /courses/:courseId/enrollments`, `GET /enrollments/me`, `GET /enrollments/:id`
- **Coupons:** `POST /coupons/validate`, `POST/GET /coupons`, `GET/PATCH/DELETE /coupons/:id`
- **Orders:** `POST /orders`, `GET /orders/me`, `GET /orders/:id`, `POST /orders/:id/cancel`
- **Payments:** `POST /payments`, `GET /payments/:id`, `POST /payments/:id/approve|reject`
- **Assignments:** `POST/GET /courses/:courseId/assignments`, `GET /assignments/me/submissions`, `GET/PATCH /assignments/:id`, `POST /assignments/:id/submit`, `GET /assignments/:id/submissions`, `GET /submissions/:id`, `PATCH /submissions/:id/grade`
- **Quizzes:** `POST/GET /courses/:courseId/quizzes`, `GET /quizzes/:id`, `POST /quizzes/:id/questions`, `POST /quizzes/:id/attempts`, `GET /quizzes/:id/attempts/me`, `POST /quiz-attempts/:id/submit`, `GET /quiz-attempts/:id/result`
- **Progress:** `POST /lessons/:lessonId/complete`, `GET /courses/:courseId/progress`
- **Reviews & Wishlists:** `POST/GET /courses/:courseId/reviews`, `PATCH/DELETE /reviews/:id`, `GET /wishlist`, `POST/DELETE /wishlist/:courseId`
- **Notifications:** `GET /notifications`, `PATCH /notifications/:id/read`, `POST /notifications/read-all`
- **Uploads:** `POST /uploads`, `POST /uploads/presign`, `GET /uploads/local-download` (dev local provider only)
- **Admin:** `GET /admin/dashboard`, `/admin/users`, `/admin/courses`, `/admin/orders`, `/admin/payments`, `/admin/reports`, `/admin/audit-logs`, `PATCH /admin/users/:id/status`, `PATCH /admin/users/:id/roles`
