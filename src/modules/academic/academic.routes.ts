import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { requireRoles } from '../../middlewares/auth.js';
import type { AppPrismaClient } from '../../services/prisma.js';
import { sendSuccess } from '../../utils/response.js';

const createInstitutionSchema = z.object({
  name: z.string().trim().min(2).max(200),
  code: z
    .string()
    .trim()
    .min(2)
    .max(50)
    .transform((v) => v.toUpperCase()),
});

const createDepartmentSchema = z.object({
  institutionId: z.string().uuid(),
  name: z.string().trim().min(2).max(200),
  code: z
    .string()
    .trim()
    .min(2)
    .max(50)
    .transform((v) => v.toUpperCase()),
});

const createSemesterSchema = z.object({
  institutionId: z.string().uuid(),
  name: z.string().trim().min(1).max(100),
  sequence: z.number().int().min(1).max(50),
});

const institutionFilterSchema = z.object({
  institutionId: z.string().uuid().optional(),
});

export function createAcademicRouter(deps: {
  prisma: AppPrismaClient;
  requireAuth: RequestHandler;
}) {
  const router = Router();
  const adminOnly = [deps.requireAuth, requireRoles('ADMIN')];

  router.get('/institutions', async (_req, res) => {
    const institutions = await deps.prisma.institution.findMany({
      orderBy: { name: 'asc' },
      select: { id: true, name: true, code: true, createdAt: true },
    });
    sendSuccess(res, 'Institutions retrieved successfully', institutions);
  });

  router.post('/institutions', ...adminOnly, async (req, res) => {
    const input = createInstitutionSchema.parse(req.body);
    const institution = await deps.prisma.institution.create({ data: input });
    sendSuccess(res, 'Institution created successfully', institution, 201);
  });

  router.get('/departments', async (req, res) => {
    const filter = institutionFilterSchema.parse(req.query);
    const departments = await deps.prisma.department.findMany({
      where: filter.institutionId ? { institutionId: filter.institutionId } : undefined,
      orderBy: [{ institution: { name: 'asc' } }, { name: 'asc' }],
      select: {
        id: true,
        institutionId: true,
        name: true,
        code: true,
        createdAt: true,
        institution: { select: { id: true, name: true, code: true } },
      },
    });
    sendSuccess(res, 'Departments retrieved successfully', departments);
  });

  router.post('/departments', ...adminOnly, async (req, res) => {
    const input = createDepartmentSchema.parse(req.body);
    const department = await deps.prisma.department.create({ data: input });
    sendSuccess(res, 'Department created successfully', department, 201);
  });

  router.get('/semesters', async (req, res) => {
    const filter = institutionFilterSchema.parse(req.query);
    const semesters = await deps.prisma.semester.findMany({
      where: filter.institutionId ? { institutionId: filter.institutionId } : undefined,
      orderBy: [{ institution: { name: 'asc' } }, { sequence: 'asc' }],
      select: {
        id: true,
        institutionId: true,
        name: true,
        sequence: true,
        createdAt: true,
        institution: { select: { id: true, name: true, code: true } },
      },
    });
    sendSuccess(res, 'Semesters retrieved successfully', semesters);
  });

  router.post('/semesters', ...adminOnly, async (req, res) => {
    const input = createSemesterSchema.parse(req.body);
    const semester = await deps.prisma.semester.create({ data: input });
    sendSuccess(res, 'Semester created successfully', semester, 201);
  });

  return router;
}
