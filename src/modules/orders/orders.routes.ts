import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import type { Env } from '../../config/env.js';
import { isAdmin } from '../../services/access.js';
import { writeAuditLog } from '../../services/audit.js';
import { fulfillOrderInTx, releaseExpiredOrders } from '../../services/fulfillment.js';
import type { AppPrismaClient } from '../../services/prisma.js';
import { AppError } from '../../utils/app-error.js';
import { formatBdt } from '../../utils/money.js';
import { paginationQuerySchema, toSkipTake, uuidParamSchema } from '../../utils/pagination.js';
import { sendPage, sendSuccess } from '../../utils/response.js';
import { evaluateCouponInTx } from '../coupons/coupons.service.js';

const createOrderSchema = z.object({
  courseIds: z.array(z.string().uuid()).min(1).max(20),
  couponCode: z.string().trim().min(1).max(80).optional(),
});

function formatOrder<
  T extends {
    subtotalMinor: number;
    discountMinor: number;
    totalMinor: number;
    items?: { priceMinor: number; discountMinor: number; lineTotalMinor: number }[];
  },
>(order: T) {
  return {
    ...order,
    subtotalBdt: formatBdt(order.subtotalMinor),
    discountBdt: formatBdt(order.discountMinor),
    totalBdt: formatBdt(order.totalMinor),
    ...(order.items
      ? {
          items: order.items.map((item) => ({
            ...item,
            priceBdt: formatBdt(item.priceMinor),
            discountBdt: formatBdt(item.discountMinor),
            lineTotalBdt: formatBdt(item.lineTotalMinor),
          })),
        }
      : {}),
  };
}

export function createOrdersRouter(deps: {
  prisma: AppPrismaClient;
  env: Env;
  requireAuth: RequestHandler;
}) {
  const router = Router();

  router.post('/', deps.requireAuth, async (req, res) => {
    const input = createOrderSchema.parse(req.body);
    const uniqueCourseIds = [...new Set(input.courseIds)];
    const userId = req.user!.id;

    const result = await deps.prisma.$transaction(async (tx) => {
      await releaseExpiredOrders(tx, { userId });

      const courses = await tx.course.findMany({
        where: { id: { in: uniqueCourseIds }, status: 'PUBLISHED' },
        select: { id: true, title: true, slug: true, priceMinor: true },
      });
      if (courses.length !== uniqueCourseIds.length) {
        throw new AppError(404, 'COURSE_NOT_FOUND', 'One or more courses were not found or not published');
      }

      const existingEnrollments = await tx.enrollment.findMany({
        where: {
          userId,
          courseId: { in: uniqueCourseIds },
          status: { in: ['ACTIVE', 'COMPLETED'] },
        },
        select: { course: { select: { title: true } } },
      });
      if (existingEnrollments.length > 0) {
        throw new AppError(
          409,
          'ALREADY_ENROLLED',
          `You are already enrolled in: ${existingEnrollments.map((e) => e.course.title).join(', ')}`,
        );
      }

      const duplicateOpenItems = await tx.orderItem.findMany({
        where: {
          courseId: { in: uniqueCourseIds },
          order: { userId, status: 'PENDING' },
        },
        select: { course: { select: { title: true } } },
      });
      if (duplicateOpenItems.length > 0) {
        throw new AppError(
          409,
          'OPEN_ORDER_EXISTS',
          `You already have a pending order containing: ${duplicateOpenItems.map((i) => i.course.title).join(', ')}`,
        );
      }

      const subtotalMinor = courses.reduce((sum, c) => sum + c.priceMinor, 0);
      let couponId: string | null = null;
      let discountMinor = 0;
      let itemDiscounts = new Map<string, number>();

      if (input.couponCode) {
        const evaluation = await evaluateCouponInTx(tx, {
          code: input.couponCode,
          userId,
          courses,
          lockRow: true,
        });
        couponId = evaluation.couponId;
        discountMinor = evaluation.discountMinor;
        itemDiscounts = evaluation.itemDiscounts;
      }

      const totalMinor = subtotalMinor - discountMinor;
      const expiresAt = new Date(Date.now() + deps.env.ORDER_HOLD_HOURS * 60 * 60 * 1000);

      const order = await tx.order.create({
        data: {
          userId,
          couponId,
          status: 'PENDING',
          subtotalMinor,
          discountMinor,
          totalMinor,
          expiresAt,
          items: {
            create: courses.map((course) => {
              const itemDiscount = itemDiscounts.get(course.id) ?? 0;
              return {
                courseId: course.id,
                priceMinor: course.priceMinor,
                discountMinor: itemDiscount,
                lineTotalMinor: course.priceMinor - itemDiscount,
              };
            }),
          },
        },
        include: {
          items: {
            include: { course: { select: { id: true, title: true, slug: true } } },
          },
        },
      });

      if (couponId) {
        await tx.couponRedemption.create({
          data: {
            couponId,
            userId,
            orderId: order.id,
            status: 'RESERVED',
            discountMinor,
          },
        });
      }

      // Free or 100%-off coupon orders are fulfilled atomically without a manual payment.
      if (totalMinor === 0) {
        await fulfillOrderInTx(tx, {
          orderId: order.id,
          actorUserId: userId,
          action: 'ORDER_ZERO_TOTAL_FULFILLED',
          ipAddress: req.ip ?? null,
        });
        const fulfilled = await tx.order.findUniqueOrThrow({
          where: { id: order.id },
          include: {
            items: {
              include: { course: { select: { id: true, title: true, slug: true } } },
            },
          },
        });
        return { order: fulfilled, autoEnrolled: true };
      }

      await writeAuditLog(tx, {
        actorUserId: userId,
        action: 'ORDER_CREATED',
        entityType: 'Order',
        entityId: order.id,
        ipAddress: req.ip ?? null,
        details: { subtotalMinor, discountMinor, totalMinor, couponId },
      });

      return { order, autoEnrolled: false };
    });

    sendSuccess(
      res,
      result.autoEnrolled
        ? 'Order completed automatically and enrollment activated'
        : 'Order created successfully. Please submit your manual payment.',
      { ...formatOrder(result.order), autoEnrolled: result.autoEnrolled },
      201,
    );
  });

  router.get('/me', deps.requireAuth, async (req, res) => {
    const query = paginationQuerySchema.parse(req.query);
    const { skip, take } = toSkipTake(query);
    const where = { userId: req.user!.id };

    const [orders, total] = await Promise.all([
      deps.prisma.order.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
        include: {
          items: { include: { course: { select: { id: true, title: true, slug: true } } } },
          payments: {
            orderBy: { submittedAt: 'desc' },
            select: {
              id: true,
              method: true,
              transactionId: true,
              amountMinor: true,
              status: true,
              submittedAt: true,
              reviewedAt: true,
              reviewNote: true,
            },
          },
          coupon: { select: { id: true, code: true } },
        },
      }),
      deps.prisma.order.count({ where }),
    ]);

    sendPage(res, orders.map(formatOrder), { page: query.page, limit: query.limit, total });
  });

  router.get('/:id', deps.requireAuth, async (req, res) => {
    const { id } = uuidParamSchema.parse(req.params);
    const order = await deps.prisma.order.findUnique({
      where: { id },
      include: {
        items: { include: { course: { select: { id: true, title: true, slug: true } } } },
        payments: { orderBy: { submittedAt: 'desc' } },
        coupon: { select: { id: true, code: true } },
        redemption: { select: { id: true, status: true, discountMinor: true } },
        user: { select: { id: true, name: true, email: true } },
      },
    });
    if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found');
    if (order.userId !== req.user!.id && !isAdmin(req.user)) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have permission to view this order');
    }

    sendSuccess(res, 'Order retrieved successfully', formatOrder(order));
  });

  router.post('/:id/cancel', deps.requireAuth, async (req, res) => {
    const { id } = uuidParamSchema.parse(req.params);

    const updated = await deps.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM orders WHERE id = ${id}::uuid FOR UPDATE`;
      const order = await tx.order.findUnique({
        where: { id },
        include: { payments: { where: { status: { in: ['PENDING', 'APPROVED'] } } } },
      });
      if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found');
      if (order.userId !== req.user!.id && !isAdmin(req.user)) {
        throw new AppError(403, 'FORBIDDEN', 'You do not have permission to cancel this order');
      }
      if (order.status !== 'PENDING') {
        throw new AppError(409, 'INVALID_ORDER_STATE', `Cannot cancel order in state ${order.status}`);
      }
      if (order.payments.length > 0) {
        throw new AppError(
          409,
          'PAYMENT_IN_PROGRESS',
          'Cannot cancel an order with a pending or approved payment',
        );
      }

      const cancelled = await tx.order.update({
        where: { id },
        data: { status: 'CANCELLED' },
      });
      await tx.couponRedemption.updateMany({
        where: { orderId: id, status: 'RESERVED' },
        data: { status: 'RELEASED', releasedAt: new Date() },
      });
      await writeAuditLog(tx, {
        actorUserId: req.user!.id,
        action: 'ORDER_CANCELLED',
        entityType: 'Order',
        entityId: id,
        ipAddress: req.ip ?? null,
      });
      return cancelled;
    });

    sendSuccess(res, 'Order cancelled successfully', formatOrder(updated));
  });

  return router;
}
