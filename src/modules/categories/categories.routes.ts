import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { requireRoles } from '../../middlewares/auth.js';
import type { AppPrismaClient } from '../../services/prisma.js';
import { AppError } from '../../utils/app-error.js';
import { slugify } from '../../utils/normalize.js';
import { uuidParamSchema } from '../../utils/pagination.js';
import { sendSuccess } from '../../utils/response.js';

const createCategorySchema = z.object({
  name: z.string().trim().min(2).max(120),
  slug: z.string().trim().min(2).max(150).optional(),
  description: z.string().trim().max(1000).nullable().optional(),
});

const updateCategorySchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  slug: z.string().trim().min(2).max(150).optional(),
  description: z.string().trim().max(1000).nullable().optional(),
});

export function createCategoriesRouter(deps: {
  prisma: AppPrismaClient;
  requireAuth: RequestHandler;
}) {
  const router = Router();
  const adminOnly = [deps.requireAuth, requireRoles('ADMIN')];

  router.get('/', async (_req, res) => {
    const categories = await deps.prisma.category.findMany({
      orderBy: { name: 'asc' },
      include: { _count: { select: { courses: { where: { status: 'PUBLISHED' } } } } },
    });
    const data = categories.map(({ _count, ...cat }) => ({
      ...cat,
      publishedCourseCount: _count.courses,
    }));
    sendSuccess(res, 'Categories retrieved successfully', data);
  });

  router.post('/', ...adminOnly, async (req, res) => {
    const input = createCategorySchema.parse(req.body);
    const slug = slugify(input.slug ?? input.name);
    if (!slug) throw new AppError(400, 'INVALID_SLUG', 'Category slug cannot be empty');
    const category = await deps.prisma.category.create({
      data: { name: input.name, slug, description: input.description ?? null },
    });
    sendSuccess(res, 'Category created successfully', category, 201);
  });

  router.patch('/:id', ...adminOnly, async (req, res) => {
    const { id } = uuidParamSchema.parse(req.params);
    const input = updateCategorySchema.parse(req.body);
    const slug = input.slug !== undefined ? slugify(input.slug) : undefined;
    if (slug !== undefined && !slug) {
      throw new AppError(400, 'INVALID_SLUG', 'Category slug cannot be empty');
    }
    const category = await deps.prisma.category.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(slug !== undefined ? { slug } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
      },
    });
    sendSuccess(res, 'Category updated successfully', category);
  });

  router.delete('/:id', ...adminOnly, async (req, res) => {
    const { id } = uuidParamSchema.parse(req.params);
    await deps.prisma.category.delete({ where: { id } });
    sendSuccess(res, 'Category deleted successfully', null);
  });

  return router;
}
