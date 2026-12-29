import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { isAdmin } from '../../services/access.js';
import type { AppPrismaClient } from '../../services/prisma.js';
import { isValidStorageKey } from '../../services/storage.js';
import { AppError } from '../../utils/app-error.js';
import { uuidParamSchema } from '../../utils/pagination.js';
import { sendSuccess } from '../../utils/response.js';
import { formatAuthUser } from '../auth/auth.service.js';

const updateMeSchema = z.object({
  name: z.string().trim().min(2).max(150).optional(),
  phone: z.string().trim().min(6).max(30).nullable().optional(),
  profileImageKey: z
    .string()
    .refine((k) => isValidStorageKey(k) && k.startsWith('avatars/'), 'Invalid avatar key')
    .nullable()
    .optional(),
});

const updateInstructorProfileSchema = z.object({
  bio: z.string().trim().max(2000).nullable().optional(),
  designation: z.string().trim().max(150).nullable().optional(),
});

const userSelect = {
  id: true,
  name: true,
  email: true,
  phone: true,
  profileImageKey: true,
  isActive: true,
  emailVerifiedAt: true,
  createdAt: true,
  updatedAt: true,
  roles: { select: { role: true } },
  instructorProfile: { select: { id: true, bio: true, designation: true } },
} as const;

export function createUsersRouter(deps: {
  prisma: AppPrismaClient;
  requireAuth: RequestHandler;
}) {
  const router = Router();

  router.get('/me', deps.requireAuth, async (req, res) => {
    const user = await deps.prisma.user.findUnique({
      where: { id: req.user!.id },
      select: userSelect,
    });
    if (!user) throw new AppError(404, 'USER_NOT_FOUND', 'User not found');
    sendSuccess(res, 'User profile retrieved successfully', formatAuthUser(user));
  });

  router.patch('/me', deps.requireAuth, async (req, res) => {
    const input = updateMeSchema.parse(req.body);
    const updated = await deps.prisma.user.update({
      where: { id: req.user!.id },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.phone !== undefined ? { phone: input.phone } : {}),
        ...(input.profileImageKey !== undefined ? { profileImageKey: input.profileImageKey } : {}),
      },
      select: userSelect,
    });
    sendSuccess(res, 'User profile updated successfully', formatAuthUser(updated));
  });

  router.patch('/:id/instructor-profile', deps.requireAuth, async (req, res) => {
    const { id } = uuidParamSchema.parse(req.params);
    const input = updateInstructorProfileSchema.parse(req.body);
    const admin = isAdmin(req.user);
    if (!admin && req.user!.id !== id) {
      throw new AppError(403, 'FORBIDDEN', 'You can only update your own instructor profile');
    }

    const target = await deps.prisma.user.findUnique({
      where: { id },
      select: { id: true, roles: { select: { role: true } } },
    });
    if (!target) throw new AppError(404, 'USER_NOT_FOUND', 'User not found');
    if (!admin && !target.roles.some((r) => r.role === 'INSTRUCTOR')) {
      throw new AppError(403, 'FORBIDDEN', 'User is not an instructor');
    }

    const profile = await deps.prisma.instructorProfile.upsert({
      where: { userId: id },
      create: {
        userId: id,
        bio: input.bio ?? null,
        designation: input.designation ?? null,
      },
      update: {
        ...(input.bio !== undefined ? { bio: input.bio } : {}),
        ...(input.designation !== undefined ? { designation: input.designation } : {}),
      },
    });
    sendSuccess(res, 'Instructor profile updated successfully', profile);
  });

  router.get('/:id', deps.requireAuth, async (req, res) => {
    const { id } = uuidParamSchema.parse(req.params);
    const isSelfOrAdmin = req.user!.id === id || isAdmin(req.user);

    const user = await deps.prisma.user.findUnique({
      where: { id },
      select: userSelect,
    });
    if (!user) throw new AppError(404, 'USER_NOT_FOUND', 'User not found');

    if (isSelfOrAdmin) {
      sendSuccess(res, 'User retrieved successfully', formatAuthUser(user));
      return;
    }

    const isInstructorUser = user.roles.some((r) => r.role === 'INSTRUCTOR');
    if (!isInstructorUser) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have permission to view this user');
    }

    // Public instructor view: never expose email, phone, or account status.
    sendSuccess(res, 'Instructor profile retrieved successfully', {
      id: user.id,
      name: user.name,
      profileImageKey: user.profileImageKey,
      roles: ['INSTRUCTOR'],
      instructorProfile: user.instructorProfile,
    });
  });

  return router;
}
