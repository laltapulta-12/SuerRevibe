import { Router, type RequestHandler } from 'express';
import { Prisma } from '../../generated/prisma/client.js';
import { requireRoles } from '../../middlewares/auth.js';
import {
  assertCanManageCourse,
  canManageCourse,
  isAdmin,
  isEnrolledInCourse,
} from '../../services/access.js';
import { writeAuditLog } from '../../services/audit.js';
import type { AppPrismaClient } from '../../services/prisma.js';
import { AppError } from '../../utils/app-error.js';
import { bdtToMinor, formatBdt } from '../../utils/money.js';
import { slugify, youtubeEmbedUrl, youtubeWatchUrl } from '../../utils/normalize.js';
import { toSkipTake, uuidParamSchema } from '../../utils/pagination.js';
import { sendPage, sendSuccess } from '../../utils/response.js';
import {
  assignInstructorSchema,
  createCourseSchema,
  listCoursesQuerySchema,
  updateCourseSchema,
} from './courses.schemas.js';

function resolvePriceMinor(input: { priceMinor?: number; priceBdt?: number }): number | undefined {
  if (input.priceMinor !== undefined) return input.priceMinor;
  if (input.priceBdt !== undefined) return bdtToMinor(input.priceBdt);
  return undefined;
}

function courseSummaryInclude() {
  return {
    category: { select: { id: true, name: true, slug: true } },
    institution: { select: { id: true, name: true, code: true } },
    department: { select: { id: true, name: true, code: true } },
    semester: { select: { id: true, name: true, sequence: true } },
    instructors: {
      select: {
        instructor: {
          select: {
            id: true,
            designation: true,
            bio: true,
            user: { select: { id: true, name: true, profileImageKey: true } },
          },
        },
      },
    },
    _count: {
      select: {
        sections: true,
        enrollments: { where: { status: { in: ['ACTIVE', 'COMPLETED'] } } },
        reviews: { where: { isPublished: true } },
      },
    },
  } satisfies Prisma.CourseInclude;
}

export function createCoursesRouter(deps: {
  prisma: AppPrismaClient;
  requireAuth: RequestHandler;
  optionalAuth: RequestHandler;
}) {
  const router = Router();
  const staffOnly = [deps.requireAuth, requireRoles('INSTRUCTOR', 'ADMIN')];
  const adminOnly = [deps.requireAuth, requireRoles('ADMIN')];

  router.get('/', deps.optionalAuth, async (req, res) => {
    const query = listCoursesQuerySchema.parse(req.query);
    const admin = isAdmin(req.user);

    const where: Prisma.CourseWhereInput = {
      status: admin && query.status ? query.status : 'PUBLISHED',
      ...(query.type ? { type: query.type } : {}),
      ...(query.categoryId ? { categoryId: query.categoryId } : {}),
      ...(query.institutionId ? { institutionId: query.institutionId } : {}),
      ...(query.departmentId ? { departmentId: query.departmentId } : {}),
      ...(query.semesterId ? { semesterId: query.semesterId } : {}),
      ...(query.isFree === 'true'
        ? { priceMinor: 0 }
        : query.isFree === 'false'
          ? { priceMinor: { gt: 0 } }
          : {}),
      ...(query.q
        ? {
            OR: [
              { title: { contains: query.q, mode: 'insensitive' } },
              { description: { contains: query.q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const orderBy: Prisma.CourseOrderByWithRelationInput =
      query.sort === 'price_asc'
        ? { priceMinor: 'asc' }
        : query.sort === 'price_desc'
          ? { priceMinor: 'desc' }
          : query.sort === 'title_asc'
            ? { title: 'asc' }
            : { createdAt: 'desc' };

    const { skip, take } = toSkipTake(query);
    const [courses, total] = await Promise.all([
      deps.prisma.course.findMany({
        where,
        orderBy,
        skip,
        take,
        include: courseSummaryInclude(),
      }),
      deps.prisma.course.count({ where }),
    ]);

    const courseIds = courses.map((c) => c.id);
    const ratings = courseIds.length
      ? await deps.prisma.review.groupBy({
          by: ['courseId'],
          where: { courseId: { in: courseIds }, isPublished: true },
          _avg: { rating: true },
          _count: { rating: true },
        })
      : [];
    const ratingMap = new Map(ratings.map((r) => [r.courseId, r]));

    const data = courses.map(({ _count, instructors, ...course }) => {
      const r = ratingMap.get(course.id);
      return {
        ...course,
        priceBdt: formatBdt(course.priceMinor),
        isFree: course.priceMinor === 0,
        instructors: instructors.map((i) => ({
          id: i.instructor.id,
          userId: i.instructor.user.id,
          name: i.instructor.user.name,
          designation: i.instructor.designation,
          bio: i.instructor.bio,
          profileImageKey: i.instructor.user.profileImageKey,
        })),
        stats: {
          sectionCount: _count.sections,
          enrollmentCount: _count.enrollments,
          reviewCount: _count.reviews,
          averageRating: r?._avg.rating ? Number(r._avg.rating.toFixed(2)) : null,
        },
      };
    });

    sendPage(res, data, { page: query.page, limit: query.limit, total });
  });

  // Instructor/admin dashboard list (registered BEFORE /:slug so "mine" is not parsed as a slug).
  router.get('/mine', ...staffOnly, async (req, res) => {
    const query = listCoursesQuerySchema.parse(req.query);
    const admin = isAdmin(req.user);
    const instructorProfileId = req.user!.instructorProfileId;

    if (!admin && !instructorProfileId) {
      sendPage(res, [], { page: query.page, limit: query.limit, total: 0 });
      return;
    }

    const where: Prisma.CourseWhereInput = {
      ...(!admin
        ? { instructors: { some: { instructorId: instructorProfileId! } } }
        : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.type ? { type: query.type } : {}),
      ...(query.q
        ? {
            OR: [
              { title: { contains: query.q, mode: 'insensitive' } },
              { description: { contains: query.q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const { skip, take } = toSkipTake(query);
    const [courses, total] = await Promise.all([
      deps.prisma.course.findMany({
        where,
        orderBy: { updatedAt: 'desc' },
        skip,
        take,
        include: courseSummaryInclude(),
      }),
      deps.prisma.course.count({ where }),
    ]);

    const data = courses.map(({ _count, instructors, ...course }) => ({
      ...course,
      priceBdt: formatBdt(course.priceMinor),
      isFree: course.priceMinor === 0,
      instructors: instructors.map((i) => ({
        id: i.instructor.id,
        userId: i.instructor.user.id,
        name: i.instructor.user.name,
        designation: i.instructor.designation,
        bio: i.instructor.bio,
        profileImageKey: i.instructor.user.profileImageKey,
      })),
      stats: {
        sectionCount: _count.sections,
        enrollmentCount: _count.enrollments,
        reviewCount: _count.reviews,
      },
    }));

    sendPage(res, data, { page: query.page, limit: query.limit, total });
  });

  router.get('/:slug', deps.optionalAuth, async (req, res) => {
    const slug = String(req.params.slug ?? '').trim();
    if (!slug) throw new AppError(400, 'INVALID_SLUG', 'Course slug is required');

    const course = await deps.prisma.course.findUnique({
      where: { slug },
      include: {
        ...courseSummaryInclude(),
        sections: {
          orderBy: { position: 'asc' },
          include: {
            lessons: {
              orderBy: { position: 'asc' },
              include: {
                resources: {
                  orderBy: { createdAt: 'asc' },
                },
              },
            },
          },
        },
      },
    });

    if (!course) {
      throw new AppError(404, 'COURSE_NOT_FOUND', 'Course not found');
    }

    const manager = await canManageCourse(deps.prisma, course.id, req.user);
    if (course.status !== 'PUBLISHED' && !manager) {
      throw new AppError(404, 'COURSE_NOT_FOUND', 'Course not found');
    }

    const enrolled = req.user ? await isEnrolledInCourse(deps.prisma, course.id, req.user.id) : false;
    const canViewPaidContent = manager || enrolled;

    const ratingAgg = await deps.prisma.review.aggregate({
      where: { courseId: course.id, isPublished: true },
      _avg: { rating: true },
      _count: { rating: true },
    });

    const { _count, instructors, sections, ...rest } = course;
    const safeSections = sections.map((section) => ({
      id: section.id,
      title: section.title,
      description: section.description,
      position: section.position,
      lessons: section.lessons
        .filter((lesson) => manager || lesson.isPublished)
        .map((lesson) => {
          const unlocked = canViewPaidContent || lesson.isPreview;
          return {
            id: lesson.id,
            title: lesson.title,
            description: unlocked ? lesson.description : null,
            durationSeconds: lesson.durationSeconds,
            isPreview: lesson.isPreview,
            isPublished: lesson.isPublished,
            isRequired: lesson.isRequired,
            position: lesson.position,
            isLocked: !unlocked,
            youtubeVideoId: unlocked ? lesson.youtubeVideoId : null,
            youtubeUrl:
              unlocked && lesson.youtubeVideoId ? youtubeWatchUrl(lesson.youtubeVideoId) : null,
            youtubeEmbedUrl:
              unlocked && lesson.youtubeVideoId ? youtubeEmbedUrl(lesson.youtubeVideoId) : null,
            resources: unlocked
              ? lesson.resources.map((r) => ({
                  id: r.id,
                  title: r.title,
                  resourceType: r.resourceType,
                  externalUrl: r.externalUrl,
                  hasFile: Boolean(r.storageKey),
                }))
              : [],
          };
        }),
    }));

    sendSuccess(res, 'Course retrieved successfully', {
      ...rest,
      priceBdt: formatBdt(course.priceMinor),
      isFree: course.priceMinor === 0,
      isEnrolled: enrolled,
      canManage: manager,
      instructors: instructors.map((i) => ({
        id: i.instructor.id,
        userId: i.instructor.user.id,
        name: i.instructor.user.name,
        designation: i.instructor.designation,
        bio: i.instructor.bio,
        profileImageKey: i.instructor.user.profileImageKey,
      })),
      sections: safeSections,
      stats: {
        sectionCount: _count.sections,
        enrollmentCount: _count.enrollments,
        reviewCount: ratingAgg._count.rating,
        averageRating: ratingAgg._avg.rating ? Number(ratingAgg._avg.rating.toFixed(2)) : null,
      },
    });
  });

  router.post('/', ...staffOnly, async (req, res) => {
    const input = createCourseSchema.parse(req.body);
    const slug = slugify(input.slug ?? input.title);
    if (!slug) throw new AppError(400, 'INVALID_SLUG', 'Course slug cannot be empty');
    const priceMinor = resolvePriceMinor(input) ?? 0;

    const course = await deps.prisma.$transaction(async (tx) => {
      const created = await tx.course.create({
        data: {
          title: input.title,
          slug,
          type: input.type,
          description: input.description ?? null,
          categoryId: input.categoryId ?? null,
          institutionId: input.institutionId ?? null,
          departmentId: input.departmentId ?? null,
          semesterId: input.semesterId ?? null,
          thumbnailUrl: input.thumbnailUrl ?? null,
          priceMinor,
          status: 'DRAFT',
        },
      });

      // Automatically assign the creating instructor so they own their course.
      if (req.user!.roles.includes('INSTRUCTOR')) {
        const profile = await tx.instructorProfile.upsert({
          where: { userId: req.user!.id },
          create: { userId: req.user!.id },
          update: {},
        });
        await tx.courseInstructor.create({
          data: { courseId: created.id, instructorId: profile.id },
        });
      }

      await writeAuditLog(tx, {
        actorUserId: req.user!.id,
        action: 'COURSE_CREATED',
        entityType: 'Course',
        entityId: created.id,
        ipAddress: req.ip ?? null,
      });

      return created;
    });

    sendSuccess(
      res,
      'Course created successfully',
      { ...course, priceBdt: formatBdt(course.priceMinor), isFree: course.priceMinor === 0 },
      201,
    );
  });

  router.patch('/:id', ...staffOnly, async (req, res) => {
    const { id } = uuidParamSchema.parse(req.params);
    await assertCanManageCourse(deps.prisma, id, req.user);
    const input = updateCourseSchema.parse(req.body);

    const slug = input.slug !== undefined ? slugify(input.slug) : undefined;
    if (slug !== undefined && !slug) {
      throw new AppError(400, 'INVALID_SLUG', 'Course slug cannot be empty');
    }
    const priceMinor = resolvePriceMinor(input);

    const updated = await deps.prisma.course.update({
      where: { id },
      data: {
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(slug !== undefined ? { slug } : {}),
        ...(input.type !== undefined ? { type: input.type } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.categoryId !== undefined ? { categoryId: input.categoryId } : {}),
        ...(input.institutionId !== undefined ? { institutionId: input.institutionId } : {}),
        ...(input.departmentId !== undefined ? { departmentId: input.departmentId } : {}),
        ...(input.semesterId !== undefined ? { semesterId: input.semesterId } : {}),
        ...(input.thumbnailUrl !== undefined ? { thumbnailUrl: input.thumbnailUrl } : {}),
        ...(priceMinor !== undefined ? { priceMinor } : {}),
      },
    });

    sendSuccess(res, 'Course updated successfully', {
      ...updated,
      priceBdt: formatBdt(updated.priceMinor),
      isFree: updated.priceMinor === 0,
    });
  });

  router.post('/:id/publish', ...staffOnly, async (req, res) => {
    const { id } = uuidParamSchema.parse(req.params);
    await assertCanManageCourse(deps.prisma, id, req.user);

    const updated = await deps.prisma.$transaction(async (tx) => {
      const course = await tx.course.update({
        where: { id },
        data: { status: 'PUBLISHED', publishedAt: new Date() },
      });
      await writeAuditLog(tx, {
        actorUserId: req.user!.id,
        action: 'COURSE_PUBLISHED',
        entityType: 'Course',
        entityId: id,
        ipAddress: req.ip ?? null,
      });
      return course;
    });

    sendSuccess(res, 'Course published successfully', {
      ...updated,
      priceBdt: formatBdt(updated.priceMinor),
    });
  });

  router.post('/:id/unpublish', ...staffOnly, async (req, res) => {
    const { id } = uuidParamSchema.parse(req.params);
    await assertCanManageCourse(deps.prisma, id, req.user);

    const updated = await deps.prisma.course.update({
      where: { id },
      data: { status: 'DRAFT' },
    });
    sendSuccess(res, 'Course unpublished successfully', {
      ...updated,
      priceBdt: formatBdt(updated.priceMinor),
    });
  });

  router.post('/:id/archive', ...staffOnly, async (req, res) => {
    const { id } = uuidParamSchema.parse(req.params);
    await assertCanManageCourse(deps.prisma, id, req.user);

    const updated = await deps.prisma.course.update({
      where: { id },
      data: { status: 'ARCHIVED' },
    });
    sendSuccess(res, 'Course archived successfully', {
      ...updated,
      priceBdt: formatBdt(updated.priceMinor),
    });
  });

  router.delete('/:id', ...staffOnly, async (req, res) => {
    const { id } = uuidParamSchema.parse(req.params);
    await assertCanManageCourse(deps.prisma, id, req.user);

    await deps.prisma.course.delete({ where: { id } });
    sendSuccess(res, 'Course deleted successfully', null);
  });

  router.post('/:id/instructors', ...adminOnly, async (req, res) => {
    const { id } = uuidParamSchema.parse(req.params);
    const { userId } = assignInstructorSchema.parse(req.body);

    const course = await deps.prisma.course.findUnique({ where: { id }, select: { id: true } });
    if (!course) throw new AppError(404, 'COURSE_NOT_FOUND', 'Course not found');

    const user = await deps.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, roles: { select: { role: true } } },
    });
    if (!user) throw new AppError(404, 'USER_NOT_FOUND', 'User not found');

    const result = await deps.prisma.$transaction(async (tx) => {
      if (!user.roles.some((r) => r.role === 'INSTRUCTOR')) {
        await tx.userRole.create({ data: { userId, role: 'INSTRUCTOR' } });
      }
      const profile = await tx.instructorProfile.upsert({
        where: { userId },
        create: { userId },
        update: {},
      });
      await tx.courseInstructor.upsert({
        where: { courseId_instructorId: { courseId: id, instructorId: profile.id } },
        create: { courseId: id, instructorId: profile.id },
        update: {},
      });
      return profile;
    });

    sendSuccess(res, 'Instructor assigned to course', result, 201);
  });

  router.delete('/:id/instructors/:instructorId', ...adminOnly, async (req, res) => {
    const courseId = String(req.params.id ?? '');
    const instructorId = String(req.params.instructorId ?? '');
    await deps.prisma.courseInstructor.delete({
      where: { courseId_instructorId: { courseId, instructorId } },
    });
    sendSuccess(res, 'Instructor removed from course', null);
  });

  return router;
}
