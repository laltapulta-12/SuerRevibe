import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { requireRoles } from '../../middlewares/auth.js';
import {
  assertCanManageCourse,
  canManageCourse,
  isEnrolledInCourse,
} from '../../services/access.js';
import type { AppPrismaClient } from '../../services/prisma.js';
import { isValidStorageKey, type StorageService } from '../../services/storage.js';
import { AppError } from '../../utils/app-error.js';
import {
  extractYouTubeVideoId,
  youtubeEmbedUrl,
  youtubeWatchUrl,
} from '../../utils/normalize.js';
import { makeUuidParamSchema, uuidParamSchema } from '../../utils/pagination.js';
import { sendSuccess } from '../../utils/response.js';

const createSectionSchema = z.object({
  title: z.string().trim().min(2).max(250),
  description: z.string().trim().max(2000).nullable().optional(),
  position: z.number().int().min(1).optional(),
});

const updateSectionSchema = z.object({
  title: z.string().trim().min(2).max(250).optional(),
  description: z.string().trim().max(2000).nullable().optional(),
  position: z.number().int().min(1).optional(),
});

const createLessonSchema = z.object({
  title: z.string().trim().min(2).max(250),
  description: z.string().trim().max(10_000).nullable().optional(),
  youtubeVideoId: z.string().trim().max(300).nullable().optional(),
  youtubeUrl: z.string().trim().max(300).nullable().optional(),
  durationSeconds: z.number().int().min(0).max(86_400).nullable().optional(),
  isPreview: z.boolean().default(false),
  isPublished: z.boolean().default(true),
  isRequired: z.boolean().default(true),
  position: z.number().int().min(1).optional(),
});

const updateLessonSchema = z.object({
  title: z.string().trim().min(2).max(250).optional(),
  description: z.string().trim().max(10_000).nullable().optional(),
  youtubeVideoId: z.string().trim().max(300).nullable().optional(),
  youtubeUrl: z.string().trim().max(300).nullable().optional(),
  durationSeconds: z.number().int().min(0).max(86_400).nullable().optional(),
  isPreview: z.boolean().optional(),
  isPublished: z.boolean().optional(),
  isRequired: z.boolean().optional(),
  position: z.number().int().min(1).optional(),
});

const createResourceSchema = z
  .object({
    title: z.string().trim().min(2).max(250),
    storageKey: z
      .string()
      .refine((k) => isValidStorageKey(k) && k.startsWith('resources/'), 'Invalid resource key')
      .nullable()
      .optional(),
    externalUrl: z.string().url().max(2000).nullable().optional(),
    resourceType: z.string().trim().min(2).max(40).default('OTHER'),
  })
  .refine((data) => Boolean(data.storageKey) || Boolean(data.externalUrl), {
    message: 'Either storageKey or externalUrl is required',
  });

function resolveYouTubeId(input: { youtubeVideoId?: string | null; youtubeUrl?: string | null }) {
  const raw = input.youtubeUrl !== undefined ? input.youtubeUrl : input.youtubeVideoId;
  if (raw === undefined) return undefined;
  if (raw === null || raw.trim() === '') return null;
  const extracted = extractYouTubeVideoId(raw);
  if (!extracted) {
    throw new AppError(400, 'INVALID_YOUTUBE_URL', 'Please provide a valid YouTube video URL or 11-character ID');
  }
  return extracted;
}

function formatLesson(lesson: {
  id: string;
  sectionId: string;
  title: string;
  description: string | null;
  youtubeVideoId: string | null;
  durationSeconds: number | null;
  isPreview: boolean;
  isPublished: boolean;
  isRequired: boolean;
  position: number;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    ...lesson,
    youtubeUrl: lesson.youtubeVideoId ? youtubeWatchUrl(lesson.youtubeVideoId) : null,
    youtubeEmbedUrl: lesson.youtubeVideoId ? youtubeEmbedUrl(lesson.youtubeVideoId) : null,
  };
}

export function createLessonsRouter(deps: {
  prisma: AppPrismaClient;
  storage: StorageService;
  requireAuth: RequestHandler;
  optionalAuth: RequestHandler;
}) {
  const router = Router();
  const staffOnly = [deps.requireAuth, requireRoles('INSTRUCTOR', 'ADMIN')];

  // Sections
  router.post('/courses/:courseId/sections', ...staffOnly, async (req, res) => {
    const { courseId } = makeUuidParamSchema('courseId').parse(req.params);
    await assertCanManageCourse(deps.prisma, courseId, req.user);
    const input = createSectionSchema.parse(req.body);

    const position =
      input.position ??
      ((
        await deps.prisma.courseSection.aggregate({
          where: { courseId },
          _max: { position: true },
        })
      )._max.position ?? 0) + 1;

    const section = await deps.prisma.courseSection.create({
      data: {
        courseId,
        title: input.title,
        description: input.description ?? null,
        position,
      },
    });
    sendSuccess(res, 'Section created successfully', section, 201);
  });

  router.patch('/sections/:id', ...staffOnly, async (req, res) => {
    const { id } = uuidParamSchema.parse(req.params);
    const existing = await deps.prisma.courseSection.findUnique({
      where: { id },
      select: { id: true, courseId: true },
    });
    if (!existing) throw new AppError(404, 'SECTION_NOT_FOUND', 'Section not found');
    await assertCanManageCourse(deps.prisma, existing.courseId, req.user);

    const input = updateSectionSchema.parse(req.body);
    const updated = await deps.prisma.courseSection.update({
      where: { id },
      data: {
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.position !== undefined ? { position: input.position } : {}),
      },
    });
    sendSuccess(res, 'Section updated successfully', updated);
  });

  router.delete('/sections/:id', ...staffOnly, async (req, res) => {
    const { id } = uuidParamSchema.parse(req.params);
    const existing = await deps.prisma.courseSection.findUnique({
      where: { id },
      select: { id: true, courseId: true },
    });
    if (!existing) throw new AppError(404, 'SECTION_NOT_FOUND', 'Section not found');
    await assertCanManageCourse(deps.prisma, existing.courseId, req.user);

    await deps.prisma.courseSection.delete({ where: { id } });
    sendSuccess(res, 'Section deleted successfully', null);
  });

  // Lessons
  router.post('/sections/:sectionId/lessons', ...staffOnly, async (req, res) => {
    const { sectionId } = makeUuidParamSchema('sectionId').parse(req.params);
    const section = await deps.prisma.courseSection.findUnique({
      where: { id: sectionId },
      select: { id: true, courseId: true },
    });
    if (!section) throw new AppError(404, 'SECTION_NOT_FOUND', 'Section not found');
    await assertCanManageCourse(deps.prisma, section.courseId, req.user);

    const input = createLessonSchema.parse(req.body);
    const youtubeVideoId = resolveYouTubeId(input) ?? null;

    const position =
      input.position ??
      ((
        await deps.prisma.lesson.aggregate({
          where: { sectionId },
          _max: { position: true },
        })
      )._max.position ?? 0) + 1;

    const lesson = await deps.prisma.lesson.create({
      data: {
        sectionId,
        title: input.title,
        description: input.description ?? null,
        youtubeVideoId,
        durationSeconds: input.durationSeconds ?? null,
        isPreview: input.isPreview,
        isPublished: input.isPublished,
        isRequired: input.isRequired,
        position,
      },
    });
    sendSuccess(res, 'Lesson created successfully', formatLesson(lesson), 201);
  });

  router.get('/lessons/:id', deps.optionalAuth, async (req, res) => {
    const { id } = uuidParamSchema.parse(req.params);
    const lesson = await deps.prisma.lesson.findUnique({
      where: { id },
      include: {
        section: {
          select: {
            id: true,
            title: true,
            courseId: true,
            course: { select: { id: true, title: true, slug: true, status: true } },
          },
        },
        resources: { orderBy: { createdAt: 'asc' } },
      },
    });
    if (!lesson) throw new AppError(404, 'LESSON_NOT_FOUND', 'Lesson not found');

    const courseId = lesson.section.courseId;
    const manager = await canManageCourse(deps.prisma, courseId, req.user);
    if ((!lesson.isPublished || lesson.section.course.status !== 'PUBLISHED') && !manager) {
      throw new AppError(404, 'LESSON_NOT_FOUND', 'Lesson not found');
    }

    const enrolled = req.user ? await isEnrolledInCourse(deps.prisma, courseId, req.user.id) : false;
    if (!manager && !enrolled && !lesson.isPreview) {
      throw new AppError(403, 'COURSE_ACCESS_DENIED', 'Enroll in this course to access this lesson');
    }

    const resources = await Promise.all(
      lesson.resources.map(async (r) => ({
        id: r.id,
        title: r.title,
        resourceType: r.resourceType,
        externalUrl: r.externalUrl,
        downloadUrl: r.storageKey ? await deps.storage.getDownloadUrl(r.storageKey) : null,
        createdAt: r.createdAt,
      })),
    );

    const { resources: _unused, section, ...rest } = lesson;
    void _unused;
    sendSuccess(res, 'Lesson retrieved successfully', {
      ...formatLesson(rest),
      section: { id: section.id, title: section.title, courseId: section.courseId },
      course: section.course,
      resources,
    });
  });

  router.patch('/lessons/:id', ...staffOnly, async (req, res) => {
    const { id } = uuidParamSchema.parse(req.params);
    const existing = await deps.prisma.lesson.findUnique({
      where: { id },
      include: { section: { select: { courseId: true } } },
    });
    if (!existing) throw new AppError(404, 'LESSON_NOT_FOUND', 'Lesson not found');
    await assertCanManageCourse(deps.prisma, existing.section.courseId, req.user);

    const input = updateLessonSchema.parse(req.body);
    const youtubeVideoId = resolveYouTubeId(input);

    const updated = await deps.prisma.lesson.update({
      where: { id },
      data: {
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(youtubeVideoId !== undefined ? { youtubeVideoId } : {}),
        ...(input.durationSeconds !== undefined ? { durationSeconds: input.durationSeconds } : {}),
        ...(input.isPreview !== undefined ? { isPreview: input.isPreview } : {}),
        ...(input.isPublished !== undefined ? { isPublished: input.isPublished } : {}),
        ...(input.isRequired !== undefined ? { isRequired: input.isRequired } : {}),
        ...(input.position !== undefined ? { position: input.position } : {}),
      },
    });
    sendSuccess(res, 'Lesson updated successfully', formatLesson(updated));
  });

  router.delete('/lessons/:id', ...staffOnly, async (req, res) => {
    const { id } = uuidParamSchema.parse(req.params);
    const existing = await deps.prisma.lesson.findUnique({
      where: { id },
      include: { section: { select: { courseId: true } } },
    });
    if (!existing) throw new AppError(404, 'LESSON_NOT_FOUND', 'Lesson not found');
    await assertCanManageCourse(deps.prisma, existing.section.courseId, req.user);

    await deps.prisma.lesson.delete({ where: { id } });
    sendSuccess(res, 'Lesson deleted successfully', null);
  });

  // Learning resources
  router.post('/lessons/:lessonId/resources', ...staffOnly, async (req, res) => {
    const { lessonId } = makeUuidParamSchema('lessonId').parse(req.params);
    const lesson = await deps.prisma.lesson.findUnique({
      where: { id: lessonId },
      include: { section: { select: { courseId: true } } },
    });
    if (!lesson) throw new AppError(404, 'LESSON_NOT_FOUND', 'Lesson not found');
    await assertCanManageCourse(deps.prisma, lesson.section.courseId, req.user);

    const input = createResourceSchema.parse(req.body);
    const resource = await deps.prisma.lessonResource.create({
      data: {
        lessonId,
        title: input.title,
        storageKey: input.storageKey ?? null,
        externalUrl: input.externalUrl ?? null,
        resourceType: input.resourceType,
      },
    });
    sendSuccess(res, 'Resource added successfully', resource, 201);
  });

  router.delete('/resources/:id', ...staffOnly, async (req, res) => {
    const { id } = uuidParamSchema.parse(req.params);
    const resource = await deps.prisma.lessonResource.findUnique({
      where: { id },
      include: { lesson: { include: { section: { select: { courseId: true } } } } },
    });
    if (!resource) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Resource not found');
    await assertCanManageCourse(deps.prisma, resource.lesson.section.courseId, req.user);

    await deps.prisma.lessonResource.delete({ where: { id } });
    if (resource.storageKey) {
      await deps.storage.delete(resource.storageKey).catch(() => undefined);
    }
    sendSuccess(res, 'Resource deleted successfully', null);
  });

  return router;
}
