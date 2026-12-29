-- Rules the Prisma schema cannot express. Applied as the second migration.

ALTER TABLE users ADD CONSTRAINT users_email_normalized CHECK (email = lower(btrim(email)));

ALTER TABLE courses
  ADD CONSTRAINT courses_price_nonneg CHECK (price_minor >= 0),
  ADD CONSTRAINT courses_academic_scope CHECK (
    (department_id IS NULL AND semester_id IS NULL) OR institution_id IS NOT NULL);
ALTER TABLE academic_semesters ADD CONSTRAINT semesters_sequence CHECK (sequence > 0);
ALTER TABLE course_sections ADD CONSTRAINT sections_position CHECK (position > 0);
ALTER TABLE lessons
  ADD CONSTRAINT lessons_position CHECK (position > 0),
  ADD CONSTRAINT lessons_duration CHECK (duration_seconds >= 0);

ALTER TABLE coupons
  ADD CONSTRAINT coupons_code_normalized CHECK (code = upper(btrim(code))),
  ADD CONSTRAINT coupons_value CHECK (
    discount_value > 0 AND (discount_type <> 'PERCENTAGE' OR discount_value <= 100)),
  ADD CONSTRAINT coupons_limits CHECK (
    max_discount_minor > 0 AND min_order_minor >= 0),
  ADD CONSTRAINT coupons_uses CHECK (max_uses > 0),
  ADD CONSTRAINT coupons_user_uses CHECK (max_uses_per_user > 0),
  ADD CONSTRAINT coupons_window CHECK (expires_at > starts_at);

ALTER TABLE orders ADD CONSTRAINT orders_amounts CHECK (
  subtotal_minor >= 0 AND discount_minor BETWEEN 0 AND subtotal_minor
  AND total_minor = subtotal_minor - discount_minor);
ALTER TABLE order_items ADD CONSTRAINT order_items_amounts CHECK (
  price_minor >= 0 AND discount_minor BETWEEN 0 AND price_minor
  AND line_total_minor = price_minor - discount_minor);

ALTER TABLE payments
  ADD CONSTRAINT payments_amount CHECK (amount_minor > 0),
  ADD CONSTRAINT payments_trx_normalized CHECK (
    transaction_id <> '' AND transaction_id = upper(btrim(transaction_id))),
  ADD CONSTRAINT payments_review_state CHECK (
    (status = 'PENDING' AND reviewed_at IS NULL AND reviewed_by IS NULL) OR
    (status <> 'PENDING' AND reviewed_at IS NOT NULL AND reviewed_by IS NOT NULL));

ALTER TABLE assignments ADD CONSTRAINT assignments_positive CHECK (
  total_marks > 0 AND max_attempts > 0);
ALTER TABLE assignment_submissions ADD CONSTRAINT submissions_positive CHECK (
  attempt_number > 0 AND marks_obtained >= 0);
ALTER TABLE submission_files ADD CONSTRAINT submission_files_size CHECK (size_bytes > 0);
ALTER TABLE quizzes ADD CONSTRAINT quizzes_rules CHECK (
  passing_percent BETWEEN 0 AND 100 AND max_attempts > 0);
ALTER TABLE quizzes ADD CONSTRAINT quizzes_duration CHECK (duration_minutes > 0);
ALTER TABLE questions ADD CONSTRAINT questions_positive CHECK (marks > 0 AND position > 0);
ALTER TABLE options ADD CONSTRAINT options_position CHECK (position > 0);
ALTER TABLE reviews ADD CONSTRAINT reviews_rating CHECK (rating BETWEEN 1 AND 5);

-- A course's department and semester must belong to the course's institution.
CREATE FUNCTION check_course_scope() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.department_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM departments WHERE id = NEW.department_id AND institution_id = NEW.institution_id
  ) THEN
    RAISE EXCEPTION 'department does not belong to institution' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.semester_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM academic_semesters
    WHERE id = NEW.semester_id AND institution_id = NEW.institution_id
  ) THEN
    RAISE EXCEPTION 'semester does not belong to institution' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_course_scope BEFORE INSERT OR UPDATE ON courses
  FOR EACH ROW EXECUTE FUNCTION check_course_scope();

-- An assignment's or quiz's section must belong to its course.
CREATE FUNCTION check_section_course() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.section_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM course_sections WHERE id = NEW.section_id AND course_id = NEW.course_id
  ) THEN
    RAISE EXCEPTION 'section does not belong to course' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_assignment_section BEFORE INSERT OR UPDATE ON assignments
  FOR EACH ROW EXECUTE FUNCTION check_section_course();
CREATE TRIGGER trg_quiz_section BEFORE INSERT OR UPDATE ON quizzes
  FOR EACH ROW EXECUTE FUNCTION check_section_course();
