import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import type { AppPrismaClient } from '../../services/prisma.js';
import { AppError } from '../../utils/app-error.js';
import { paginationQuerySchema, toSkipTake, uuidParamSchema } from '../../utils/pagination.js';
import { sendSuccess } from '../../utils/response.js';

const listNotificationsQuerySchema = paginationQuerySchema.extend({
  unreadOnly: z.enum(['true', 'false']).optional(),
});

export function createNotificationsRouter(deps: {
  prisma: AppPrismaClient;
  requireAuth: RequestHandler;
}) {
  const router = Router();

  router.get('/', deps.requireAuth, async (req, res) => {
    const query = listNotificationsQuerySchema.parse(req.query);
    const { skip, take } = toSkipTake(query);
    const userId = req.user!.id;
    const where = {
      userId,
      ...(query.unreadOnly === 'true' ? { isRead: false } : {}),
    };

    const [items, total, unreadCount] = await Promise.all([
      deps.prisma.notification.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
      }),
      deps.prisma.notification.count({ where }),
      deps.prisma.notification.count({ where: { userId, isRead: false } }),
    ]);

    res.json({
      success: true,
      data: items,
      unreadCount,
      pagination: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
      },
    });
  });

  router.patch('/:id/read', deps.requireAuth, async (req, res) => {
    const { id } = uuidParamSchema.parse(req.params);
    const existing = await deps.prisma.notification.findUnique({ where: { id } });
    if (!existing) throw new AppError(404, 'NOTIFICATION_NOT_FOUND', 'Notification not found');
    if (existing.userId !== req.user!.id) {
      throw new AppError(403, 'FORBIDDEN', 'You can only update your own notifications');
    }

    const updated = await deps.prisma.notification.update({
      where: { id },
      data: { isRead: true },
    });
    sendSuccess(res, 'Notification marked as read', updated);
  });

  router.post('/read-all', deps.requireAuth, async (req, res) => {
    const result = await deps.prisma.notification.updateMany({
      where: { userId: req.user!.id, isRead: false },
      data: { isRead: true },
    });
    sendSuccess(res, 'All notifications marked as read', { updatedCount: result.count });
  });

  return router;
}
