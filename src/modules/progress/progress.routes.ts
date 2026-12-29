import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { assertCourseContentAccess } from '../../services/access.js';
import type { AppPrismaClient } from '../../services/prisma.js';
import { AppError } from '../../utils/app-error.js';
import { makeUuidParamSchema } from '../../utils/pagination.js';
import { sendSuccess } from '../../utils/response.js';

const completeLessonSchema = z.object({
  completed: z.boolean().default(true),
  lastPositionSeconds: z.number().int().min(0).max(86_400).optional(),
});

export function createProgressRouter(deps: {
  prisma: AppPrismaClient;
  requireAuth: RequestHandler;
}) {
  const router = Router();

  router.post('/lessons/:lessonId/complete', deps.requireAuth, async (req, res) => {
    const { lessonId } = makeUuidParamSchema('lessonId').parse(req.params);
    const input = completeLessonSchema.parse(req.body ?? {});

    const lesson = await deps.prisma.lesson.findUnique({
      where: { id: lessonId },
      include: { section: { select: { courseId: true } } },
    });
    if (!lesson) throw new AppError(404, 'LESSON_NOT_FOUND', 'Lesson not found');

    await assertCourseContentAccess(deps.prisma, lesson.section.courseId, req.user);
    const completedAt = input.completed ? new Date() : null;

    const progress = await deps.prisma.lessonProgress.upsert({
      where: {
        userId_lessonId: { userId: req.user!.id, lessonId },
      },
      create: {
        userId: req.user!.id,
        lessonId,
        completedAt,
        lastPositionSeconds: input.lastPositionSeconds ?? 0,
      },
      update: {
        completedAt,
        ...(input.lastPositionSeconds !== undefined
          ? { lastPositionSeconds: input.lastPositionSeconds }
          : {}),
      },
    });

    sendSuccess(res, 'Lesson progress updated successfully', {
      ...progress,
      isCompleted: Boolean(progress.completedAt),
    });
  });

  router.get('/courses/:courseId/progress', deps.requireAuth, async (req, res) => {
    const { courseId } = makeUuidParamSchema('courseId').parse(req.params);
    await assertCourseContentAccess(deps.prisma, courseId, req.user);

    const requiredLessons = await deps.prisma.lesson.findMany({
      where: {
        isPublished: true,
        isRequired: true,
        section: { courseId },
      },
      select: { id: true, title: true, sectionId: true, position: true },
    });

    const allProgress = await deps.prisma.lessonProgress.findMany({
      where: {
        userId: req.user!.id,
        lesson: { section: { courseId } },
      },
      select: {
        lessonId: true,
        completedAt: true,
        lastPositionSeconds: true,
        updatedAt: true,
      },
    });

    const requiredIds = new Set(requiredLessons.map((l) => l.id));
    const completedRequiredCount = allProgress.filter(
      (p) => p.completedAt !== null && requiredIds.has(p.lessonId),
    ).length;

    const totalRequiredLessons = requiredLessons.length;
    const completionPercent =
      totalRequiredLessons > 0
        ? Math.round((completedRequiredCount / totalRequiredLessons) * 100)
        : 0;

    sendSuccess(res, 'Course progress retrieved successfully', {
      courseId,
      totalRequiredLessons,
      completedRequiredLessons: completedRequiredCount,
      completionPercent,
      isCourseCompleted: totalRequiredLessons > 0 && completedRequiredCount >= totalRequiredLessons,
      lessons: allProgress.map((p) => ({
        ...p,
        isCompleted: Boolean(p.completedAt),
      })),
    });
  });

  return router;
}
