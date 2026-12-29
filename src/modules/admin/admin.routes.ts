import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { requireRoles } from '../../middlewares/auth.js';
import { writeAuditLog } from '../../services/audit.js';
import type { AppPrismaClient } from '../../services/prisma.js';
import { AppError } from '../../utils/app-error.js';
import { formatBdt } from '../../utils/money.js';
import { paginationQuerySchema, toSkipTake, uuidParamSchema } from '../../utils/pagination.js';
import { sendPage, sendSuccess } from '../../utils/response.js';

const updateUserStatusSchema = z.object({
  isActive: z.boolean(),
});

const updateUserRolesSchema = z.object({
  roles: z.array(z.enum(['STUDENT', 'INSTRUCTOR', 'ADMIN'])).min(1),
});

const listUsersQuerySchema = paginationQuerySchema.extend({
  q: z.string().trim().max(200).optional(),
  role: z.enum(['STUDENT', 'INSTRUCTOR', 'ADMIN']).optional(),
  isActive: z.enum(['true', 'false']).optional(),
});

const listOrdersQuerySchema = paginationQuerySchema.extend({
  status: z.enum(['PENDING', 'PAID', 'CANCELLED', 'EXPIRED', 'REFUNDED']).optional(),
});

const listPaymentsQuerySchema = paginationQuerySchema.extend({
  status: z.enum(['PENDING', 'APPROVED', 'REJECTED']).optional(),
  method: z.enum(['BKASH', 'NAGAD', 'ROCKET', 'BANK_TRANSFER', 'OTHER']).optional(),
});

const listCoursesQuerySchema = paginationQuerySchema.extend({
  status: z.enum(['DRAFT', 'PUBLISHED', 'ARCHIVED']).optional(),
  q: z.string().trim().max(200).optional(),
});

export function createAdminRouter(deps: {
  prisma: AppPrismaClient;
  requireAuth: RequestHandler;
}) {
  const router = Router();
  router.use(deps.requireAuth, requireRoles('ADMIN'));

  router.get('/dashboard', async (_req, res) => {
    const [
      totalStudents,
      totalInstructors,
      totalCourses,
      publishedCourses,
      totalEnrollments,
      pendingPayments,
      approvedPaymentsAgg,
      couponRedemptions,
    ] = await Promise.all([
      deps.prisma.userRole.count({ where: { role: 'STUDENT' } }),
      deps.prisma.userRole.count({ where: { role: 'INSTRUCTOR' } }),
      deps.prisma.course.count(),
      deps.prisma.course.count({ where: { status: 'PUBLISHED' } }),
      deps.prisma.enrollment.count({ where: { status: { in: ['ACTIVE', 'COMPLETED'] } } }),
      deps.prisma.payment.count({ where: { status: 'PENDING' } }),
      deps.prisma.payment.aggregate({
        where: { status: 'APPROVED' },
        _sum: { amountMinor: true },
        _count: { id: true },
      }),
      deps.prisma.couponRedemption.count({ where: { status: 'REDEEMED' } }),
    ]);

    const verifiedRevenueMinor = approvedPaymentsAgg._sum.amountMinor ?? 0;

    sendSuccess(res, 'Admin dashboard retrieved successfully', {
      totalStudents,
      totalInstructors,
      totalCourses,
      publishedCourses,
      totalEnrollments,
      pendingPayments,
      approvedPaymentCount: approvedPaymentsAgg._count.id,
      verifiedRevenueMinor,
      verifiedRevenueBdt: formatBdt(verifiedRevenueMinor),
      couponRedemptions,
    });
  });

  router.get('/users', async (req, res) => {
    const query = listUsersQuerySchema.parse(req.query);
    const { skip, take } = toSkipTake(query);
    const where = {
      ...(query.isActive !== undefined ? { isActive: query.isActive === 'true' } : {}),
      ...(query.role ? { roles: { some: { role: query.role } } } : {}),
      ...(query.q
        ? {
            OR: [
              { name: { contains: query.q, mode: 'insensitive' as const } },
              { email: { contains: query.q, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    };

    const [users, total] = await Promise.all([
      deps.prisma.user.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
        select: {
          id: true,
          name: true,
          email: true,
          phone: true,
          isActive: true,
          createdAt: true,
          updatedAt: true,
          roles: { select: { role: true } },
          instructorProfile: { select: { id: true, designation: true } },
        },
      }),
      deps.prisma.user.count({ where }),
    ]);

    const data = users.map((u) => ({ ...u, roles: u.roles.map((r) => r.role) }));
    sendPage(res, data, { page: query.page, limit: query.limit, total });
  });

  router.patch('/users/:id/status', async (req, res) => {
    const { id } = uuidParamSchema.parse(req.params);
    const { isActive } = updateUserStatusSchema.parse(req.body);
    if (id === req.user!.id && !isActive) {
      throw new AppError(400, 'CANNOT_DEACTIVATE_SELF', 'Admins cannot deactivate their own account');
    }

    const updated = await deps.prisma.$transaction(async (tx) => {
      const user = await tx.user.update({
        where: { id },
        data: { isActive },
        select: { id: true, name: true, email: true, isActive: true },
      });
      if (!isActive) {
        await tx.refreshSession.updateMany({
          where: { userId: id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }
      await writeAuditLog(tx, {
        actorUserId: req.user!.id,
        action: isActive ? 'USER_ACTIVATED' : 'USER_DEACTIVATED',
        entityType: 'User',
        entityId: id,
        ipAddress: req.ip ?? null,
      });
      return user;
    });

    sendSuccess(res, 'User status updated successfully', updated);
  });

  router.patch('/users/:id/roles', async (req, res) => {
    const { id } = uuidParamSchema.parse(req.params);
    const { roles } = updateUserRolesSchema.parse(req.body);
    const uniqueRoles = [...new Set(roles)];

    const target = await deps.prisma.user.findUnique({ where: { id }, select: { id: true } });
    if (!target) throw new AppError(404, 'USER_NOT_FOUND', 'User not found');

    await deps.prisma.$transaction(async (tx) => {
      await tx.userRole.deleteMany({ where: { userId: id } });
      await tx.userRole.createMany({
        data: uniqueRoles.map((role) => ({ userId: id, role })),
      });
      if (uniqueRoles.includes('INSTRUCTOR')) {
        await tx.instructorProfile.upsert({
          where: { userId: id },
          create: { userId: id },
          update: {},
        });
      }
      await writeAuditLog(tx, {
        actorUserId: req.user!.id,
        action: 'USER_ROLES_UPDATED',
        entityType: 'User',
        entityId: id,
        ipAddress: req.ip ?? null,
        details: { roles: uniqueRoles },
      });
    });

    sendSuccess(res, 'User roles updated successfully', { id, roles: uniqueRoles });
  });

  router.get('/courses', async (req, res) => {
    const query = listCoursesQuerySchema.parse(req.query);
    const { skip, take } = toSkipTake(query);
    const where = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.q ? { title: { contains: query.q, mode: 'insensitive' as const } } : {}),
    };

    const [courses, total] = await Promise.all([
      deps.prisma.course.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
        include: {
          category: { select: { id: true, name: true } },
          _count: { select: { enrollments: true, sections: true, orderItems: true } },
        },
      }),
      deps.prisma.course.count({ where }),
    ]);

    const data = courses.map((c) => ({ ...c, priceBdt: formatBdt(c.priceMinor) }));
    sendPage(res, data, { page: query.page, limit: query.limit, total });
  });

  router.get('/orders', async (req, res) => {
    const query = listOrdersQuerySchema.parse(req.query);
    const { skip, take } = toSkipTake(query);
    const where = { ...(query.status ? { status: query.status } : {}) };

    const [orders, total] = await Promise.all([
      deps.prisma.order.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
        include: {
          user: { select: { id: true, name: true, email: true } },
          coupon: { select: { id: true, code: true } },
          items: { select: { course: { select: { id: true, title: true } }, lineTotalMinor: true } },
          payments: { select: { id: true, method: true, transactionId: true, status: true } },
        },
      }),
      deps.prisma.order.count({ where }),
    ]);

    const data = orders.map((o) => ({
      ...o,
      subtotalBdt: formatBdt(o.subtotalMinor),
      discountBdt: formatBdt(o.discountMinor),
      totalBdt: formatBdt(o.totalMinor),
    }));
    sendPage(res, data, { page: query.page, limit: query.limit, total });
  });

  router.get('/payments', async (req, res) => {
    const query = listPaymentsQuerySchema.parse(req.query);
    const { skip, take } = toSkipTake(query);
    const where = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.method ? { method: query.method } : {}),
    };

    const [payments, total] = await Promise.all([
      deps.prisma.payment.findMany({
        where,
        orderBy: { submittedAt: 'desc' },
        skip,
        take,
        include: {
          submittedBy: { select: { id: true, name: true, email: true } },
          reviewedBy: { select: { id: true, name: true } },
          order: {
            select: {
              id: true,
              status: true,
              totalMinor: true,
              items: { select: { course: { select: { id: true, title: true } } } },
            },
          },
        },
      }),
      deps.prisma.payment.count({ where }),
    ]);

    const data = payments.map((p) => ({ ...p, amountBdt: formatBdt(p.amountMinor) }));
    sendPage(res, data, { page: query.page, limit: query.limit, total });
  });

  router.get('/reports', async (_req, res) => {
    const [revenueByMethod, ordersByStatus, topCoupons, topCourses] = await Promise.all([
      deps.prisma.payment.groupBy({
        by: ['method'],
        where: { status: 'APPROVED' },
        _sum: { amountMinor: true },
        _count: { id: true },
      }),
      deps.prisma.order.groupBy({
        by: ['status'],
        _count: { id: true },
        _sum: { totalMinor: true },
      }),
      deps.prisma.couponRedemption.groupBy({
        by: ['couponId'],
        where: { status: 'REDEEMED' },
        _count: { id: true },
        _sum: { discountMinor: true },
        orderBy: { _count: { id: 'desc' } },
        take: 10,
      }),
      deps.prisma.enrollment.groupBy({
        by: ['courseId'],
        where: { status: { in: ['ACTIVE', 'COMPLETED'] } },
        _count: { id: true },
        orderBy: { _count: { id: 'desc' } },
        take: 10,
      }),
    ]);

    const couponIds = topCoupons.map((c) => c.couponId);
    const courseIds = topCourses.map((c) => c.courseId);

    const [coupons, courses] = await Promise.all([
      couponIds.length
        ? deps.prisma.coupon.findMany({
            where: { id: { in: couponIds } },
            select: { id: true, code: true },
          })
        : [],
      courseIds.length
        ? deps.prisma.course.findMany({
            where: { id: { in: courseIds } },
            select: { id: true, title: true, slug: true },
          })
        : [],
    ]);

    const couponMap = new Map(coupons.map((c) => [c.id, c.code]));
    const courseMap = new Map(courses.map((c) => [c.id, c]));

    sendSuccess(res, 'Admin reports retrieved successfully', {
      revenueByMethod: revenueByMethod.map((r) => ({
        method: r.method,
        count: r._count.id,
        amountMinor: r._sum.amountMinor ?? 0,
        amountBdt: formatBdt(r._sum.amountMinor ?? 0),
      })),
      ordersByStatus: ordersByStatus.map((o) => ({
        status: o.status,
        count: o._count.id,
        totalMinor: o._sum.totalMinor ?? 0,
        totalBdt: formatBdt(o._sum.totalMinor ?? 0),
      })),
      topCoupons: topCoupons.map((c) => ({
        couponId: c.couponId,
        code: couponMap.get(c.couponId) ?? 'UNKNOWN',
        redeemedCount: c._count.id,
        totalDiscountMinor: c._sum.discountMinor ?? 0,
        totalDiscountBdt: formatBdt(c._sum.discountMinor ?? 0),
      })),
      topCourses: topCourses.map((c) => ({
        courseId: c.courseId,
        title: courseMap.get(c.courseId)?.title ?? 'UNKNOWN',
        slug: courseMap.get(c.courseId)?.slug ?? '',
        enrollmentCount: c._count.id,
      })),
    });
  });

  router.get('/audit-logs', async (req, res) => {
    const query = paginationQuerySchema.parse(req.query);
    const { skip, take } = toSkipTake(query);
    const [logs, total] = await Promise.all([
      deps.prisma.auditLog.findMany({
        orderBy: { createdAt: 'desc' },
        skip,
        take,
        include: {
          actor: { select: { id: true, name: true, email: true } },
        },
      }),
      deps.prisma.auditLog.count(),
    ]);
    sendPage(res, logs, { page: query.page, limit: query.limit, total });
  });

  return router;
}
