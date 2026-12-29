import { z } from 'zod';
import { paginationQuerySchema } from '../../utils/pagination.js';

const priceFields = {
  priceMinor: z.number().int().min(0).max(100_000_000).optional(),
  priceBdt: z.number().finite().min(0).max(1_000_000).optional(),
};

export const createCourseSchema = z
  .object({
    title: z.string().trim().min(3).max(250),
    slug: z.string().trim().min(3).max(280).optional(),
    type: z.enum(['ACADEMIC', 'SKILL']),
    description: z.string().trim().max(10_000).nullable().optional(),
    categoryId: z.string().uuid().nullable().optional(),
    institutionId: z.string().uuid().nullable().optional(),
    departmentId: z.string().uuid().nullable().optional(),
    semesterId: z.string().uuid().nullable().optional(),
    thumbnailUrl: z.string().url().max(2000).nullable().optional(),
    ...priceFields,
  })
  .refine(
    (data) => (!data.departmentId && !data.semesterId) || Boolean(data.institutionId),
    {
      path: ['institutionId'],
      message: 'institutionId is required when departmentId or semesterId is provided',
    },
  );

export const updateCourseSchema = z.object({
  title: z.string().trim().min(3).max(250).optional(),
  slug: z.string().trim().min(3).max(280).optional(),
  type: z.enum(['ACADEMIC', 'SKILL']).optional(),
  description: z.string().trim().max(10_000).nullable().optional(),
  categoryId: z.string().uuid().nullable().optional(),
  institutionId: z.string().uuid().nullable().optional(),
  departmentId: z.string().uuid().nullable().optional(),
  semesterId: z.string().uuid().nullable().optional(),
  thumbnailUrl: z.string().url().max(2000).nullable().optional(),
  ...priceFields,
});

export const listCoursesQuerySchema = paginationQuerySchema.extend({
  q: z.string().trim().max(200).optional(),
  type: z.enum(['ACADEMIC', 'SKILL']).optional(),
  status: z.enum(['DRAFT', 'PUBLISHED', 'ARCHIVED']).optional(),
  categoryId: z.string().uuid().optional(),
  institutionId: z.string().uuid().optional(),
  departmentId: z.string().uuid().optional(),
  semesterId: z.string().uuid().optional(),
  isFree: z.enum(['true', 'false']).optional(),
  sort: z.enum(['newest', 'price_asc', 'price_desc', 'title_asc']).default('newest'),
});

export const assignInstructorSchema = z.object({
  userId: z.string().uuid(),
});
