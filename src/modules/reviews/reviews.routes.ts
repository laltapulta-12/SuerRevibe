import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { isAdmin, isEnrolledInCourse } from '../../services/access.js';
import type { AppPrismaClient } from '../../services/prisma.js';
import { AppError } from '../../utils/app-error.js';
import {
  makeUuidParamSchema,
  paginationQuerySchema,
  toSkipTake,
  uuidParamSchema,
} from '../../utils/pagination.js';
import { sendPage, sendSuccess } from '../../utils/response.js';

const createReviewSchema = z.object({
  rating: z.number().int().min(1).max(5),
  comment: z.string().trim().max(3000).nullable().optional(),
});

const updateReviewSchema = z.object({
  rating: z.number().int().min(1).max(5).optional(),
  comment: z.string().trim().max(3000).nullable().optional(),
});

export function createReviewsRouter(deps: {
  prisma: AppPrismaClient;
  requireAuth: RequestHandler;
}) {
  const router = Router();

  router.post('/courses/:courseId/reviews', deps.requireAuth, async (req, res) => {
    const { courseId } = makeUuidParamSchema('courseId').parse(req.params);
    const input = createReviewSchema.parse(req.body);

    const enrolled = await isEnrolledInCourse(deps.prisma, courseId, req.user!.id);
    if (!enrolled) {
      throw new AppError(
        403,
        'COURSE_ACCESS_DENIED',
        'Only enrolled students can review this course',
      );
    }

    const existing = await deps.prisma.review.findUnique({
      where: { userId_courseId: { userId: req.user!.id, courseId } },
      select: { id: true },
    });
    if (existing) {
      throw new AppError(409, 'REVIEW_ALREADY_EXISTS', 'You have already reviewed this course');
    }

    const review = await deps.prisma.review.create({
      data: {
        userId: req.user!.id,
        courseId,
        rating: input.rating,
        comment: input.comment ?? null,
      },
      include: {
        user: { select: { id: true, name: true, profileImageKey: true } },
      },
    });
    sendSuccess(res, 'Review submitted successfully', review, 201);
  });

  router.get('/courses/:courseId/reviews', async (req, res) => {
    const { courseId } = makeUuidParamSchema('courseId').parse(req.params);
    const query = paginationQuerySchema.parse(req.query);
    const { skip, take } = toSkipTake(query);
    const where = { courseId, isPublished: true };

    const [reviews, total] = await Promise.all([
      deps.prisma.review.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
        include: {
          user: { select: { id: true, name: true, profileImageKey: true } },
        },
      }),
      deps.prisma.review.count({ where }),
    ]);

    sendPage(res, reviews, { page: query.page, limit: query.limit, total });
  });

  router.patch('/reviews/:id', deps.requireAuth, async (req, res) => {
    const { id } = uuidParamSchema.parse(req.params);
    const existing = await deps.prisma.review.findUnique({ where: { id } });
    if (!existing) throw new AppError(404, 'REVIEW_NOT_FOUND', 'Review not found');
    if (existing.userId !== req.user!.id && !isAdmin(req.user)) {
      throw new AppError(403, 'FORBIDDEN', 'You can only edit your own review');
    }

    const input = updateReviewSchema.parse(req.body);
    const updated = await deps.prisma.review.update({
      where: { id },
      data: {
        ...(input.rating !== undefined ? { rating: input.rating } : {}),
        ...(input.comment !== undefined ? { comment: input.comment } : {}),
      },
    });
    sendSuccess(res, 'Review updated successfully', updated);
  });

  router.delete('/reviews/:id', deps.requireAuth, async (req, res) => {
    const { id } = uuidParamSchema.parse(req.params);
    const existing = await deps.prisma.review.findUnique({ where: { id } });
    if (!existing) throw new AppError(404, 'REVIEW_NOT_FOUND', 'Review not found');
    if (existing.userId !== req.user!.id && !isAdmin(req.user)) {
      throw new AppError(403, 'FORBIDDEN', 'You can only delete your own review');
    }

    await deps.prisma.review.delete({ where: { id } });
    sendSuccess(res, 'Review deleted successfully', null);
  });

  return router;
}
