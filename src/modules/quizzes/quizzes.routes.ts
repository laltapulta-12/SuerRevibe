import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { requireRoles } from '../../middlewares/auth.js';
import {
  assertCanManageCourse,
  assertCourseContentAccess,
  canManageCourse,
} from '../../services/access.js';
import type { AppPrismaClient } from '../../services/prisma.js';
import { AppError } from '../../utils/app-error.js';
import { makeUuidParamSchema, uuidParamSchema } from '../../utils/pagination.js';
import { sendSuccess } from '../../utils/response.js';

const optionSchema = z.object({
  text: z.string().trim().min(1).max(1000),
  isCorrect: z.boolean(),
});

const questionSchema = z
  .object({
    text: z.string().trim().min(2).max(5000),
    type: z.enum(['MCQ_SINGLE', 'MCQ_MULTIPLE']).default('MCQ_SINGLE'),
    marks: z.number().int().min(1).max(100).default(1),
    position: z.number().int().min(1).optional(),
    options: z.array(optionSchema).min(2).max(10),
  })
  .superRefine((q, ctx) => {
    const correctCount = q.options.filter((o) => o.isCorrect).length;
    if (q.type === 'MCQ_SINGLE' && correctCount !== 1) {
      ctx.addIssue({
        code: 'custom',
        path: ['options'],
        message: 'MCQ_SINGLE questions must have exactly one correct option',
      });
    }
    if (q.type === 'MCQ_MULTIPLE' && correctCount < 1) {
      ctx.addIssue({
        code: 'custom',
        path: ['options'],
        message: 'MCQ_MULTIPLE questions must have at least one correct option',
      });
    }
  });

const createQuizSchema = z.object({
  sectionId: z.string().uuid().nullable().optional(),
  title: z.string().trim().min(2).max(250),
  description: z.string().trim().max(5000).nullable().optional(),
  durationMinutes: z.number().int().min(1).max(600).nullable().optional(),
  passingPercent: z.number().int().min(0).max(100).default(40),
  maxAttempts: z.number().int().min(1).max(20).default(1),
  isPublished: z.boolean().default(false),
  questions: z.array(questionSchema).default([]),
});

const submitAttemptSchema = z.object({
  answers: z
    .array(
      z.object({
        questionId: z.string().uuid(),
        optionIds: z.array(z.string().uuid()).max(10),
      }),
    )
    .default([]),
});

export function createQuizzesRouter(deps: {
  prisma: AppPrismaClient;
  requireAuth: RequestHandler;
}) {
  const router = Router();
  const staffOnly = [deps.requireAuth, requireRoles('INSTRUCTOR', 'ADMIN')];

  router.post('/courses/:courseId/quizzes', ...staffOnly, async (req, res) => {
    const { courseId } = makeUuidParamSchema('courseId').parse(req.params);
    await assertCanManageCourse(deps.prisma, courseId, req.user);
    const input = createQuizSchema.parse(req.body);

    const quiz = await deps.prisma.quiz.create({
      data: {
        courseId,
        sectionId: input.sectionId ?? null,
        title: input.title,
        description: input.description ?? null,
        durationMinutes: input.durationMinutes ?? null,
        passingPercent: input.passingPercent,
        maxAttempts: input.maxAttempts,
        isPublished: input.isPublished,
        questions: {
          create: input.questions.map((q, qi) => ({
            text: q.text,
            type: q.type,
            marks: q.marks,
            position: q.position ?? qi + 1,
            options: {
              create: q.options.map((o, oi) => ({
                text: o.text,
                isCorrect: o.isCorrect,
                position: oi + 1,
              })),
            },
          })),
        },
      },
      include: {
        questions: {
          orderBy: { position: 'asc' },
          include: { options: { orderBy: { position: 'asc' } } },
        },
      },
    });

    const totalMarks = quiz.questions.reduce((sum, q) => sum + q.marks, 0);
    sendSuccess(res, 'Quiz created successfully', { ...quiz, totalMarks }, 201);
  });

  router.get('/courses/:courseId/quizzes', deps.requireAuth, async (req, res) => {
    const { courseId } = makeUuidParamSchema('courseId').parse(req.params);
    const { isManager } = await assertCourseContentAccess(deps.prisma, courseId, req.user);

    const quizzes = await deps.prisma.quiz.findMany({
      where: { courseId, ...(isManager ? {} : { isPublished: true }) },
      orderBy: { createdAt: 'desc' },
      include: {
        questions: { select: { marks: true } },
      },
    });

    const data = quizzes.map(({ questions, ...quiz }) => ({
      ...quiz,
      questionCount: questions.length,
      totalMarks: questions.reduce((sum, q) => sum + q.marks, 0),
    }));
    sendSuccess(res, 'Quizzes retrieved successfully', data);
  });

  router.post('/quizzes/:id/questions', ...staffOnly, async (req, res) => {
    const { id } = uuidParamSchema.parse(req.params);
    const quiz = await deps.prisma.quiz.findUnique({ where: { id }, select: { id: true, courseId: true } });
    if (!quiz) throw new AppError(404, 'QUIZ_NOT_FOUND', 'Quiz not found');
    await assertCanManageCourse(deps.prisma, quiz.courseId, req.user);

    const input = questionSchema.parse(req.body);
    const position =
      input.position ??
      ((
        await deps.prisma.question.aggregate({
          where: { quizId: id },
          _max: { position: true },
        })
      )._max.position ?? 0) + 1;

    const question = await deps.prisma.question.create({
      data: {
        quizId: id,
        text: input.text,
        type: input.type,
        marks: input.marks,
        position,
        options: {
          create: input.options.map((o, oi) => ({
            text: o.text,
            isCorrect: o.isCorrect,
            position: oi + 1,
          })),
        },
      },
      include: { options: { orderBy: { position: 'asc' } } },
    });

    sendSuccess(res, 'Question added successfully', question, 201);
  });

  router.get('/quizzes/:id', deps.requireAuth, async (req, res) => {
    const { id } = uuidParamSchema.parse(req.params);
    const quiz = await deps.prisma.quiz.findUnique({
      where: { id },
      include: {
        questions: {
          orderBy: { position: 'asc' },
          include: { options: { orderBy: { position: 'asc' } } },
        },
      },
    });
    if (!quiz) throw new AppError(404, 'QUIZ_NOT_FOUND', 'Quiz not found');

    const { isManager } = await assertCourseContentAccess(deps.prisma, quiz.courseId, req.user);
    if (!quiz.isPublished && !isManager) {
      throw new AppError(404, 'QUIZ_NOT_FOUND', 'Quiz not found');
    }

    const totalMarks = quiz.questions.reduce((sum, q) => sum + q.marks, 0);

    // NEVER expose isCorrect to students.
    const questions = quiz.questions.map((q) => ({
      id: q.id,
      text: q.text,
      type: q.type,
      marks: q.marks,
      position: q.position,
      options: q.options.map((o) =>
        isManager
          ? { id: o.id, text: o.text, position: o.position, isCorrect: o.isCorrect }
          : { id: o.id, text: o.text, position: o.position },
      ),
    }));

    sendSuccess(res, 'Quiz retrieved successfully', {
      id: quiz.id,
      courseId: quiz.courseId,
      sectionId: quiz.sectionId,
      title: quiz.title,
      description: quiz.description,
      durationMinutes: quiz.durationMinutes,
      passingPercent: quiz.passingPercent,
      maxAttempts: quiz.maxAttempts,
      isPublished: quiz.isPublished,
      totalMarks,
      questionCount: questions.length,
      questions,
    });
  });

  router.post('/quizzes/:id/attempts', deps.requireAuth, async (req, res) => {
    const { id } = uuidParamSchema.parse(req.params);
    const quiz = await deps.prisma.quiz.findUnique({
      where: { id },
      include: {
        questions: {
          orderBy: { position: 'asc' },
          include: {
            options: {
              orderBy: { position: 'asc' },
              // Explicitly select safe fields only (no isCorrect!).
              select: { id: true, text: true, position: true },
            },
          },
        },
      },
    });
    if (!quiz || !quiz.isPublished) {
      throw new AppError(404, 'QUIZ_NOT_FOUND', 'Published quiz not found');
    }
    if (quiz.questions.length === 0) {
      throw new AppError(400, 'QUIZ_EMPTY', 'This quiz has no questions yet');
    }

    await assertCourseContentAccess(deps.prisma, quiz.courseId, req.user);
    const userId = req.user!.id;

    const existingOpen = await deps.prisma.quizAttempt.findFirst({
      where: { quizId: id, userId, status: 'IN_PROGRESS' },
    });
    if (existingOpen) {
      throw new AppError(
        409,
        'ATTEMPT_ALREADY_OPEN',
        'You already have an in-progress attempt for this quiz',
      );
    }

    const totalAttempts = await deps.prisma.quizAttempt.count({
      where: { quizId: id, userId },
    });
    if (totalAttempts >= quiz.maxAttempts) {
      throw new AppError(
        409,
        'MAX_ATTEMPTS_REACHED',
        `You have used all ${quiz.maxAttempts} allowed attempt(s) for this quiz`,
      );
    }

    const now = new Date();
    const expiresAt = quiz.durationMinutes
      ? new Date(now.getTime() + quiz.durationMinutes * 60 * 1000)
      : null;

    const attempt = await deps.prisma.quizAttempt.create({
      data: {
        quizId: id,
        userId,
        attemptNumber: totalAttempts + 1,
        status: 'IN_PROGRESS',
        startedAt: now,
        expiresAt,
      },
    });

    sendSuccess(
      res,
      'Quiz attempt started',
      {
        attemptId: attempt.id,
        quizId: quiz.id,
        title: quiz.title,
        attemptNumber: attempt.attemptNumber,
        startedAt: attempt.startedAt,
        expiresAt: attempt.expiresAt,
        durationMinutes: quiz.durationMinutes,
        passingPercent: quiz.passingPercent,
        questions: quiz.questions.map((q) => ({
          id: q.id,
          text: q.text,
          type: q.type,
          marks: q.marks,
          position: q.position,
          options: q.options,
        })),
      },
      201,
    );
  });

  router.get('/quizzes/:id/attempts/me', deps.requireAuth, async (req, res) => {
    const { id } = uuidParamSchema.parse(req.params);
    const quiz = await deps.prisma.quiz.findUnique({ where: { id }, select: { id: true, courseId: true } });
    if (!quiz) throw new AppError(404, 'QUIZ_NOT_FOUND', 'Quiz not found');
    await assertCourseContentAccess(deps.prisma, quiz.courseId, req.user);

    const attempts = await deps.prisma.quizAttempt.findMany({
      where: { quizId: id, userId: req.user!.id },
      orderBy: { attemptNumber: 'desc' },
      select: {
        id: true,
        attemptNumber: true,
        status: true,
        score: true,
        maxScore: true,
        passed: true,
        startedAt: true,
        expiresAt: true,
        submittedAt: true,
      },
    });
    sendSuccess(res, 'Quiz attempts retrieved successfully', attempts);
  });

  router.post('/quiz-attempts/:id/submit', deps.requireAuth, async (req, res) => {
    const { id } = uuidParamSchema.parse(req.params);
    const input = submitAttemptSchema.parse(req.body ?? {});

    const attempt = await deps.prisma.quizAttempt.findUnique({
      where: { id },
      include: {
        quiz: {
          include: {
            questions: {
              include: { options: true },
            },
          },
        },
      },
    });

    if (!attempt) throw new AppError(404, 'ATTEMPT_NOT_FOUND', 'Quiz attempt not found');
    if (attempt.userId !== req.user!.id) {
      throw new AppError(403, 'FORBIDDEN', 'You can only submit your own quiz attempt');
    }
    if (attempt.status !== 'IN_PROGRESS') {
      throw new AppError(409, 'ATTEMPT_ALREADY_SUBMITTED', 'This quiz attempt has already been submitted');
    }

    const now = new Date();
    const expired = Boolean(attempt.expiresAt && now > attempt.expiresAt);
    if (expired) {
      throw new AppError(409, 'ATTEMPT_EXPIRED', 'The time limit for this quiz attempt has expired');
    }

    const questionMap = new Map(attempt.quiz.questions.map((q) => [q.id, q]));
    const submittedByQuestion = new Map<string, Set<string>>();

    for (const ans of input.answers) {
      const q = questionMap.get(ans.questionId);
      if (!q) {
        throw new AppError(400, 'INVALID_QUESTION', 'Submitted answer references a question not in this quiz');
      }
      const uniqueOptionIds = new Set(ans.optionIds);
      if (q.type === 'MCQ_SINGLE' && uniqueOptionIds.size > 1) {
        throw new AppError(400, 'INVALID_ANSWER', 'Single-choice questions accept at most one option');
      }
      const validOptionIds = new Set(q.options.map((o) => o.id));
      for (const optId of uniqueOptionIds) {
        if (!validOptionIds.has(optId)) {
          throw new AppError(400, 'INVALID_OPTION', 'Submitted option does not belong to the question');
        }
      }
      submittedByQuestion.set(ans.questionId, uniqueOptionIds);
    }

    let score = 0;
    const maxScore = attempt.quiz.questions.reduce((sum, q) => sum + q.marks, 0);

    for (const q of attempt.quiz.questions) {
      const correctIds = new Set(q.options.filter((o) => o.isCorrect).map((o) => o.id));
      const selectedIds = submittedByQuestion.get(q.id) ?? new Set<string>();
      const exactMatch =
        correctIds.size === selectedIds.size && [...correctIds].every((cid) => selectedIds.has(cid));
      if (exactMatch) score += q.marks;
    }

    const percent = maxScore > 0 ? Math.round((score / maxScore) * 100) : 0;
    const passed = percent >= attempt.quiz.passingPercent;

    const gradedAttempt = await deps.prisma.$transaction(async (tx) => {
      for (const [questionId, optionSet] of submittedByQuestion.entries()) {
        const answer = await tx.quizAnswer.create({
          data: {
            attemptId: attempt.id,
            quizId: attempt.quizId,
            questionId,
          },
        });
        if (optionSet.size > 0) {
          await tx.quizAnswerOption.createMany({
            data: [...optionSet].map((optionId) => ({
              answerId: answer.id,
              optionId,
              questionId,
            })),
          });
        }
      }

      return tx.quizAttempt.update({
        where: { id: attempt.id },
        data: {
          status: 'GRADED',
          score,
          maxScore,
          passed,
          submittedAt: now,
        },
      });
    });

    sendSuccess(res, 'Quiz submitted and graded successfully', {
      attemptId: gradedAttempt.id,
      status: gradedAttempt.status,
      score,
      maxScore,
      percentage: percent,
      passingPercent: attempt.quiz.passingPercent,
      passed,
      submittedAt: gradedAttempt.submittedAt,
    });
  });

  router.get('/quiz-attempts/:id/result', deps.requireAuth, async (req, res) => {
    const { id } = uuidParamSchema.parse(req.params);
    const attempt = await deps.prisma.quizAttempt.findUnique({
      where: { id },
      include: {
        quiz: {
          include: {
            questions: {
              orderBy: { position: 'asc' },
              include: { options: { orderBy: { position: 'asc' } } },
            },
          },
        },
        answers: {
          include: { selections: true },
        },
      },
    });
    if (!attempt) throw new AppError(404, 'ATTEMPT_NOT_FOUND', 'Quiz attempt not found');

    const manager = await canManageCourse(deps.prisma, attempt.quiz.courseId, req.user);
    if (attempt.userId !== req.user!.id && !manager) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have permission to view this attempt result');
    }
    if (attempt.status === 'IN_PROGRESS') {
      throw new AppError(
        409,
        'ATTEMPT_IN_PROGRESS',
        'Results and correct answers are only available after submitting the attempt',
      );
    }

    const answerMap = new Map(
      attempt.answers.map((a) => [a.questionId, new Set(a.selections.map((s) => s.optionId))]),
    );

    const maxScore = attempt.maxScore ?? attempt.quiz.questions.reduce((sum, q) => sum + q.marks, 0);
    const score = attempt.score ?? 0;
    const percentage = maxScore > 0 ? Math.round((score / maxScore) * 100) : 0;

    sendSuccess(res, 'Quiz result retrieved successfully', {
      attemptId: attempt.id,
      quizId: attempt.quizId,
      quizTitle: attempt.quiz.title,
      attemptNumber: attempt.attemptNumber,
      status: attempt.status,
      score,
      maxScore,
      percentage,
      passingPercent: attempt.quiz.passingPercent,
      passed: attempt.passed,
      startedAt: attempt.startedAt,
      submittedAt: attempt.submittedAt,
      questions: attempt.quiz.questions.map((q) => {
        const selected = answerMap.get(q.id) ?? new Set<string>();
        const correctIds = q.options.filter((o) => o.isCorrect).map((o) => o.id);
        const isCorrect =
          correctIds.length === selected.size && correctIds.every((cid) => selected.has(cid));
        return {
          id: q.id,
          text: q.text,
          type: q.type,
          marks: q.marks,
          isCorrect,
          selectedOptionIds: [...selected],
          correctOptionIds: correctIds,
          options: q.options.map((o) => ({
            id: o.id,
            text: o.text,
            isCorrect: o.isCorrect,
            wasSelected: selected.has(o.id),
          })),
        };
      }),
    });
  });

  return router;
}
