import { Router, type RequestHandler } from 'express';
import type { AppPrismaClient } from '../../services/prisma.js';
import { AppError } from '../../utils/app-error.js';
import { formatBdt } from '../../utils/money.js';
import { makeUuidParamSchema } from '../../utils/pagination.js';
import { sendSuccess } from '../../utils/response.js';

export function createWishlistsRouter(deps: {
  prisma: AppPrismaClient;
  requireAuth: RequestHandler;
}) {
  const router = Router();

  router.post('/:courseId', deps.requireAuth, async (req, res) => {
    const { courseId } = makeUuidParamSchema('courseId').parse(req.params);
    const course = await deps.prisma.course.findUnique({
      where: { id: courseId },
      select: { id: true, status: true },
    });
    if (!course || course.status !== 'PUBLISHED') {
      throw new AppError(404, 'COURSE_NOT_FOUND', 'Published course not found');
    }

    const item = await deps.prisma.wishlist.upsert({
      where: { userId_courseId: { userId: req.user!.id, courseId } },
      create: { userId: req.user!.id, courseId },
      update: {},
    });
    sendSuccess(res, 'Course added to wishlist', item, 201);
  });

  router.delete('/:courseId', deps.requireAuth, async (req, res) => {
    const { courseId } = makeUuidParamSchema('courseId').parse(req.params);
    await deps.prisma.wishlist.deleteMany({
      where: { userId: req.user!.id, courseId },
    });
    sendSuccess(res, 'Course removed from wishlist', null);
  });

  router.get('/', deps.requireAuth, async (req, res) => {
    const items = await deps.prisma.wishlist.findMany({
      where: { userId: req.user!.id },
      orderBy: { createdAt: 'desc' },
      include: {
        course: {
          select: {
            id: true,
            title: true,
            slug: true,
            type: true,
            priceMinor: true,
            thumbnailUrl: true,
            status: true,
          },
        },
      },
    });

    const data = items.map((item) => ({
      ...item,
      course: {
        ...item.course,
        priceBdt: formatBdt(item.course.priceMinor),
        isFree: item.course.priceMinor === 0,
      },
    }));
    sendSuccess(res, 'Wishlist retrieved successfully', data);
  });

  return router;
}
