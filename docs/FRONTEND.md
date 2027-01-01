# Frontend Guide (`public/`)

SuperRevibe ships a **zero-build vanilla HTML/CSS/JavaScript frontend** served directly by the Express server from `public/`. Because the frontend and backend share the same origin (`http://localhost:4000` locally, or your production domain), HttpOnly refresh cookies work seamlessly with no extra CORS configuration or separate dev server.

## Files

| File | Purpose |
|------|---------|
| [public/index.html](../public/index.html) | Landing page (`#home`, `#tracks`, `#courses`, `#why-us`, `#founders`), Auth modal, Course Detail/Player/Checkout modal, Role-Aware Dashboard modal, toast stack, footer. |
| [public/styles.css](../public/styles.css) | Brand palette (`#6558e8`, `#8d5cf6`, `#15213b`), responsive breakpoints (`900px`, `700px`, `430px`), modals, video player wrapper, KPI cards, badges, progress bars, and toast notifications. |
| [public/app.js](../public/app.js) | ES module API client wired to `/api/v1/*`. Handles session restore, token refresh, XSS escaping (`esc()`), course search/filtering, YouTube embeds, checkout/coupons/payments, assignments, quizzes, progress, reviews, wishlists, notifications, Instructor Studio, and Admin Panel. |

## Security Practices in the Frontend

- **No inline `<script>` or `onclick` handlers:** Allows Helmet CSP to enforce `script-src 'self'`.
- **HTML escaping (`esc()`):** Every value rendered from the API into template literals is escaped to prevent XSS.
- **In-memory access token:** The 15-minute JWT is stored only in `state.accessToken` (never `localStorage`). On page reload, `refreshSession()` silently calls `POST /api/v1/auth/refresh` using the HttpOnly `sr_refresh` cookie (`credentials: 'include'`).
- **Automatic 401 retry:** `apiFetch()` refreshes the access token once on `401` and retries the request transparently.
- **Privacy-enhanced video player:** Uses `https://www.youtube-nocookie.com/embed/<id>` (explicitly allow-listed in Helmet's `frame-src`).

## Features by User State

| View / Role | Capabilities |
|-------------|--------------|
| **Guest** | Browse landing page, search & filter live published courses (`All`, `CSE`, `SWE`, `Skill`, `Free`), watch preview lessons, view reviews, Register / Log in. |
| **Student** | Enroll in free courses, validate coupons, create orders, submit manual bKash/Nagad/Rocket payments with optional screenshot upload, watch enrolled YouTube lessons, mark lessons complete, submit assignments with file attachments, take auto-graded quizzes, manage wishlist, post reviews, read/dismiss notifications. |
| **Instructor** | All Student views + **Instructor Studio** tab to list own draft/published/archived courses (`GET /api/v1/courses/mine`), create new draft courses, and publish/unpublish courses. |
| **Admin** | All Instructor views + **Admin Panel** tab showing platform KPIs (students, published courses, pending payments, verified revenue) and one-click **Approve / Reject** actions on pending manual payments. |

## Using a Separate Frontend Framework Later

The frontend only talks to `/api/v1/*`. To move to React, Vue, Next.js, or a separate static host later:
1. Keep `/api/v1/*` unchanged.
2. Add your frontend origin to `CORS_ORIGINS` in `.env` (no `*` wildcard).
3. Send requests with `credentials: 'include'` and `Authorization: Bearer <accessToken>`.
4. If the frontend and API live on different parent domains, set `COOKIE_SAMESITE=none` and `COOKIE_SECURE=true` (and add a CSRF token header check).
