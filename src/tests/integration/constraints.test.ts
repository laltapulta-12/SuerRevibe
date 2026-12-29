// Proves the database itself rejects invalid states. Needs a migrated *_test database.
import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { createPrisma } from '../../services/prisma.js';

const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.endsWith('_test')) {
  throw new Error('TEST_DATABASE_URL must point to a database ending in _test');
}
const prisma = createPrisma(url);
afterAll(() => prisma.$disconnect());

const id = () => randomUUID();
const user = () =>
  prisma.user.create({ data: { name: 'T', email: `${id()}@example.test`, passwordHash: 'x' } });
const course = () => prisma.course.create({ data: { title: 'T', slug: id(), type: 'SKILL' } });
const order = (userId: string) =>
  prisma.order.create({
    data: { userId, subtotalMinor: 100, totalMinor: 100, expiresAt: new Date(Date.now() + 60_000) },
  });
const payment = (orderId: string, submittedById: string, transactionId = id().toUpperCase()) =>
  prisma.payment.create({
    data: { orderId, submittedById, transactionId, method: 'BKASH', amountMinor: 100 },
  });

describe('database constraints', () => {
  it('rejects duplicate enrollment', async () => {
    const data = { userId: (await user()).id, courseId: (await course()).id };
    await prisma.enrollment.create({ data });
    await expect(prisma.enrollment.create({ data })).rejects.toThrow();
  });

  it('rejects an email that is not lower case', async () => {
    const data = { name: 'T', email: `UP${id()}@example.test`, passwordHash: 'x' };
    await expect(prisma.user.create({ data })).rejects.toThrow();
  });

  it('allows one open payment per order, and resubmission after rejection', async () => {
    const buyer = await user();
    const admin = await user();
    const { id: orderId } = await order(buyer.id);
    const trx = id().toUpperCase();
    const first = await payment(orderId, buyer.id, trx);
    await expect(payment(orderId, buyer.id)).rejects.toThrow();
    await prisma.payment.update({
      where: { id: first.id },
      data: { status: 'REJECTED', reviewedById: admin.id, reviewedAt: new Date() },
    });
    await expect(payment(orderId, buyer.id, trx)).resolves.toBeDefined();
  });

  it('rejects a payment on another user’s order', async () => {
    const { id: orderId } = await order((await user()).id);
    await expect(payment(orderId, (await user()).id)).rejects.toThrow();
  });

  it('rejects a quiz section from a different course', async () => {
    const section = await prisma.courseSection.create({
      data: { courseId: (await course()).id, title: 'S', position: 1 },
    });
    const data = { courseId: (await course()).id, sectionId: section.id, title: 'Q' };
    await expect(prisma.quiz.create({ data })).rejects.toThrow();
  });
});
