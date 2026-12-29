# Database

Generated from `prisma/schema.prisma`. Extra rules: `prisma/sql/constraints.sql`.

```mermaid
erDiagram
  users ||--o{ user_roles : "userId"
  users ||--o{ refresh_sessions : "userId"
  users ||--o{ password_reset_tokens : "userId"
  users ||--o| instructor_profiles : "userId"
  institutions ||--o{ departments : "institutionId"
  institutions ||--o{ academic_semesters : "institutionId"
  categories |o--o{ courses : "categoryId"
  institutions |o--o{ courses : "institutionId"
  departments |o--o{ courses : "departmentId"
  academic_semesters |o--o{ courses : "semesterId"
  courses ||--o{ course_instructors : "courseId"
  instructor_profiles ||--o{ course_instructors : "instructorId"
  courses ||--o{ course_sections : "courseId"
  course_sections ||--o{ lessons : "sectionId"
  lessons ||--o{ lesson_resources : "lessonId"
  users |o--o{ coupons : "createdById"
  coupons ||--o{ coupon_courses : "couponId"
  courses ||--o{ coupon_courses : "courseId"
  users ||--o{ orders : "userId"
  coupons |o--o{ orders : "couponId"
  orders ||--o{ order_items : "orderId"
  courses ||--o{ order_items : "courseId"
  orders ||--o{ payments : "orderId, submittedById"
  users ||--o{ payments : "submittedById"
  users |o--o{ payments : "reviewedById"
  coupons ||--o{ coupon_redemptions : "couponId"
  users ||--o{ coupon_redemptions : "userId"
  orders ||--o| coupon_redemptions : "orderId"
  users ||--o{ enrollments : "userId"
  courses ||--o{ enrollments : "courseId"
  orders |o--o{ enrollments : "orderId"
  courses ||--o{ assignments : "courseId"
  course_sections |o--o{ assignments : "sectionId"
  users ||--o{ assignments : "createdById"
  assignments ||--o{ assignment_submissions : "assignmentId"
  users ||--o{ assignment_submissions : "studentId"
  users |o--o{ assignment_submissions : "gradedById"
  assignment_submissions ||--o{ submission_files : "submissionId"
  courses ||--o{ quizzes : "courseId"
  course_sections |o--o{ quizzes : "sectionId"
  quizzes ||--o{ questions : "quizId"
  questions ||--o{ options : "questionId"
  quizzes ||--o{ quiz_attempts : "quizId"
  users ||--o{ quiz_attempts : "userId"
  quiz_attempts ||--o{ quiz_answers : "attemptId, quizId"
  questions ||--o{ quiz_answers : "questionId, quizId"
  quiz_answers ||--o{ quiz_answer_options : "answerId, questionId"
  options ||--o{ quiz_answer_options : "optionId, questionId"
  users ||--o{ lesson_progress : "userId"
  lessons ||--o{ lesson_progress : "lessonId"
  users ||--o{ reviews : "userId"
  courses ||--o{ reviews : "courseId"
  users ||--o{ wishlists : "userId"
  courses ||--o{ wishlists : "courseId"
  users ||--o{ notifications : "userId"
  users |o--o{ audit_logs : "actorUserId"
```

## Deletion policy

- **Restricted:** anything with financial or assessment history (orders, payments, redemptions, enrollments, submissions, attempts). Archive courses and deactivate users or coupons instead.
- **Cascades:** owned children (sections, lessons, questions, options, sessions, progress, reviews, wishlists).
- **Set null:** optional labels (course category, assignment or quiz section, audit actor).
