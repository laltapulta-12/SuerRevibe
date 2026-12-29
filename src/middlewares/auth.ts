import type { Request, RequestHandler } from 'express';
import jwt from 'jsonwebtoken';
import type { Env } from '../config/env.js';
import type { Role } from '../generated/prisma/enums.js';
import type { AppPrismaClient } from '../services/prisma.js';
import { AppError } from '../utils/app-error.js';

export interface AccessTokenPayload {
  sub: string;
  roles: Role[];
  typ: 'access';
}

export function signAccessToken(userId: string, roles: Role[], env: Env): string {
  const payload: AccessTokenPayload = { sub: userId, roles, typ: 'access' };
  return jwt.sign(payload, env.JWT_ACCESS_SECRET, {
    algorithm: 'HS256',
    expiresIn: env.JWT_ACCESS_TTL as jwt.SignOptions['expiresIn'],
    issuer: env.JWT_ISSUER,
    audience: env.JWT_AUDIENCE,
  });
}

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header) return null;
  const parts = header.split(' ');
  if (parts.length !== 2 || parts[0]?.toLowerCase() !== 'bearer') return null;
  const token = parts[1]?.trim();
  return token || null;
}

async function resolveAuthenticatedUser(token: string, prisma: AppPrismaClient, env: Env) {
  let decoded: jwt.JwtPayload | string;
  try {
    decoded = jwt.verify(token, env.JWT_ACCESS_SECRET, {
      algorithms: ['HS256'],
      issuer: env.JWT_ISSUER,
      audience: env.JWT_AUDIENCE,
    });
  } catch {
    throw new AppError(401, 'INVALID_TOKEN', 'Invalid or expired access token');
  }

  if (typeof decoded === 'string' || decoded.typ !== 'access' || typeof decoded.sub !== 'string') {
    throw new AppError(401, 'INVALID_TOKEN', 'Invalid access token');
  }

  const user = await prisma.user.findUnique({
    where: { id: decoded.sub },
    select: {
      id: true,
      email: true,
      name: true,
      isActive: true,
      roles: { select: { role: true } },
      instructorProfile: { select: { id: true } },
    },
  });

  if (!user) {
    throw new AppError(401, 'INVALID_TOKEN', 'Account no longer exists');
  }
  if (!user.isActive) {
    throw new AppError(403, 'ACCOUNT_DISABLED', 'Your account has been deactivated');
  }

  return {
    id: user.id,
    email: user.email,
    name: user.name,
    roles: user.roles.map((r) => r.role),
    instructorProfileId: user.instructorProfile?.id ?? null,
  };
}

export function createAuthMiddlewares(prisma: AppPrismaClient, env: Env) {
  const requireAuth: RequestHandler = async (req, _res, next) => {
    const token = extractBearerToken(req);
    if (!token) {
      throw new AppError(401, 'AUTHENTICATION_REQUIRED', 'Authentication required');
    }
    req.user = await resolveAuthenticatedUser(token, prisma, env);
    next();
  };

  const optionalAuth: RequestHandler = async (req, _res, next) => {
    const token = extractBearerToken(req);
    if (!token) return next();
    try {
      req.user = await resolveAuthenticatedUser(token, prisma, env);
    } catch {
      // Optional auth ignores invalid/expired tokens and treats caller as anonymous.
      req.user = undefined;
    }
    next();
  };

  return { requireAuth, optionalAuth };
}

export function requireRoles(...allowed: Role[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.user) {
      throw new AppError(401, 'AUTHENTICATION_REQUIRED', 'Authentication required');
    }
    const hasRole = req.user.roles.some((role) => allowed.includes(role));
    if (!hasRole) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have permission to perform this action');
    }
    next();
  };
}

export function hasRole(req: Request, role: Role): boolean {
  return Boolean(req.user?.roles.includes(role));
}
