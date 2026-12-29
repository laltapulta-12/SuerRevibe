import { Router, type RequestHandler } from 'express';
import { assertCanManageCourse, canManageCourse, isAdmin } from '../../services/access.js';
import type { AppPrismaClient } from '../../services/prisma.js';
import { AppError } from '../../utils/app-error.js';
import { formatBdt } from '../../utils/money.js';
import {
  makeUuidParamSchema,
  paginationQuerySchema,
  toSkipTake,
  uuidParamSchema,
} from '../../utils/pagination.js';
import { sendPage, sendSuccess } from '../../utils/response.js';

export function createEnrollmentsRouter(deps: {
  prisma: AppPrismaClient;
  requireAuth: RequestHandler;
}) {
  const router = Router();

  router.post('/courses/:courseId/enroll', deps.requireAuth, async (req, res) => {
    const { courseId } = makeUuidParamSchema('courseId').parse(req.params);
    const userId = req.user!.id;

    const course = await deps.prisma.course.findUnique({
      where: { id: courseId },
      select: { id: true, title: true, status: true, priceMinor: true },
    });
    if (!course || course.status !== 'PUBLISHED') {
      throw new AppError(404, 'COURSE_NOT_FOUND', 'Published course not found');
    }

    if (course.priceMinor > 0) {
      throw new AppError(
        402,
        'PAYMENT_REQUIRED',
        'This is a paid course. Please create an order and submit payment verification.',
      );
    }

    const existing = await deps.prisma.enrollment.findUnique({
      where: { userId_courseId: { userId, courseId } },
    });
    if (existing && (existing.status === 'ACTIVE' || existing.status === 'COMPLETED')) {
      throw new AppError(409, 'ALREADY_ENROLLED', 'You are already enrolled in this course');
    }

    const enrollment = existing
      ? await deps.prisma.enrollment.update({
          where: { id: existing.id },
          data: { status: 'ACTIVE', enrolledAt: new Date() },
        })
      : await deps.prisma.enrollment.create({
          data: { userId, courseId, status: 'ACTIVE' },
        });

    sendSuccess(res, 'Enrolled in course successfully', enrollment, 201);
  });

  router.get('/enrollments/me', deps.requireAuth, async (req, res) => {
    const query = paginationQuerySchema.parse(req.query);
    const { skip, take } = toSkipTake(query);
    const where = { userId: req.user!.id };

    const [enrollments, total] = await Promise.all([
      deps.prisma.enrollment.findMany({
        where,
        orderBy: { enrolledAt: 'desc' },
        skip,
        take,
        include: {
          course: {
            select: {
              id: true,
              title: true,
              slug: true,
              type: true,
              thumbnailUrl: true,
              priceMinor: true,
              status: true,
            },
          },
        },
      }),
      deps.prisma.enrollment.count({ where }),
    ]);

    const data = enrollments.map((e) => ({
      ...e,
      course: {
        ...e.course,
        priceBdt: formatBdt(e.course.priceMinor),
      },
    }));

    sendPage(res, data, { page: query.page, limit: query.limit, total });
  });

  router.get('/courses/:courseId/enrollments', deps.requireAuth, async (req, res) => {
    const { courseId } = makeUuidParamSchema('courseId').parse(req.params);
    await assertCanManageCourse(deps.prisma, courseId, req.user);
    const query = paginationQuerySchema.parse(req.query);
    const { skip, take } = toSkipTake(query);
    const where = { courseId };

    const [enrollments, total] = await Promise.all([
      deps.prisma.enrollment.findMany({
        where,
        orderBy: { enrolledAt: 'desc' },
        skip,
        take,
        include: {
          user: { select: { id: true, name: true, email: true, profileImageKey: true } },
        },
      }),
      deps.prisma.enrollment.count({ where }),
    ]);

    sendPage(res, enrollments, { page: query.page, limit: query.limit, total });
  });

  router.get('/enrollments/:id', deps.requireAuth, async (req, res) => {
    const { id } = uuidParamSchema.parse(req.params);
    const enrollment = await deps.prisma.enrollment.findUnique({
      where: { id },
      include: {
        course: {
          select: { id: true, title: true, slug: true, type: true, thumbnailUrl: true },
        },
        user: { select: { id: true, name: true, email: true } },
      },
    });
    if (!enrollment) throw new AppError(404, 'ENROLLMENT_NOT_FOUND', 'Enrollment not found');

    const isOwner = enrollment.userId === req.user!.id;
    const manager = await canManageCourse(deps.prisma, enrollment.courseId, req.user);
    if (!isOwner && !manager && !isAdmin(req.user)) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have permission to view this enrollment');
    }

    sendSuccess(res, 'Enrollment retrieved successfully', {
      ...enrollment,
      user: isOwner || isAdmin(req.user)
        ? enrollment.user
        : { id: enrollment.user.id, name: enrollment.user.name },
    });
  });

  return router;
}
