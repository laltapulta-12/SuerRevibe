import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { requireRoles } from '../../middlewares/auth.js';
import { createUploadMiddleware } from '../../middlewares/upload.js';
import {
  assertCanManageCourse,
  assertCourseContentAccess,
  canManageCourse,
} from '../../services/access.js';
import { createNotification } from '../../services/audit.js';
import type { AppPrismaClient } from '../../services/prisma.js';
import type { StorageService } from '../../services/storage.js';
import { AppError } from '../../utils/app-error.js';
import { makeUuidParamSchema, uuidParamSchema } from '../../utils/pagination.js';
import { sendSuccess } from '../../utils/response.js';

const createAssignmentSchema = z.object({
  sectionId: z.string().uuid().nullable().optional(),
  title: z.string().trim().min(2).max(250),
  instructions: z.string().trim().min(5).max(20_000),
  totalMarks: z.number().int().min(1).max(1000),
  deadline: z.string().datetime().nullable().optional(),
  allowLateSubmission: z.boolean().default(false),
  maxAttempts: z.number().int().min(1).max(20).default(1),
  isPublished: z.boolean().default(false),
});

const updateAssignmentSchema = z.object({
  sectionId: z.string().uuid().nullable().optional(),
  title: z.string().trim().min(2).max(250).optional(),
  instructions: z.string().trim().min(5).max(20_000).optional(),
  totalMarks: z.number().int().min(1).max(1000).optional(),
  deadline: z.string().datetime().nullable().optional(),
  allowLateSubmission: z.boolean().optional(),
  maxAttempts: z.number().int().min(1).max(20).optional(),
  isPublished: z.boolean().optional(),
});

const gradeSubmissionSchema = z.object({
  marksObtained: z.number().int().min(0),
  feedback: z.string().trim().max(5000).nullable().optional(),
  status: z.enum(['GRADED', 'RETURNED']).default('GRADED'),
});

const submitTextSchema = z.object({
  textResponse: z.string().trim().max(20_000).optional(),
});

export function createAssignmentsRouter(deps: {
  prisma: AppPrismaClient;
  storage: StorageService;
  requireAuth: RequestHandler;
}) {
  const router = Router();
  const staffOnly = [deps.requireAuth, requireRoles('INSTRUCTOR', 'ADMIN')];
  const upload = createUploadMiddleware(deps.storage.maxFileBytes);

  router.post('/courses/:courseId/assignments', ...staffOnly, async (req, res) => {
    const { courseId } = makeUuidParamSchema('courseId').parse(req.params);
    await assertCanManageCourse(deps.prisma, courseId, req.user);
    const input = createAssignmentSchema.parse(req.body);

    const assignment = await deps.prisma.assignment.create({
      data: {
        courseId,
        sectionId: input.sectionId ?? null,
        createdById: req.user!.id,
        title: input.title,
        instructions: input.instructions,
        totalMarks: input.totalMarks,
        deadline: input.deadline ? new Date(input.deadline) : null,
        allowLateSubmission: input.allowLateSubmission,
        maxAttempts: input.maxAttempts,
        isPublished: input.isPublished,
      },
    });
    sendSuccess(res, 'Assignment created successfully', assignment, 201);
  });

  router.get('/courses/:courseId/assignments', deps.requireAuth, async (req, res) => {
    const { courseId } = makeUuidParamSchema('courseId').parse(req.params);
    const { isManager } = await assertCourseContentAccess(deps.prisma, courseId, req.user);

    const assignments = await deps.prisma.assignment.findMany({
      where: {
        courseId,
        ...(isManager ? {} : { isPublished: true }),
      },
      orderBy: [{ deadline: 'asc' }, { createdAt: 'desc' }],
    });
    sendSuccess(res, 'Assignments retrieved successfully', assignments);
  });

  // Registered BEFORE /assignments/:id so "me" is not parsed as an assignment UUID.
  router.get('/assignments/me/submissions', deps.requireAuth, async (req, res) => {
    const submissions = await deps.prisma.assignmentSubmission.findMany({
      where: { studentId: req.user!.id },
      orderBy: { submittedAt: 'desc' },
      include: {
        assignment: {
          select: {
            id: true,
            title: true,
            totalMarks: true,
            deadline: true,
            course: { select: { id: true, title: true, slug: true } },
          },
        },
        files: true,
      },
    });

    const data = await Promise.all(
      submissions.map(async (s) => ({
        ...s,
        files: await Promise.all(
          s.files.map(async (f) => ({
            id: f.id,
            originalName: f.originalName,
            mimeType: f.mimeType,
            sizeBytes: f.sizeBytes,
            downloadUrl: await deps.storage.getDownloadUrl(f.storageKey),
          })),
        ),
      })),
    );
    sendSuccess(res, 'Your submissions retrieved successfully', data);
  });

  router.get('/assignments/:id', deps.requireAuth, async (req, res) => {
    const { id } = uuidParamSchema.parse(req.params);
    const assignment = await deps.prisma.assignment.findUnique({ where: { id } });
    if (!assignment) throw new AppError(404, 'ASSIGNMENT_NOT_FOUND', 'Assignment not found');

    const { isManager } = await assertCourseContentAccess(deps.prisma, assignment.courseId, req.user);
    if (!assignment.isPublished && !isManager) {
      throw new AppError(404, 'ASSIGNMENT_NOT_FOUND', 'Assignment not found');
    }

    const mySubmissions = isManager
      ? []
      : await deps.prisma.assignmentSubmission.findMany({
          where: { assignmentId: id, studentId: req.user!.id },
          orderBy: { attemptNumber: 'desc' },
          include: { files: true },
        });

    const formattedSubmissions = await Promise.all(
      mySubmissions.map(async (s) => ({
        ...s,
        files: await Promise.all(
          s.files.map(async (f) => ({
            id: f.id,
            originalName: f.originalName,
            mimeType: f.mimeType,
            sizeBytes: f.sizeBytes,
            downloadUrl: await deps.storage.getDownloadUrl(f.storageKey),
          })),
        ),
      })),
    );

    sendSuccess(res, 'Assignment retrieved successfully', {
      ...assignment,
      ...(isManager ? {} : { mySubmissions: formattedSubmissions }),
    });
  });

  router.patch('/assignments/:id', ...staffOnly, async (req, res) => {
    const { id } = uuidParamSchema.parse(req.params);
    const existing = await deps.prisma.assignment.findUnique({ where: { id } });
    if (!existing) throw new AppError(404, 'ASSIGNMENT_NOT_FOUND', 'Assignment not found');
    await assertCanManageCourse(deps.prisma, existing.courseId, req.user);

    const input = updateAssignmentSchema.parse(req.body);
    const updated = await deps.prisma.assignment.update({
      where: { id },
      data: {
        ...(input.sectionId !== undefined ? { sectionId: input.sectionId } : {}),
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.instructions !== undefined ? { instructions: input.instructions } : {}),
        ...(input.totalMarks !== undefined ? { totalMarks: input.totalMarks } : {}),
        ...(input.deadline !== undefined
          ? { deadline: input.deadline ? new Date(input.deadline) : null }
          : {}),
        ...(input.allowLateSubmission !== undefined
          ? { allowLateSubmission: input.allowLateSubmission }
          : {}),
        ...(input.maxAttempts !== undefined ? { maxAttempts: input.maxAttempts } : {}),
        ...(input.isPublished !== undefined ? { isPublished: input.isPublished } : {}),
      },
    });
    sendSuccess(res, 'Assignment updated successfully', updated);
  });

  router.post(
    '/assignments/:id/submit',
    deps.requireAuth,
    upload.array('files', 5),
    async (req, res) => {
      const { id } = uuidParamSchema.parse(req.params);
      const { textResponse } = submitTextSchema.parse(req.body ?? {});
      const uploadedFiles = (req.files as Express.Multer.File[] | undefined) ?? [];

      if (!textResponse && uploadedFiles.length === 0) {
        throw new AppError(
          400,
          'EMPTY_SUBMISSION',
          'Provide either a text response or at least one file',
        );
      }

      const assignment = await deps.prisma.assignment.findUnique({ where: { id } });
      if (!assignment || !assignment.isPublished) {
        throw new AppError(404, 'ASSIGNMENT_NOT_FOUND', 'Published assignment not found');
      }

      await assertCourseContentAccess(deps.prisma, assignment.courseId, req.user);

      const now = new Date();
      const isLate = Boolean(assignment.deadline && now > assignment.deadline);
      if (isLate && !assignment.allowLateSubmission) {
        throw new AppError(
          400,
          'DEADLINE_PASSED',
          'The submission deadline has passed and late submissions are not allowed',
        );
      }

      const attemptCount = await deps.prisma.assignmentSubmission.count({
        where: { assignmentId: id, studentId: req.user!.id },
      });
      if (attemptCount >= assignment.maxAttempts) {
        throw new AppError(
          409,
          'MAX_ATTEMPTS_REACHED',
          `You have already used all ${assignment.maxAttempts} submission attempt(s)`,
        );
      }

      // Upload files to object storage first, cleaning up if the DB write fails.
      const storedObjects: {
        storageKey: string;
        originalName: string;
        mimeType: string;
        sizeBytes: number;
      }[] = [];

      try {
        for (const file of uploadedFiles) {
          const stored = await deps.storage.upload({
            folder: 'submissions',
            buffer: file.buffer,
            originalName: file.originalname,
            mimeType: file.mimetype,
          });
          storedObjects.push(stored);
        }

        const submission = await deps.prisma.assignmentSubmission.create({
          data: {
            assignmentId: id,
            studentId: req.user!.id,
            attemptNumber: attemptCount + 1,
            textResponse: textResponse ?? null,
            status: isLate ? 'LATE' : 'SUBMITTED',
            files: {
              create: storedObjects.map((f) => ({
                originalName: f.originalName,
                storageKey: f.storageKey,
                mimeType: f.mimeType,
                sizeBytes: f.sizeBytes,
              })),
            },
          },
          include: { files: true },
        });

        sendSuccess(res, 'Assignment submitted successfully', submission, 201);
      } catch (error) {
        await Promise.all(
          storedObjects.map((f) => deps.storage.delete(f.storageKey).catch(() => undefined)),
        );
        throw error;
      }
    },
  );

  router.get('/assignments/:id/submissions', deps.requireAuth, async (req, res) => {
    const { id } = uuidParamSchema.parse(req.params);
    const assignment = await deps.prisma.assignment.findUnique({ where: { id } });
    if (!assignment) throw new AppError(404, 'ASSIGNMENT_NOT_FOUND', 'Assignment not found');

    const { isManager } = await assertCourseContentAccess(deps.prisma, assignment.courseId, req.user);

    const submissions = await deps.prisma.assignmentSubmission.findMany({
      where: {
        assignmentId: id,
        ...(isManager ? {} : { studentId: req.user!.id }),
      },
      orderBy: { submittedAt: 'desc' },
      include: {
        student: { select: { id: true, name: true, email: true } },
        files: true,
        gradedBy: { select: { id: true, name: true } },
      },
    });

    const data = await Promise.all(
      submissions.map(async (s) => ({
        ...s,
        student: isManager ? s.student : { id: s.student.id, name: s.student.name },
        files: await Promise.all(
          s.files.map(async (f) => ({
            id: f.id,
            originalName: f.originalName,
            mimeType: f.mimeType,
            sizeBytes: f.sizeBytes,
            downloadUrl: await deps.storage.getDownloadUrl(f.storageKey),
          })),
        ),
      })),
    );

    sendSuccess(res, 'Submissions retrieved successfully', data);
  });

  router.get('/submissions/:id', deps.requireAuth, async (req, res) => {
    const { id } = uuidParamSchema.parse(req.params);
    const submission = await deps.prisma.assignmentSubmission.findUnique({
      where: { id },
      include: {
        assignment: { select: { id: true, courseId: true, title: true, totalMarks: true } },
        student: { select: { id: true, name: true, email: true } },
        files: true,
      },
    });
    if (!submission) throw new AppError(404, 'SUBMISSION_NOT_FOUND', 'Submission not found');

    const manager = await canManageCourse(deps.prisma, submission.assignment.courseId, req.user);
    if (submission.studentId !== req.user!.id && !manager) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have permission to view this submission');
    }

    const files = await Promise.all(
      submission.files.map(async (f) => ({
        id: f.id,
        originalName: f.originalName,
        mimeType: f.mimeType,
        sizeBytes: f.sizeBytes,
        downloadUrl: await deps.storage.getDownloadUrl(f.storageKey),
      })),
    );

    sendSuccess(res, 'Submission retrieved successfully', { ...submission, files });
  });

  router.patch('/submissions/:id/grade', ...staffOnly, async (req, res) => {
    const { id } = uuidParamSchema.parse(req.params);
    const input = gradeSubmissionSchema.parse(req.body);

    const submission = await deps.prisma.assignmentSubmission.findUnique({
      where: { id },
      include: {
        assignment: { select: { id: true, title: true, courseId: true, totalMarks: true } },
      },
    });
    if (!submission) throw new AppError(404, 'SUBMISSION_NOT_FOUND', 'Submission not found');
    await assertCanManageCourse(deps.prisma, submission.assignment.courseId, req.user);

    if (input.marksObtained > submission.assignment.totalMarks) {
      throw new AppError(
        400,
        'MARKS_EXCEED_TOTAL',
        `Marks obtained cannot exceed total marks (${submission.assignment.totalMarks})`,
      );
    }

    const graded = await deps.prisma.$transaction(async (tx) => {
      const updated = await tx.assignmentSubmission.update({
        where: { id },
        data: {
          marksObtained: input.marksObtained,
          feedback: input.feedback ?? null,
          status: input.status,
          gradedById: req.user!.id,
          gradedAt: new Date(),
        },
      });
      await createNotification(tx, {
        userId: submission.studentId,
        title: 'Assignment Graded',
        message: `Your submission for "${submission.assignment.title}" was graded: ${input.marksObtained}/${submission.assignment.totalMarks}.`,
        type: 'ASSIGNMENT_GRADED',
      });
      return updated;
    });

    sendSuccess(res, 'Submission graded successfully', graded);
  });

  return router;
}
