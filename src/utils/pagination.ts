import { z } from 'zod';

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export type PaginationParams = z.infer<typeof paginationQuerySchema>;

export function toSkipTake({ page, limit }: PaginationParams) {
  return { skip: (page - 1) * limit, take: limit };
}

export const uuidParamSchema = z.object({
  id: z.string().uuid('Invalid identifier'),
});

export function makeUuidParamSchema<K extends string>(key: K) {
  return z.object({
    [key]: z.string().uuid(`Invalid ${key}`),
  } as Record<K, z.ZodString>);
}
