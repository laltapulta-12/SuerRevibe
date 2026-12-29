import type { Prisma } from '../generated/prisma/client.js';
import { createNotification, writeAuditLog } from './audit.js';
import { AppError } from '../utils/app-error.js';

/**
 * Releases expired PENDING orders (those without a PENDING payment awaiting review)
 * and marks their RESERVED coupon redemptions as RELEASED.
 * Safe to call inside or outside a larger transaction.
 */
export async function releaseExpiredOrders(
  db: Prisma.TransactionClient,
  filters?: { couponId?: string; userId?: string },
): Promise<number> {
  const now = new Date();
  const expiredOrders = await db.order.findMany({
    where: {
      status: 'PENDING',
      expiresAt: { lt: now },
      ...(filters?.couponId ? { couponId: filters.couponId } : {}),
      ...(filters?.userId ? { userId: filters.userId } : {}),
      payments: {
        none: { status: { in: ['PENDING', 'APPROVED'] } },
      },
    },
    select: { id: true },
  });

  if (expiredOrders.length === 0) return 0;
  const orderIds = expiredOrders.map((o) => o.id);

  await db.order.updateMany({
    where: { id: { in: orderIds }, status: 'PENDING' },
    data: { status: 'EXPIRED' },
  });

  await db.couponRedemption.updateMany({
    where: { orderId: { in: orderIds }, status: 'RESERVED' },
    data: { status: 'RELEASED', releasedAt: now },
  });

  return orderIds.length;
}

/**
 * Atomically fulfills an order: marks it PAID, redeems any RESERVED coupon redemption,
 * and creates or reactivates enrollments for every course in the order.
 *
 * Designed as the single fulfillment entry point for:
 *  - Manual admin payment approval
 *  - 100%-off (zero-total) coupon orders
 *  - Future bKash / Nagad / Rocket gateway webhooks
 */
export async function fulfillOrderInTx(
  db: Prisma.TransactionClient,
  params: {
    orderId: string;
    actorUserId?: string | null;
    action: string;
    ipAddress?: string | null;
    notifyUser?: boolean;
  },
) {
  const order = await db.order.findUnique({
    where: { id: params.orderId },
    include: {
      items: { select: { courseId: true, course: { select: { title: true } } } },
      redemption: { select: { id: true, status: true, couponId: true } },
    },
  });

  if (!order) {
    throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found');
  }
  if (order.status !== 'PENDING') {
    throw new AppError(409, 'INVALID_ORDER_STATE', `Order cannot be fulfilled from state ${order.status}`);
  }

  const now = new Date();

  await db.order.update({
    where: { id: order.id },
    data: { status: 'PAID' },
  });

  if (order.redemption && order.redemption.status === 'RESERVED') {
    await db.couponRedemption.update({
      where: { id: order.redemption.id },
      data: { status: 'REDEEMED', redeemedAt: now },
    });
  }

  const enrolledCourseIds: string[] = [];
  for (const item of order.items) {
    await db.enrollment.upsert({
      where: {
        userId_courseId: { userId: order.userId, courseId: item.courseId },
      },
      create: {
        userId: order.userId,
        courseId: item.courseId,
        orderId: order.id,
        status: 'ACTIVE',
      },
      update: {
        orderId: order.id,
        status: 'ACTIVE',
      },
    });
    enrolledCourseIds.push(item.courseId);
  }

  await writeAuditLog(db, {
    actorUserId: params.actorUserId ?? order.userId,
    action: params.action,
    entityType: 'Order',
    entityId: order.id,
    ipAddress: params.ipAddress ?? null,
    details: { enrolledCourseIds, totalMinor: order.totalMinor },
  });

  if (params.notifyUser !== false) {
    const titles = order.items.map((i) => i.course.title).join(', ');
    await createNotification(db, {
      userId: order.userId,
      title: 'Enrollment Activated',
      message: `Your payment has been confirmed. You now have access to: ${titles}.`,
      type: 'ENROLLMENT_ACTIVATED',
    });
  }

  return { orderId: order.id, enrolledCourseIds };
}
