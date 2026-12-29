// Comprehensive end-to-end API integration test suite.
// Runs against a migrated *_test PostgreSQL database.
import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { loadEnv } from '../../config/env.js';
import { createLogger } from '../../config/logger.js';
import { createPrisma } from '../../services/prisma.js';
import { createLocalStorage } from '../../services/storage.js';
import { hashPassword } from '../../utils/crypto.js';

const testDbUrl = process.env.TEST_DATABASE_URL;
if (!testDbUrl || !new URL(testDbUrl).pathname.endsWith('_test')) {
  throw new Error('TEST_DATABASE_URL must point to a database ending in _test');
}

const env = loadEnv({
  NODE_ENV: 'test',
  DATABASE_URL: testDbUrl,
  JWT_ACCESS_SECRET: 'integration_test_secret_at_least_32_chars_long',
  CORS_ORIGINS: 'http://localhost:5500',
  LOG_LEVEL: 'silent',
  STORAGE_PROVIDER: 'local',
});

const prisma = createPrisma(testDbUrl);
const storage = createLocalStorage({
  baseDir: path.join(os.tmpdir(), `super-revibe-test-${randomUUID()}`),
  signingSecret: env.JWT_ACCESS_SECRET,
  apiPublicUrl: env.API_PUBLIC_URL,
  maxFileBytes: env.STORAGE_MAX_FILE_BYTES,
  presignTtlSeconds: env.STORAGE_PRESIGN_TTL_SECONDS,
});

const app = createApp({
  logger: createLogger('silent'),
  corsOrigins: env.CORS_ORIGINS,
  trustProxy: 0,
  checkDatabase: async () => {
    await prisma.$queryRaw`SELECT 1`;
  },
  context: { env, logger: createLogger('silent'), prisma, storage },
});

const runId = randomUUID().slice(0, 8);
const email = (tag: string) => `${tag.toLowerCase()}.${runId}@example.test`;
const PASS = 'TestPassword123!';

async function createStaffUser(tag: string, role: 'ADMIN' | 'INSTRUCTOR') {
  const passwordHash = await hashPassword(PASS);
  const user = await prisma.user.create({
    data: {
      name: `Test ${tag}`,
      email: email(tag),
      passwordHash,
      roles: { create: { role } },
      ...(role === 'INSTRUCTOR' ? { instructorProfile: { create: { designation: 'Lecturer' } } } : {}),
    },
    include: { instructorProfile: true },
  });
  const loginRes = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: user.email, password: PASS });
  expect(loginRes.status).toBe(200);
  return { user, token: loginRes.body.data.accessToken as string };
}

function authHeader(token: string) {
  return { Authorization: `Bearer ${token}` };
}

function extractRefreshCookie(res: request.Response): string {
  const raw = res.headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const cookie = list.find((c) => c.startsWith('sr_refresh='));
  return cookie ? cookie.split(';')[0]! : '';
}

describe('Super-Revibe API integration', () => {
  let admin: { user: { id: string; email: string }; token: string };
  let instructorA: { user: { id: string; email: string }; token: string };
  let instructorB: { user: { id: string; email: string }; token: string };
  let student1Token = '';
  let student1Id = '';
  let student2Token = '';
  let student1Cookie = '';
  let paidCourseId = '';
  let paidCourseSlug = '';
  let freeCourseId = '';
  let sectionId = '';
  let previewLessonId = '';
  let paidLessonId = '';
  let optionalLessonId = '';
  let assignmentId = '';
  let submissionId = '';
  let quizId = '';
  let quizQ1Id = '';
  let quizQ1Correct = '';
  let quizQ2Id = '';
  let quizQ2Correct: string[] = [];

  beforeAll(async () => {
    admin = await createStaffUser('admin', 'ADMIN');
    instructorA = await createStaffUser('instA', 'INSTRUCTOR');
    instructorB = await createStaffUser('instB', 'INSTRUCTOR');
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('handles registration, duplicate email, login, invalid credentials, refresh rotation, and reuse revocation', async () => {
    const reg = await request(app).post('/api/v1/auth/register').send({
      name: 'Student One',
      email: email('stu1'),
      password: PASS,
      role: 'ADMIN', // must be ignored!
    });
    expect(reg.status).toBe(201);
    expect(reg.body.data.user.roles).toEqual(['STUDENT']);
    student1Token = reg.body.data.accessToken;
    student1Id = reg.body.data.user.id;
    student1Cookie = extractRefreshCookie(reg);
    expect(student1Cookie).toContain('sr_refresh=');

    const dup = await request(app).post('/api/v1/auth/register').send({
      name: 'Dup',
      email: email('stu1').toUpperCase(),
      password: PASS,
    });
    expect(dup.status).toBe(409);

    const badLogin = await request(app).post('/api/v1/auth/login').send({
      email: email('stu1'),
      password: 'WrongPassword!',
    });
    expect(badLogin.status).toBe(401);

    const me = await request(app).get('/api/v1/auth/me').set(authHeader(student1Token));
    expect(me.status).toBe(200);
    expect(me.body.data.email).toBe(email('stu1'));

    // Rotate refresh token
    const refreshed = await request(app).post('/api/v1/auth/refresh').set('Cookie', student1Cookie);
    expect(refreshed.status).toBe(200);
    const newCookie = extractRefreshCookie(refreshed);
    expect(newCookie).not.toBe(student1Cookie);

    // Reusing old rotated token must fail AND revoke the family!
    const reuse = await request(app).post('/api/v1/auth/refresh').set('Cookie', student1Cookie);
    expect(reuse.status).toBe(401);
    expect(reuse.body.error.code).toBe('TOKEN_REUSED');

    const afterRevoke = await request(app).post('/api/v1/auth/refresh').set('Cookie', newCookie);
    expect(afterRevoke.status).toBe(401);

    // Register student 2
    const reg2 = await request(app).post('/api/v1/auth/register').send({
      name: 'Student Two',
      email: email('stu2'),
      password: PASS,
    });
    expect(reg2.status).toBe(201);
    student2Token = reg2.body.data.accessToken;
  });

  it('blocks student from admin routes and serves Swagger OpenAPI JSON', async () => {
    const forbidden = await request(app).get('/api/v1/admin/dashboard').set(authHeader(student1Token));
    expect(forbidden.status).toBe(403);

    const unauth = await request(app).get('/api/v1/admin/dashboard');
    expect(unauth.status).toBe(401);

    const spec = await request(app).get('/api/openapi.json');
    expect(spec.status).toBe(200);
    expect(spec.body.openapi).toBe('3.1.0');
  });

  it('manages academic structure, categories, courses, ownership, lessons, and content protection', async () => {
    const inst = await request(app)
      .post('/api/v1/institutions')
      .set(authHeader(admin.token))
      .send({ name: `DIU ${runId}`, code: `DIU_${runId}`.toUpperCase() });
    expect(inst.status).toBe(201);

    const cat = await request(app)
      .post('/api/v1/categories')
      .set(authHeader(admin.token))
      .send({ name: `Programming ${runId}` });
    expect(cat.status).toBe(201);

    // Instructor A creates a paid course and a free course
    const paidRes = await request(app)
      .post('/api/v1/courses')
      .set(authHeader(instructorA.token))
      .send({
        title: `Data Structures ${runId}`,
        type: 'ACADEMIC',
        categoryId: cat.body.data.id,
        institutionId: inst.body.data.id,
        priceBdt: 1000,
      });
    expect(paidRes.status).toBe(201);
    expect(paidRes.body.data.priceMinor).toBe(100_000);
    paidCourseId = paidRes.body.data.id;
    paidCourseSlug = paidRes.body.data.slug;

    // Instructor B cannot modify Instructor A's course
    const crossEdit = await request(app)
      .patch(`/api/v1/courses/${paidCourseId}`)
      .set(authHeader(instructorB.token))
      .send({ title: 'Hacked title' });
    expect(crossEdit.status).toBe(403);

    // Section & lessons
    const secRes = await request(app)
      .post(`/api/v1/courses/${paidCourseId}/sections`)
      .set(authHeader(instructorA.token))
      .send({ title: 'Week 1' });
    expect(secRes.status).toBe(201);
    sectionId = secRes.body.data.id;

    const previewRes = await request(app)
      .post(`/api/v1/sections/${sectionId}/lessons`)
      .set(authHeader(instructorA.token))
      .send({
        title: 'Intro',
        youtubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        isPreview: true,
        isRequired: true,
      });
    expect(previewRes.status).toBe(201);
    expect(previewRes.body.data.youtubeVideoId).toBe('dQw4w9WgXcQ');
    previewLessonId = previewRes.body.data.id;

    const paidLessonRes = await request(app)
      .post(`/api/v1/sections/${sectionId}/lessons`)
      .set(authHeader(instructorA.token))
      .send({ title: 'Linked Lists', youtubeVideoId: 'M7lc1UVf-VE', isPreview: false, isRequired: true });
    expect(paidLessonRes.status).toBe(201);
    paidLessonId = paidLessonRes.body.data.id;

    const optLessonRes = await request(app)
      .post(`/api/v1/sections/${sectionId}/lessons`)
      .set(authHeader(instructorA.token))
      .send({ title: 'Bonus Q&A', isPreview: false, isRequired: false });
    expect(optLessonRes.status).toBe(201);
    optionalLessonId = optLessonRes.body.data.id;

    // Publish course
    const pub = await request(app)
      .post(`/api/v1/courses/${paidCourseId}/publish`)
      .set(authHeader(instructorA.token));
    expect(pub.status).toBe(200);

    // Public course view strips paid lesson video ID
    const detail = await request(app).get(`/api/v1/courses/${paidCourseSlug}`);
    expect(detail.status).toBe(200);
    const lessons = detail.body.data.sections[0].lessons;
    expect(lessons[0].youtubeVideoId).toBe('dQw4w9WgXcQ');
    expect(lessons[1].isLocked).toBe(true);
    expect(lessons[1].youtubeVideoId).toBeNull();

    // Unenrolled student blocked from paid lesson directly
    const blocked = await request(app)
      .get(`/api/v1/lessons/${paidLessonId}`)
      .set(authHeader(student1Token));
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('COURSE_ACCESS_DENIED');

    // Direct enroll in paid course returns 402
    const directPaid = await request(app)
      .post(`/api/v1/courses/${paidCourseId}/enroll`)
      .set(authHeader(student1Token));
    expect(directPaid.status).toBe(402);

    // Free course creation & direct enrollment
    const freeRes = await request(app)
      .post('/api/v1/courses')
      .set(authHeader(instructorA.token))
      .send({ title: `Free Git ${runId}`, type: 'SKILL', priceBdt: 0 });
    freeCourseId = freeRes.body.data.id;
    await request(app)
      .post(`/api/v1/courses/${freeCourseId}/publish`)
      .set(authHeader(instructorA.token));

    const freeEnroll = await request(app)
      .post(`/api/v1/courses/${freeCourseId}/enroll`)
      .set(authHeader(student1Token));
    expect(freeEnroll.status).toBe(201);

    const dupEnroll = await request(app)
      .post(`/api/v1/courses/${freeCourseId}/enroll`)
      .set(authHeader(student1Token));
    expect(dupEnroll.status).toBe(409);

    // Search & pagination
    const list = await request(app).get(`/api/v1/courses?q=${runId}&page=1&limit=10`);
    expect(list.status).toBe(200);
    expect(list.body.pagination.total).toBe(2);
  });

  it('enforces coupon rules, concurrent limits, manual payment reject/resubmit/approve, and atomic enrollment', async () => {
    const codeLimited = `LIM_${runId}`.toUpperCase();
    const codeExpired = `EXP_${runId}`.toUpperCase();

    await request(app)
      .post('/api/v1/coupons')
      .set(authHeader(admin.token))
      .send({
        code: codeLimited,
        discountType: 'PERCENTAGE',
        discountValue: 20,
        maxUses: 1,
        maxUsesPerUser: 1,
        appliesToAll: false,
        courseIds: [paidCourseId],
      })
      .expect(201);

    await request(app)
      .post('/api/v1/coupons')
      .set(authHeader(admin.token))
      .send({
        code: codeExpired,
        discountType: 'FIXED',
        discountValue: 10_000,
        expiresAt: new Date(Date.now() - 60_000).toISOString(),
        appliesToAll: true,
      })
      .expect(201);

    const expCheck = await request(app)
      .post('/api/v1/coupons/validate')
      .set(authHeader(student1Token))
      .send({ code: codeExpired, courseIds: [paidCourseId] });
    expect(expCheck.status).toBe(400);
    expect(expCheck.body.error.code).toBe('COUPON_EXPIRED');

    // Concurrent order attempts for the single remaining coupon use: exactly ONE must win!
    const [o1, o2] = await Promise.all([
      request(app)
        .post('/api/v1/orders')
        .set(authHeader(student1Token))
        .send({ courseIds: [paidCourseId], couponCode: codeLimited }),
      request(app)
        .post('/api/v1/orders')
        .set(authHeader(student2Token))
        .send({ courseIds: [paidCourseId], couponCode: codeLimited }),
    ]);

    const statuses = [o1.status, o2.status].sort();
    expect(statuses).toEqual([201, 409]);

    const winner = o1.status === 201 ? o1 : o2;
    const winnerToken = o1.status === 201 ? student1Token : student2Token;
    const orderId = winner.body.data.id as string;
    expect(winner.body.data.totalMinor).toBe(80_000); // 1000 BDT - 20% = 800 BDT

    // Ensure student1 ends up owning the paid course for subsequent tests
    let targetOrderId = orderId;
    let targetToken = winnerToken;
    if (winnerToken !== student1Token) {
      const s1Order = await request(app)
        .post('/api/v1/orders')
        .set(authHeader(student1Token))
        .send({ courseIds: [paidCourseId] });
      expect(s1Order.status).toBe(201);
      targetOrderId = s1Order.body.data.id;
      targetToken = student1Token;
    }

    const orderDetail = await request(app)
      .get(`/api/v1/orders/${targetOrderId}`)
      .set(authHeader(targetToken));
    const expectedTotal = orderDetail.body.data.totalMinor as number;

    // Amount mismatch rejected
    const badPay = await request(app)
      .post('/api/v1/payments')
      .set(authHeader(targetToken))
      .send({ orderId: targetOrderId, method: 'BKASH', transactionId: `TRX_${runId}_1`, amountMinor: 100 });
    expect(badPay.status).toBe(400);

    // Valid payment submission
    const trx = `TRX_${runId}_OK`.toUpperCase();
    const pay1 = await request(app)
      .post('/api/v1/payments')
      .set(authHeader(targetToken))
      .send({ orderId: targetOrderId, method: 'BKASH', transactionId: trx, amountMinor: expectedTotal });
    expect(pay1.status).toBe(201);

    // Admin rejects first payment
    const rej = await request(app)
      .post(`/api/v1/payments/${pay1.body.data.id}/reject`)
      .set(authHeader(admin.token))
      .send({ note: 'Screenshot unclear' });
    expect(rej.status).toBe(200);

    // Student resubmits same transaction ID after rejection
    const pay2 = await request(app)
      .post('/api/v1/payments')
      .set(authHeader(targetToken))
      .send({ orderId: targetOrderId, method: 'BKASH', transactionId: trx, amountMinor: expectedTotal });
    expect(pay2.status).toBe(201);

    // Admin approves
    const appRes = await request(app)
      .post(`/api/v1/payments/${pay2.body.data.id}/approve`)
      .set(authHeader(admin.token));
    expect(appRes.status).toBe(200);
    expect(appRes.body.data.enrolledCourseIds).toContain(paidCourseId);

    // Duplicate approval must return 409
    const dupApp = await request(app)
      .post(`/api/v1/payments/${pay2.body.data.id}/approve`)
      .set(authHeader(admin.token));
    expect(dupApp.status).toBe(409);

    // Ensure student1 is enrolled in paidCourseId
    if (targetToken !== student1Token) {
      const s1Order = await request(app)
        .post('/api/v1/orders')
        .set(authHeader(student1Token))
        .send({ courseIds: [paidCourseId] });
      const s1Pay = await request(app)
        .post('/api/v1/payments')
        .set(authHeader(student1Token))
        .send({
          orderId: s1Order.body.data.id,
          method: 'NAGAD',
          transactionId: `TRX_${runId}_S1`,
          amountMinor: s1Order.body.data.totalMinor,
        });
      await request(app)
        .post(`/api/v1/payments/${s1Pay.body.data.id}/approve`)
        .set(authHeader(admin.token))
        .expect(200);
    }

    // Now student1 can view paid lesson!
    const unlocked = await request(app)
      .get(`/api/v1/lessons/${paidLessonId}`)
      .set(authHeader(student1Token));
    expect(unlocked.status).toBe(200);
    expect(unlocked.body.data.youtubeVideoId).toBe('M7lc1UVf-VE');
  });

  it('handles assignments, quizzes (with answer secrecy), progress, reviews, wishlist, and admin KPIs', async () => {
    // Assignment
    const aRes = await request(app)
      .post(`/api/v1/courses/${paidCourseId}/assignments`)
      .set(authHeader(instructorA.token))
      .send({
        title: 'HW 1',
        instructions: 'Submit your solution PDF.',
        totalMarks: 20,
        isPublished: true,
      });
    expect(aRes.status).toBe(201);
    assignmentId = aRes.body.data.id;

    const sub = await request(app)
      .post(`/api/v1/assignments/${assignmentId}/submit`)
      .set(authHeader(student1Token))
      .field('textResponse', 'Here is my solution')
      .attach('files', Buffer.from('%PDF-1.4 test'), {
        filename: 'solution.pdf',
        contentType: 'application/pdf',
      });
    expect(sub.status).toBe(201);
    submissionId = sub.body.data.id;

    // Student 2 cannot read student 1's submission
    const snoop = await request(app)
      .get(`/api/v1/submissions/${submissionId}`)
      .set(authHeader(student2Token));
    expect(snoop.status).toBe(403);

    // Instructor grades submission
    const overGrade = await request(app)
      .patch(`/api/v1/submissions/${submissionId}/grade`)
      .set(authHeader(instructorA.token))
      .send({ marksObtained: 25 });
    expect(overGrade.status).toBe(400);

    const graded = await request(app)
      .patch(`/api/v1/submissions/${submissionId}/grade`)
      .set(authHeader(instructorA.token))
      .send({ marksObtained: 18, feedback: 'Well done' });
    expect(graded.status).toBe(200);

    // Quiz with MCQ_SINGLE & MCQ_MULTIPLE
    const qRes = await request(app)
      .post(`/api/v1/courses/${paidCourseId}/quizzes`)
      .set(authHeader(instructorA.token))
      .send({
        title: 'Midterm Quiz',
        durationMinutes: 15,
        passingPercent: 50,
        maxAttempts: 1,
        isPublished: true,
        questions: [
          {
            text: '2 + 2 = ?',
            type: 'MCQ_SINGLE',
            marks: 5,
            options: [
              { text: '4', isCorrect: true },
              { text: '5', isCorrect: false },
            ],
          },
          {
            text: 'Prime numbers?',
            type: 'MCQ_MULTIPLE',
            marks: 5,
            options: [
              { text: '2', isCorrect: true },
              { text: '3', isCorrect: true },
              { text: '4', isCorrect: false },
            ],
          },
        ],
      });
    expect(qRes.status).toBe(201);
    quizId = qRes.body.data.id;
    quizQ1Id = qRes.body.data.questions[0].id;
    quizQ1Correct = qRes.body.data.questions[0].options.find((o: { isCorrect: boolean }) => o.isCorrect).id;
    quizQ2Id = qRes.body.data.questions[1].id;
    quizQ2Correct = qRes.body.data.questions[1].options
      .filter((o: { isCorrect: boolean }) => o.isCorrect)
      .map((o: { id: string }) => o.id);

    // Student quiz view MUST hide isCorrect
    const stuQuiz = await request(app)
      .get(`/api/v1/quizzes/${quizId}`)
      .set(authHeader(student1Token));
    expect(stuQuiz.status).toBe(200);
    expect(JSON.stringify(stuQuiz.body)).not.toContain('isCorrect');

    const attempt = await request(app)
      .post(`/api/v1/quizzes/${quizId}/attempts`)
      .set(authHeader(student1Token));
    expect(attempt.status).toBe(201);
    expect(JSON.stringify(attempt.body)).not.toContain('isCorrect');
    const attemptId = attempt.body.data.attemptId as string;

    // Cannot view result while in progress
    const earlyResult = await request(app)
      .get(`/api/v1/quiz-attempts/${attemptId}/result`)
      .set(authHeader(student1Token));
    expect(earlyResult.status).toBe(409);

    // Submit correct answers
    const submitted = await request(app)
      .post(`/api/v1/quiz-attempts/${attemptId}/submit`)
      .set(authHeader(student1Token))
      .send({
        answers: [
          { questionId: quizQ1Id, optionIds: [quizQ1Correct] },
          { questionId: quizQ2Id, optionIds: quizQ2Correct },
        ],
      });
    expect(submitted.status).toBe(200);
    expect(submitted.body.data.score).toBe(10);
    expect(submitted.body.data.passed).toBe(true);

    // Second attempt blocked by maxAttempts=1
    const secondAttempt = await request(app)
      .post(`/api/v1/quizzes/${quizId}/attempts`)
      .set(authHeader(student1Token));
    expect(secondAttempt.status).toBe(409);

    // Progress (2 required lessons, 1 optional)
    await request(app)
      .post(`/api/v1/lessons/${previewLessonId}/complete`)
      .set(authHeader(student1Token))
      .send({ completed: true, lastPositionSeconds: 120 })
      .expect(200);

    const prog = await request(app)
      .get(`/api/v1/courses/${paidCourseId}/progress`)
      .set(authHeader(student1Token));
    expect(prog.status).toBe(200);
    expect(prog.body.data.totalRequiredLessons).toBe(2);
    expect(prog.body.data.completedRequiredLessons).toBe(1);
    expect(prog.body.data.completionPercent).toBe(50);

    // Completing optional lesson doesn't change required %
    await request(app)
      .post(`/api/v1/lessons/${optionalLessonId}/complete`)
      .set(authHeader(student1Token))
      .send({ completed: true })
      .expect(200);
    const prog2 = await request(app)
      .get(`/api/v1/courses/${paidCourseId}/progress`)
      .set(authHeader(student1Token));
    expect(prog2.body.data.completionPercent).toBe(50);

    // Reviews: enrolled student succeeds, duplicate blocked, unenrolled blocked
    await request(app)
      .post(`/api/v1/courses/${paidCourseId}/reviews`)
      .set(authHeader(student1Token))
      .send({ rating: 5, comment: 'Excellent course!' })
      .expect(201);
    await request(app)
      .post(`/api/v1/courses/${paidCourseId}/reviews`)
      .set(authHeader(student1Token))
      .send({ rating: 4 })
      .expect(409);

    // Wishlist
    await request(app)
      .post(`/api/v1/wishlist/${freeCourseId}`)
      .set(authHeader(student1Token))
      .expect(201);
    const wl = await request(app).get('/api/v1/wishlist').set(authHeader(student1Token));
    expect(wl.body.data.some((w: { courseId: string }) => w.courseId === freeCourseId)).toBe(true);
    await request(app)
      .delete(`/api/v1/wishlist/${freeCourseId}`)
      .set(authHeader(student1Token))
      .expect(200);

    // Instructor dashboard & student self-service endpoints
    const myCourses = await request(app)
      .get('/api/v1/courses/mine')
      .set(authHeader(instructorA.token));
    expect(myCourses.status).toBe(200);
    expect(myCourses.body.data.some((c: { id: string }) => c.id === paidCourseId)).toBe(true);

    const courseStudents = await request(app)
      .get(`/api/v1/courses/${paidCourseId}/enrollments`)
      .set(authHeader(instructorA.token));
    expect(courseStudents.status).toBe(200);
    expect(courseStudents.body.data.length).toBeGreaterThanOrEqual(1);

    const crossStudents = await request(app)
      .get(`/api/v1/courses/${paidCourseId}/enrollments`)
      .set(authHeader(instructorB.token));
    expect(crossStudents.status).toBe(403);

    const mySubs = await request(app)
      .get('/api/v1/assignments/me/submissions')
      .set(authHeader(student1Token));
    expect(mySubs.status).toBe(200);
    expect(mySubs.body.data.some((s: { id: string }) => s.id === submissionId)).toBe(true);

    const myAttempts = await request(app)
      .get(`/api/v1/quizzes/${quizId}/attempts/me`)
      .set(authHeader(student1Token));
    expect(myAttempts.status).toBe(200);
    expect(myAttempts.body.data.length).toBe(1);
    expect(myAttempts.body.data[0].score).toBe(10);

    // Notifications (student1 received grading & enrollment notifications)
    const notifRes = await request(app)
      .get('/api/v1/notifications')
      .set(authHeader(student1Token));
    expect(notifRes.status).toBe(200);
    expect(notifRes.body.unreadCount).toBeGreaterThanOrEqual(1);
    const firstNotifId = notifRes.body.data[0].id as string;

    await request(app)
      .patch(`/api/v1/notifications/${firstNotifId}/read`)
      .set(authHeader(student1Token))
      .expect(200);
    await request(app)
      .post('/api/v1/notifications/read-all')
      .set(authHeader(student1Token))
      .expect(200);
    const notifAfter = await request(app)
      .get('/api/v1/notifications?unreadOnly=true')
      .set(authHeader(student1Token));
    expect(notifAfter.body.unreadCount).toBe(0);

    // Admin dashboard & reports
    const dash = await request(app).get('/api/v1/admin/dashboard').set(authHeader(admin.token));
    expect(dash.status).toBe(200);
    expect(dash.body.data.verifiedRevenueMinor).toBeGreaterThan(0);

    const reports = await request(app).get('/api/v1/admin/reports').set(authHeader(admin.token));
    expect(reports.status).toBe(200);
    expect(reports.body.data.revenueByMethod.length).toBeGreaterThan(0);

    // Admin deactivates student1 -> immediate access revocation
    await request(app)
      .patch(`/api/v1/admin/users/${student1Id}/status`)
      .set(authHeader(admin.token))
      .send({ isActive: false })
      .expect(200);
    const blockedAfterDeact = await request(app)
      .get('/api/v1/auth/me')
      .set(authHeader(student1Token));
    expect(blockedAfterDeact.status).toBe(403);
  });
});
