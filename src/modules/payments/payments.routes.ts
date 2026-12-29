import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { requireRoles } from '../../middlewares/auth.js';
import { isAdmin } from '../../services/access.js';
import { createNotification, writeAuditLog } from '../../services/audit.js';
import { fulfillOrderInTx } from '../../services/fulfillment.js';
import type { AppPrismaClient } from '../../services/prisma.js';
import { isValidStorageKey, type StorageService } from '../../services/storage.js';
import { AppError } from '../../utils/app-error.js';
import { bdtToMinor, formatBdt } from '../../utils/money.js';
import { normalizeTransactionId } from '../../utils/normalize.js';
import { uuidParamSchema } from '../../utils/pagination.js';
import { sendSuccess } from '../../utils/response.js';

const submitPaymentSchema = z
  .object({
    orderId: z.string().uuid(),
    method: z.enum(['BKASH', 'NAGAD', 'ROCKET', 'BANK_TRANSFER', 'OTHER']),
    transactionId: z.string().trim().min(3).max(150).transform(normalizeTransactionId),
    senderPhone: z.string().trim().min(6).max(30).optional(),
    amountMinor: z.number().int().min(1).optional(),
    amountBdt: z.number().finite().positive().optional(),
    screenshotKey: z
      .string()
      .refine((k) => isValidStorageKey(k) && k.startsWith('payments/'), 'Invalid payment screenshot key')
      .optional(),
  })
  .refine((d) => d.amountMinor !== undefined || d.amountBdt !== undefined, {
    path: ['amountMinor'],
    message: 'Provide either amountMinor or amountBdt',
  });

const reviewPaymentSchema = z.object({
  note: z.string().trim().max(1000).optional(),
});

function formatPayment<T extends { amountMinor: number }>(payment: T) {
  return { ...payment, amountBdt: formatBdt(payment.amountMinor) };
}

export function createPaymentsRouter(deps: {
  prisma: AppPrismaClient;
  storage: StorageService;
  requireAuth: RequestHandler;
}) {
  const router = Router();
  const adminOnly = [deps.requireAuth, requireRoles('ADMIN')];

  router.post('/', deps.requireAuth, async (req, res) => {
    const input = submitPaymentSchema.parse(req.body);
    const amountMinor = input.amountMinor ?? bdtToMinor(input.amountBdt!);
    const userId = req.user!.id;

    const payment = await deps.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM orders WHERE id = ${input.orderId}::uuid FOR UPDATE`;

      const order = await tx.order.findUnique({
        where: { id: input.orderId },
        select: { id: true, userId: true, status: true, totalMinor: true, expiresAt: true },
      });

      if (!order) {
        throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found');
      }
      if (order.userId !== userId) {
        throw new AppError(403, 'FORBIDDEN', 'You can only submit payment for your own order');
      }
      if (order.status !== 'PENDING') {
        throw new AppError(
          409,
          'INVALID_ORDER_STATE',
          `Payment cannot be submitted for an order in state ${order.status}`,
        );
      }
      if (order.expiresAt < new Date()) {
        await tx.order.update({ where: { id: order.id }, data: { status: 'EXPIRED' } });
        await tx.couponRedemption.updateMany({
          where: { orderId: order.id, status: 'RESERVED' },
          data: { status: 'RELEASED', releasedAt: new Date() },
        });
        throw new AppError(409, 'ORDER_EXPIRED', 'This order has expired. Please create a new order.');
      }
      if (amountMinor !== order.totalMinor) {
        throw new AppError(
          400,
          'AMOUNT_MISMATCH',
          `Payment amount must equal the order total of ${formatBdt(order.totalMinor)} BDT`,
        );
      }

      const openPayment = await tx.payment.findFirst({
        where: { orderId: order.id, status: { in: ['PENDING', 'APPROVED'] } },
        select: { id: true },
      });
      if (openPayment) {
        throw new AppError(
          409,
          'PAYMENT_ALREADY_SUBMITTED',
          'A pending or approved payment already exists for this order',
        );
      }

      const duplicateTrx = await tx.payment.findFirst({
        where: {
          method: input.method,
          transactionId: input.transactionId,
          status: { in: ['PENDING', 'APPROVED'] },
        },
        select: { id: true },
      });
      if (duplicateTrx) {
        throw new AppError(
          409,
          'DUPLICATE_TRANSACTION_ID',
          'This transaction ID has already been submitted',
        );
      }

      const created = await tx.payment.create({
        data: {
          orderId: order.id,
          submittedById: userId,
          method: input.method,
          transactionId: input.transactionId,
          senderPhone: input.senderPhone ?? null,
          screenshotKey: input.screenshotKey ?? null,
          amountMinor,
          status: 'PENDING',
        },
      });

      await writeAuditLog(tx, {
        actorUserId: userId,
        action: 'PAYMENT_SUBMITTED',
        entityType: 'Payment',
        entityId: created.id,
        ipAddress: req.ip ?? null,
        details: { orderId: order.id, method: input.method, amountMinor },
      });

      return created;
    });

    sendSuccess(
      res,
      'Payment submitted successfully and is pending admin verification',
      formatPayment(payment),
      201,
    );
  });

  router.get('/:id', deps.requireAuth, async (req, res) => {
    const { id } = uuidParamSchema.parse(req.params);
    const payment = await deps.prisma.payment.findUnique({
      where: { id },
      include: {
        order: {
          select: {
            id: true,
            userId: true,
            status: true,
            totalMinor: true,
            items: { select: { course: { select: { id: true, title: true, slug: true } } } },
          },
        },
        submittedBy: { select: { id: true, name: true, email: true } },
        reviewedBy: { select: { id: true, name: true } },
      },
    });
    if (!payment) throw new AppError(404, 'PAYMENT_NOT_FOUND', 'Payment not found');
    if (payment.submittedById !== req.user!.id && !isAdmin(req.user)) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have permission to view this payment');
    }

    const screenshotUrl = payment.screenshotKey
      ? await deps.storage.getDownloadUrl(payment.screenshotKey)
      : null;

    sendSuccess(res, 'Payment retrieved successfully', {
      ...formatPayment(payment),
      screenshotUrl,
    });
  });

  router.post('/:id/approve', ...adminOnly, async (req, res) => {
    const { id } = uuidParamSchema.parse(req.params);
    const input = reviewPaymentSchema.parse(req.body ?? {});

    const result = await deps.prisma.$transaction(async (tx) => {
      // Lock payment row first to verify existence and get orderId.
      const paymentRef = await tx.$queryRaw<{ id: string; order_id: string }[]>`
        SELECT id, order_id FROM payments WHERE id = ${id}::uuid FOR UPDATE
      `;
      const ref = paymentRef[0];
      if (!ref) throw new AppError(404, 'PAYMENT_NOT_FOUND', 'Payment not found');

      // Lock parent order row.
      await tx.$queryRaw`SELECT id FROM orders WHERE id = ${ref.order_id}::uuid FOR UPDATE`;

      const payment = await tx.payment.findUniqueOrThrow({
        where: { id },
        include: { order: { select: { id: true, status: true, totalMinor: true, userId: true } } },
      });

      if (payment.status !== 'PENDING') {
        throw new AppError(
          409,
          'PAYMENT_ALREADY_PROCESSED',
          `Payment has already been ${payment.status.toLowerCase()}`,
        );
      }
      if (payment.order.status !== 'PENDING') {
        throw new AppError(
          409,
          'INVALID_ORDER_STATE',
          `Order is in state ${payment.order.status} and cannot be approved`,
        );
      }
      if (payment.amountMinor !== payment.order.totalMinor) {
        throw new AppError(
          409,
          'AMOUNT_MISMATCH',
          'Submitted payment amount does not match the order total',
        );
      }

      const now = new Date();
      const updatedPayment = await tx.payment.update({
        where: { id },
        data: {
          status: 'APPROVED',
          reviewedById: req.user!.id,
          reviewedAt: now,
          reviewNote: input.note ?? null,
        },
      });

      const fulfillment = await fulfillOrderInTx(tx, {
        orderId: payment.orderId,
        actorUserId: req.user!.id,
        action: 'PAYMENT_APPROVED',
        ipAddress: req.ip ?? null,
      });

      return { payment: updatedPayment, enrolledCourseIds: fulfillment.enrolledCourseIds };
    });

    sendSuccess(res, 'Payment approved and enrollments activated', {
      payment: formatPayment(result.payment),
      enrolledCourseIds: result.enrolledCourseIds,
    });
  });

  router.post('/:id/reject', ...adminOnly, async (req, res) => {
    const { id } = uuidParamSchema.parse(req.params);
    const input = reviewPaymentSchema.parse(req.body ?? {});

    const updatedPayment = await deps.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM payments WHERE id = ${id}::uuid FOR UPDATE
      `;
      if (!locked[0]) throw new AppError(404, 'PAYMENT_NOT_FOUND', 'Payment not found');

      const payment = await tx.payment.findUniqueOrThrow({ where: { id } });
      if (payment.status !== 'PENDING') {
        throw new AppError(
          409,
          'PAYMENT_ALREADY_PROCESSED',
          `Payment has already been ${payment.status.toLowerCase()}`,
        );
      }

      const rejected = await tx.payment.update({
        where: { id },
        data: {
          status: 'REJECTED',
          reviewedById: req.user!.id,
          reviewedAt: new Date(),
          reviewNote: input.note ?? null,
        },
      });

      await writeAuditLog(tx, {
        actorUserId: req.user!.id,
        action: 'PAYMENT_REJECTED',
        entityType: 'Payment',
        entityId: id,
        ipAddress: req.ip ?? null,
        details: { orderId: payment.orderId, note: input.note ?? null },
      });

      await createNotification(tx, {
        userId: payment.submittedById,
        title: 'Payment Rejected',
        message: input.note
          ? `Your payment verification was rejected: ${input.note}. You may submit a corrected payment.`
          : 'Your payment verification was rejected. Please review your details and resubmit.',
        type: 'PAYMENT_REJECTED',
      });

      return rejected;
    });

    sendSuccess(res, 'Payment rejected', formatPayment(updatedPayment));
  });

  return router;
}
