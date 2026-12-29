# Milestone 0: audit of the V1 database design

Scope: `Super_Revibe_DB_v1.pdf` (ERD) and `SUPER.pdf` (PostgreSQL script). Findings come from
reading them; the original script was not executed. `F:\SuperRevibe` itself was not inspected.

The V1 design is a good base: sensible entities, snapshot prices on order items, amount checks,
one enrollment per user and course, and an option-belongs-to-question foreign key.

## Critical

| # | Problem | Fix |
|---|---------|-----|
| 1 | Coupon use is recorded only at payment approval, so any number of pending orders can hold the same last use. Students pay a discounted price and then exceed the limit or get refused. | Reserve at order creation, redeem on approval, release on cancel or expiry. |
| 2 | A coupon with no `coupon_courses` rows applies to everything, and deleting a course cascades those rows away. A 100%-off single-course coupon can silently become sitewide. | Explicit `applies_to_all`; course delete is restricted. |
| 3 | A 100%-off order (total 0) cannot go through payment, because the amount must be above 0. | Service marks it paid and enrolls in the same transaction (M7/M8). |
| 4 | No refresh token session table. | `refresh_sessions` with rotation family. |
| 5 | Multiple-answer questions are impossible: one enum value, one selected option per question. | `MCQ_MULTIPLE` and `quiz_answer_options`. |

## High

| # | Problem | Fix |
|---|---------|-----|
| 6 | Nothing in the database stops two approved payments for one order. | Partial unique index: one non-rejected payment per order. |
| 7 | A rejected transaction ID can never be resubmitted, while `abc1` and `ABC1 ` both pass. | Uniqueness ignores rejected rows; IDs must be stored trimmed and upper case. |
| 8 | Email and coupon code uniqueness is case sensitive. | CHECK constraints on the normalized form. |
| 9 | A course can use another institution's department or semester. | Trigger. |
| 10 | An assignment or quiz can use another course's section (the script notes this). | Trigger. |
| 11 | A quiz answer can point at another quiz's question. | Composite foreign keys. |
| 12 | A payment can be filed by someone who does not own the order. | Composite foreign key. |
| 13 | No passing score, required-lesson flag or attempt deadline; several attempts can be open at once. | New columns and a partial unique index. |
| 14 | A reviewed payment may lack a reviewer or review time. | CHECK constraint. |

## Medium

- Assignments require an instructor profile, so an admin cannot create one. Now `created_by` a user.
- Stored `quizzes.total_marks` can drift from the question marks. Now computed.
- Private files are stored as URLs. Now storage keys, with presigned URLs issued on demand.
- Orders have an `EXPIRED` status but no expiry time. Added `expires_at`.
- Deleting a coupon erases it from past orders. Now restricted; deactivate instead.
- `UNIQUE (coupon_id, user_id, order_id)` is redundant beside the unique `order_id`.
- Unique positions make a naive reorder collide. M5 must reorder in two steps in one transaction.
- The ERD is behind the script (missing reset tokens, notifications, audit logs and several columns).

## Rules the services must still enforce

- Re-enrolling after revocation updates the existing row, since user and course are unique.
- Refuse an order for a course already owned or already in an open order, to avoid paying twice.
- Order totals must equal the sum of their items; marks must not exceed the assignment total.
- Never send `is_correct` to students before submission.

## Deliberate changes from V1

`BIGINT` ids to UUID; `NUMERIC` money to integer paisa; `roles` table to a `Role` enum;
`payment_submissions` to `payments` (`amount_claimed` to `amount_minor`).
