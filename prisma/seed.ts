// Development sample data only. Skips a database that already has users.
import 'dotenv/config';
import argon2 from 'argon2';
import { createPrisma } from '../src/services/prisma.js';

const { DATABASE_URL, SEED_PASSWORD, NODE_ENV } = process.env;
if (NODE_ENV === 'production') throw new Error('Refusing to seed a production database');
if (!DATABASE_URL) throw new Error('DATABASE_URL is required');
if (!SEED_PASSWORD || SEED_PASSWORD.length < 12)
  throw new Error('Set SEED_PASSWORD (12+ characters) in .env');

const prisma = createPrisma(DATABASE_URL);
const passwordHash = await argon2.hash(SEED_PASSWORD, { type: argon2.argon2id });

async function seed() {
  if (await prisma.user.count()) {
    console.log('Database already has users; nothing seeded.');
    return;
  }
  await prisma.$transaction(async (db) => {
    const createUser = (name: string, email: string, role: 'ADMIN' | 'INSTRUCTOR' | 'STUDENT') =>
      db.user.create({ data: { name, email, passwordHash, roles: { create: { role } } } });

    const admin = await createUser('Sample Admin', 'admin@example.test', 'ADMIN');
    const teacher = await createUser('Sample Instructor', 'instructor@example.test', 'INSTRUCTOR');
    const students = [];
    for (const n of [1, 2, 3]) {
      students.push(await createUser(`Student ${n}`, `student${n}@example.test`, 'STUDENT'));
    }
    const [first, second] = students;
    if (!first || !second) throw new Error('Students were not created');

    const profile = await db.instructorProfile.create({
      data: { userId: teacher.id, designation: 'Lecturer' },
    });
    const diu = await db.institution.create({
      data: { name: 'Daffodil International University', code: 'DIU' },
    });
    const departments = [
      ['CSE', 'Computer Science and Engineering'],
      ['SWE', 'Software Engineering'],
      ['EEE', 'Electrical and Electronic Engineering'],
      ['BBA', 'Business Administration'],
    ] as const;
    await db.department.createMany({
      data: departments.map(([code, name]) => ({ code, name, institutionId: diu.id })),
    });
    const cse = await db.department.findFirstOrThrow({ where: { code: 'CSE' } });
    const semester = await db.semester.create({
      data: { institutionId: diu.id, name: 'Semester 1', sequence: 1 },
    });
    const programming = await db.category.create({
      data: { name: 'Programming', slug: 'programming' },
    });

    const lessons = (prefix: string) => ({
      create: [
        { title: `${prefix}: introduction`, position: 1, isPreview: true },
        { title: `${prefix}: fundamentals`, position: 2 },
      ],
    });
    const paid = await db.course.create({
      data: {
        title: 'Structured Programming (DIU CSE)',
        slug: 'diu-structured-programming',
        type: 'ACADEMIC',
        categoryId: programming.id,
        institutionId: diu.id,
        departmentId: cse.id,
        semesterId: semester.id,
        priceMinor: 150_000,
        status: 'PUBLISHED',
        publishedAt: new Date(),
        instructors: { create: { instructorId: profile.id } },
        sections: { create: { title: 'Getting started', position: 1, lessons: lessons('C') } },
      },
    });
    await db.course.create({
      data: {
        title: 'Git for Beginners',
        slug: 'git-for-beginners',
        type: 'SKILL',
        categoryId: programming.id,
        status: 'PUBLISHED',
        publishedAt: new Date(),
        instructors: { create: { instructorId: profile.id } },
        sections: { create: { title: 'Basics', position: 1, lessons: lessons('Git') } },
      },
    });

    await db.assignment.create({
      data: {
        courseId: paid.id,
        createdById: teacher.id,
        title: 'Assignment 1',
        instructions: 'Write a C program that prints your name.',
        totalMarks: 10,
        isPublished: true,
      },
    });
    await db.quiz.create({
      data: {
        courseId: paid.id,
        title: 'Quiz 1',
        durationMinutes: 10,
        isPublished: true,
        questions: {
          create: [
            {
              text: 'Which function starts a C program?',
              position: 1,
              options: {
                create: [
                  { text: 'main', isCorrect: true, position: 1 },
                  { text: 'start', position: 2 },
                ],
              },
            },
            {
              text: 'Which of these are C types?',
              type: 'MCQ_MULTIPLE',
              position: 2,
              options: {
                create: [
                  { text: 'int', isCorrect: true, position: 1 },
                  { text: 'char', isCorrect: true, position: 2 },
                  { text: 'text', position: 3 },
                ],
              },
            },
          ],
        },
      },
    });

    const coupon = await db.coupon.create({
      data: {
        code: 'WELCOME10',
        discountType: 'PERCENTAGE',
        discountValue: 10,
        maxUses: 100,
        maxUsesPerUser: 1,
        appliesToAll: true,
        createdById: admin.id,
      },
    });
    await db.coupon.create({
      data: {
        code: 'CSE200',
        discountType: 'FIXED',
        discountValue: 20_000,
        minOrderMinor: 100_000,
        createdById: admin.id,
        courses: { create: { courseId: paid.id } },
      },
    });

    const expiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000);
    const item = (discountMinor: number) => ({
      create: {
        courseId: paid.id,
        priceMinor: 150_000,
        discountMinor,
        lineTotalMinor: 150_000 - discountMinor,
      },
    });
    // Student 1: approved payment, coupon redeemed, enrolled.
    const done = await db.order.create({
      data: {
        userId: first.id,
        couponId: coupon.id,
        status: 'PAID',
        subtotalMinor: 150_000,
        discountMinor: 15_000,
        totalMinor: 135_000,
        expiresAt,
        items: item(15_000),
      },
    });
    await db.payment.create({
      data: {
        orderId: done.id,
        submittedById: first.id,
        method: 'BKASH',
        transactionId: 'SAMPLE0001',
        amountMinor: 135_000,
        status: 'APPROVED',
        reviewedById: admin.id,
        reviewedAt: new Date(),
      },
    });
    await db.couponRedemption.create({
      data: {
        couponId: coupon.id,
        userId: first.id,
        orderId: done.id,
        status: 'REDEEMED',
        discountMinor: 15_000,
        redeemedAt: new Date(),
      },
    });
    await db.enrollment.create({ data: { userId: first.id, courseId: paid.id, orderId: done.id } });

    // Student 2: payment waiting for review.
    const waiting = await db.order.create({
      data: {
        userId: second.id,
        subtotalMinor: 150_000,
        totalMinor: 150_000,
        expiresAt,
        items: item(0),
      },
    });
    await db.payment.create({
      data: {
        orderId: waiting.id,
        submittedById: second.id,
        method: 'NAGAD',
        transactionId: 'SAMPLE0002',
        amountMinor: 150_000,
      },
    });
  }, { timeout: 30_000 });
  console.log('Seeded. Sample accounts use @example.test and your SEED_PASSWORD.');
}

try {
  await seed();
} finally {
  await prisma.$disconnect();
}
