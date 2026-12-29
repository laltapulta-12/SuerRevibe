import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { requireRoles } from '../../middlewares/auth.js';
import type { AppPrismaClient } from '../../services/prisma.js';
import { AppError } from '../../utils/app-error.js';
import { formatBdt } from '../../utils/money.js';
import { normalizeCouponCode } from '../../utils/normalize.js';
import { paginationQuerySchema, toSkipTake, uuidParamSchema } from '../../utils/pagination.js';
import { sendPage, sendSuccess } from '../../utils/response.js';
import { evaluateCouponInTx } from './coupons.service.js';

const baseCouponSchema = z.object({
  code: z.string().trim().min(2).max(80).transform(normalizeCouponCode),
  description: z.string().trim().max(1000).nullable().optional(),
  discountType: z.enum(['PERCENTAGE', 'FIXED']),
  discountValue: z.number().int().min(1),
  maxDiscountMinor: z.number().int().min(1).nullable().optional(),
  minOrderMinor: z.number().int().min(0).default(0),
  maxUses: z.number().int().min(1).nullable().optional(),
  maxUsesPerUser: z.number().int().min(1).nullable().optional(),
  startsAt: z.string().datetime().nullable().optional(),
  expiresAt: z.string().datetime().nullable().optional(),
  isActive: z.boolean().default(true),
  appliesToAll: z.boolean().default(false),
  courseIds: z.array(z.string().uuid()).default([]),
});

const createCouponSchema = baseCouponSchema
  .refine((d) => d.discountType !== 'PERCENTAGE' || d.discountValue <= 100, {
    path: ['discountValue'],
    message: 'Percentage discount cannot exceed 100',
  })
  .refine((d) => d.appliesToAll || d.courseIds.length > 0, {
    path: ['courseIds'],
    message: 'Specify courseIds or set appliesToAll to true',
  })
  .refine(
    (d) => !d.startsAt || !d.expiresAt || new Date(d.expiresAt) > new Date(d.startsAt),
    { path: ['expiresAt'], message: 'expiresAt must be after startsAt' },
  );

const updateCouponSchema = z.object({
  description: z.string().trim().max(1000).nullable().optional(),
  maxDiscountMinor: z.number().int().min(1).nullable().optional(),
  minOrderMinor: z.number().int().min(0).optional(),
  maxUses: z.number().int().min(1).nullable().optional(),
  maxUsesPerUser: z.number().int().min(1).nullable().optional(),
  startsAt: z.string().datetime().nullable().optional(),
  expiresAt: z.string().datetime().nullable().optional(),
  isActive: z.boolean().optional(),
  appliesToAll: z.boolean().optional(),
  courseIds: z.array(z.string().uuid()).optional(),
});

const validateCouponSchema = z.object({
  code: z.string().trim().min(1).max(80),
  courseIds: z.array(z.string().uuid()).min(1).max(20),
});

export function createCouponsRouter(deps: {
  prisma: AppPrismaClient;
  requireAuth: RequestHandler;
}) {
  const router = Router();
  const adminOnly = [deps.requireAuth, requireRoles('ADMIN')];

  router.post('/validate', deps.requireAuth, async (req, res) => {
    const input = validateCouponSchema.parse(req.body);
    const uniqueCourseIds = [...new Set(input.courseIds)];
    const courses = await deps.prisma.course.findMany({
      where: { id: { in: uniqueCourseIds }, status: 'PUBLISHED' },
      select: { id: true, title: true, priceMinor: true },
    });
    if (courses.length !== uniqueCourseIds.length) {
      throw new AppError(404, 'COURSE_NOT_FOUND', 'One or more courses were not found');
    }

    const evaluation = await deps.prisma.$transaction((tx) =>
      evaluateCouponInTx(tx, {
        code: input.code,
        userId: req.user!.id,
        courses,
        lockRow: false,
      }),
    );

    sendSuccess(res, 'Coupon is valid', {
      code: evaluation.code,
      discountType: evaluation.discountType,
      discountValue: evaluation.discountValue,
      eligibleCourseIds: evaluation.eligibleCourseIds,
      subtotalMinor: evaluation.subtotalMinor,
      subtotalBdt: formatBdt(evaluation.subtotalMinor),
      discountMinor: evaluation.discountMinor,
      discountBdt: formatBdt(evaluation.discountMinor),
      totalMinor: evaluation.totalMinor,
      totalBdt: formatBdt(evaluation.totalMinor),
    });
  });

  router.post('/', ...adminOnly, async (req, res) => {
    const input = createCouponSchema.parse(req.body);
    const uniqueCourseIds = [...new Set(input.courseIds)];

    const coupon = await deps.prisma.coupon.create({
      data: {
        code: input.code,
        description: input.description ?? null,
        discountType: input.discountType,
        discountValue: input.discountValue,
        maxDiscountMinor: input.maxDiscountMinor ?? null,
        minOrderMinor: input.minOrderMinor,
        maxUses: input.maxUses ?? null,
        maxUsesPerUser: input.maxUsesPerUser ?? null,
        startsAt: input.startsAt ? new Date(input.startsAt) : null,
        expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
        isActive: input.isActive,
        appliesToAll: input.appliesToAll,
        createdById: req.user!.id,
        courses:
          !input.appliesToAll && uniqueCourseIds.length
            ? { createMany: { data: uniqueCourseIds.map((courseId) => ({ courseId })) } }
            : undefined,
      },
      include: { courses: { select: { courseId: true } } },
    });

    sendSuccess(res, 'Coupon created successfully', coupon, 201);
  });

  router.get('/', ...adminOnly, async (req, res) => {
    const query = paginationQuerySchema.parse(req.query);
    const { skip, take } = toSkipTake(query);
    const [coupons, total] = await Promise.all([
      deps.prisma.coupon.findMany({
        orderBy: { createdAt: 'desc' },
        skip,
        take,
        include: {
          courses: { select: { courseId: true } },
          _count: { select: { redemptions: { where: { status: { in: ['RESERVED', 'REDEEMED'] } } } } },
        },
      }),
      deps.prisma.coupon.count(),
    ]);

    const data = coupons.map(({ _count, ...c }) => ({
      ...c,
      activeUsageCount: _count.redemptions,
    }));
    sendPage(res, data, { page: query.page, limit: query.limit, total });
  });

  router.get('/:id', ...adminOnly, async (req, res) => {
    const { id } = uuidParamSchema.parse(req.params);
    const coupon = await deps.prisma.coupon.findUnique({
      where: { id },
      include: {
        courses: {
          select: { course: { select: { id: true, title: true, slug: true } } },
        },
        _count: {
          select: {
            redemptions: { where: { status: { in: ['RESERVED', 'REDEEMED'] } } },
          },
        },
      },
    });
    if (!coupon) throw new AppError(404, 'COUPON_NOT_FOUND', 'Coupon not found');
    const { _count, ...rest } = coupon;
    sendSuccess(res, 'Coupon retrieved successfully', {
      ...rest,
      activeUsageCount: _count.redemptions,
    });
  });

  router.patch('/:id', ...adminOnly, async (req, res) => {
    const { id } = uuidParamSchema.parse(req.params);
    const input = updateCouponSchema.parse(req.body);
    const existing = await deps.prisma.coupon.findUnique({ where: { id } });
    if (!existing) throw new AppError(404, 'COUPON_NOT_FOUND', 'Coupon not found');

    const updated = await deps.prisma.$transaction(async (tx) => {
      if (input.courseIds !== undefined) {
        await tx.couponCourse.deleteMany({ where: { couponId: id } });
        const unique = [...new Set(input.courseIds)];
        if (unique.length > 0) {
          await tx.couponCourse.createMany({
            data: unique.map((courseId) => ({ couponId: id, courseId })),
          });
        }
      }
      return tx.coupon.update({
        where: { id },
        data: {
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.maxDiscountMinor !== undefined
            ? { maxDiscountMinor: input.maxDiscountMinor }
            : {}),
          ...(input.minOrderMinor !== undefined ? { minOrderMinor: input.minOrderMinor } : {}),
          ...(input.maxUses !== undefined ? { maxUses: input.maxUses } : {}),
          ...(input.maxUsesPerUser !== undefined ? { maxUsesPerUser: input.maxUsesPerUser } : {}),
          ...(input.startsAt !== undefined
            ? { startsAt: input.startsAt ? new Date(input.startsAt) : null }
            : {}),
          ...(input.expiresAt !== undefined
            ? { expiresAt: input.expiresAt ? new Date(input.expiresAt) : null }
            : {}),
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
          ...(input.appliesToAll !== undefined ? { appliesToAll: input.appliesToAll } : {}),
        },
        include: { courses: { select: { courseId: true } } },
      });
    });

    sendSuccess(res, 'Coupon updated successfully', updated);
  });

  router.delete('/:id', ...adminOnly, async (req, res) => {
    const { id } = uuidParamSchema.parse(req.params);
    await deps.prisma.coupon.delete({ where: { id } });
    sendSuccess(res, 'Coupon deleted successfully', null);
  });

  return router;
}
