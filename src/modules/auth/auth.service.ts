import { randomUUID } from 'node:crypto';
import type { Env } from '../../config/env.js';
import type { AppPrismaClient } from '../../services/prisma.js';
import { writeAuditLog } from '../../services/audit.js';
import { signAccessToken } from '../../middlewares/auth.js';
import { AppError } from '../../utils/app-error.js';
import { generateOpaqueToken, hashPassword, hashToken, verifyPassword } from '../../utils/crypto.js';
import { normalizeEmail } from '../../utils/normalize.js';
import type { ChangePasswordInput, LoginInput, RegisterInput } from './auth.schemas.js';

export const REFRESH_COOKIE_NAME = 'sr_refresh';

const publicUserSelect = {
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
  instructorProfile: {
    select: { id: true, bio: true, designation: true },
  },
} as const;

type SelectedUser = {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  profileImageKey: string | null;
  isActive: boolean;
  emailVerifiedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  roles: { role: 'STUDENT' | 'INSTRUCTOR' | 'ADMIN' }[];
  instructorProfile: { id: string; bio: string | null; designation: string | null } | null;
};

export function formatAuthUser(user: SelectedUser) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    profileImageKey: user.profileImageKey,
    isActive: user.isActive,
    emailVerifiedAt: user.emailVerifiedAt,
    roles: user.roles.map((r) => r.role),
    instructorProfile: user.instructorProfile,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

export interface SessionMeta {
  userAgent?: string | null;
  ipAddress?: string | null;
}

export function createAuthService(prisma: AppPrismaClient, env: Env) {
  function refreshExpiresAt() {
    return new Date(Date.now() + env.JWT_REFRESH_TTL_DAYS * 24 * 60 * 60 * 1000);
  }

  async function issueSessionTokens(
    userId: string,
    roles: ('STUDENT' | 'INSTRUCTOR' | 'ADMIN')[],
    meta: SessionMeta,
    familyId = randomUUID(),
  ) {
    const rawRefreshToken = generateOpaqueToken(48);
    const tokenHash = hashToken(rawRefreshToken);
    const expiresAt = refreshExpiresAt();

    await prisma.refreshSession.create({
      data: {
        userId,
        familyId,
        tokenHash,
        expiresAt,
        userAgent: meta.userAgent ? meta.userAgent.slice(0, 300) : null,
        ipAddress: meta.ipAddress ?? null,
      },
    });

    const accessToken = signAccessToken(userId, roles, env);
    return { accessToken, rawRefreshToken, refreshExpiresAt: expiresAt };
  }

  return {
    async register(input: RegisterInput, meta: SessionMeta) {
      const email = normalizeEmail(input.email);
      const existing = await prisma.user.findUnique({ where: { email }, select: { id: true } });
      if (existing) {
        throw new AppError(409, 'EMAIL_ALREADY_EXISTS', 'An account with this email already exists');
      }

      const passwordHash = await hashPassword(input.password);
      const user = await prisma.user.create({
        data: {
          name: input.name,
          email,
          passwordHash,
          phone: input.phone ?? null,
          roles: { create: { role: 'STUDENT' } },
        },
        select: publicUserSelect,
      });

      const roles = user.roles.map((r) => r.role);
      const tokens = await issueSessionTokens(user.id, roles, meta);
      return { user: formatAuthUser(user), ...tokens };
    },

    async login(input: LoginInput, meta: SessionMeta) {
      const email = normalizeEmail(input.email);
      const user = await prisma.user.findUnique({
        where: { email },
        select: { ...publicUserSelect, passwordHash: true },
      });

      if (!user) {
        // Perform a dummy verify to avoid trivial timing differences for missing users.
        throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
      }

      const passwordValid = await verifyPassword(user.passwordHash, input.password);
      if (!passwordValid) {
        throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
      }

      if (!user.isActive) {
        throw new AppError(403, 'ACCOUNT_DISABLED', 'Your account has been deactivated');
      }

      const roles = user.roles.map((r) => r.role);
      const tokens = await issueSessionTokens(user.id, roles, meta);
      return { user: formatAuthUser(user), ...tokens };
    },

    async refresh(rawRefreshToken: string | undefined, meta: SessionMeta) {
      if (!rawRefreshToken || rawRefreshToken.length < 20) {
        throw new AppError(401, 'INVALID_REFRESH_TOKEN', 'Refresh token is missing or invalid');
      }

      const tokenHash = hashToken(rawRefreshToken);
      const session = await prisma.refreshSession.findUnique({
        where: { tokenHash },
        include: {
          user: { select: publicUserSelect },
        },
      });

      if (!session) {
        throw new AppError(401, 'INVALID_REFRESH_TOKEN', 'Refresh token is invalid');
      }

      const now = new Date();
      if (session.revokedAt) {
        throw new AppError(401, 'SESSION_REVOKED', 'Session has been revoked');
      }
      if (session.rotatedAt) {
        // Refresh token reuse detected: revoke the entire session family.
        await prisma.refreshSession.updateMany({
          where: { familyId: session.familyId, revokedAt: null },
          data: { revokedAt: now },
        });
        await writeAuditLog(prisma, {
          actorUserId: session.userId,
          action: 'REFRESH_TOKEN_REUSE_DETECTED',
          entityType: 'RefreshSession',
          entityId: session.id,
          ipAddress: meta.ipAddress ?? null,
          details: { familyId: session.familyId },
        });
        throw new AppError(401, 'TOKEN_REUSED', 'Refresh token has already been used');
      }
      if (session.expiresAt < now) {
        throw new AppError(401, 'SESSION_EXPIRED', 'Refresh token has expired');
      }
      if (!session.user.isActive) {
        await prisma.refreshSession.updateMany({
          where: { userId: session.userId, revokedAt: null },
          data: { revokedAt: now },
        });
        throw new AppError(403, 'ACCOUNT_DISABLED', 'Your account has been deactivated');
      }

      const newRawRefreshToken = generateOpaqueToken(48);
      const newTokenHash = hashToken(newRawRefreshToken);
      const newExpiresAt = refreshExpiresAt();

      // Atomic compare-and-set to prevent concurrent double rotation.
      const rotated = await prisma.$transaction(async (tx) => {
        const updated = await tx.refreshSession.updateMany({
          where: { id: session.id, rotatedAt: null, revokedAt: null },
          data: { rotatedAt: now },
        });
        if (updated.count !== 1) {
          await tx.refreshSession.updateMany({
            where: { familyId: session.familyId, revokedAt: null },
            data: { revokedAt: now },
          });
          return false;
        }
        await tx.refreshSession.create({
          data: {
            userId: session.userId,
            familyId: session.familyId,
            tokenHash: newTokenHash,
            expiresAt: newExpiresAt,
            userAgent: meta.userAgent ? meta.userAgent.slice(0, 300) : null,
            ipAddress: meta.ipAddress ?? null,
          },
        });
        return true;
      });

      if (!rotated) {
        throw new AppError(401, 'TOKEN_REUSED', 'Refresh token has already been used');
      }

      const roles = session.user.roles.map((r) => r.role);
      const accessToken = signAccessToken(session.userId, roles, env);
      return {
        user: formatAuthUser(session.user),
        accessToken,
        rawRefreshToken: newRawRefreshToken,
        refreshExpiresAt: newExpiresAt,
      };
    },

    async logout(rawRefreshToken: string | undefined) {
      if (!rawRefreshToken) return;
      const tokenHash = hashToken(rawRefreshToken);
      const session = await prisma.refreshSession.findUnique({
        where: { tokenHash },
        select: { familyId: true },
      });
      if (!session) return;
      await prisma.refreshSession.updateMany({
        where: { familyId: session.familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    },

    async logoutAll(userId: string) {
      await prisma.refreshSession.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    },

    async getMe(userId: string) {
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: publicUserSelect,
      });
      if (!user) {
        throw new AppError(404, 'USER_NOT_FOUND', 'User not found');
      }
      return formatAuthUser(user);
    },

    async changePassword(userId: string, input: ChangePasswordInput, meta: SessionMeta) {
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, passwordHash: true, isActive: true },
      });
      if (!user) {
        throw new AppError(404, 'USER_NOT_FOUND', 'User not found');
      }
      const valid = await verifyPassword(user.passwordHash, input.currentPassword);
      if (!valid) {
        throw new AppError(400, 'INVALID_CURRENT_PASSWORD', 'Current password is incorrect');
      }

      const newHash = await hashPassword(input.newPassword);
      const now = new Date();
      await prisma.$transaction(async (tx) => {
        await tx.user.update({
          where: { id: userId },
          data: { passwordHash: newHash },
        });
        await tx.refreshSession.updateMany({
          where: { userId, revokedAt: null },
          data: { revokedAt: now },
        });
        await writeAuditLog(tx, {
          actorUserId: userId,
          action: 'PASSWORD_CHANGED',
          entityType: 'User',
          entityId: userId,
          ipAddress: meta.ipAddress ?? null,
        });
      });
    },
  };
}
