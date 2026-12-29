import type { Prisma } from '../generated/prisma/client.js';

type DbClient = Prisma.TransactionClient;

export interface AuditLogInput {
  actorUserId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  details?: Prisma.InputJsonValue;
  ipAddress?: string | null;
}

export async function writeAuditLog(db: DbClient, input: AuditLogInput) {
  await db.auditLog.create({
    data: {
      actorUserId: input.actorUserId ?? null,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId ?? null,
      details: input.details,
      ipAddress: input.ipAddress ?? null,
    },
  });
}

export interface NotificationInput {
  userId: string;
  title: string;
  message: string;
  type?: string;
}

export async function createNotification(db: DbClient, input: NotificationInput) {
  await db.notification.create({
    data: {
      userId: input.userId,
      title: input.title,
      message: input.message,
      type: input.type ?? null,
    },
  });
}
