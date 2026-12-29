import { Router, type RequestHandler, type Response } from 'express';
import type { Env } from '../../config/env.js';
import type { AppPrismaClient } from '../../services/prisma.js';
import { sendSuccess } from '../../utils/response.js';
import { changePasswordSchema, loginSchema, registerSchema } from './auth.schemas.js';
import { createAuthService, REFRESH_COOKIE_NAME } from './auth.service.js';

function setRefreshCookie(res: Response, token: string, expiresAt: Date, env: Env) {
  const secure = env.COOKIE_SECURE ?? env.NODE_ENV === 'production';
  res.cookie(REFRESH_COOKIE_NAME, token, {
    httpOnly: true,
    secure,
    sameSite: env.COOKIE_SAMESITE,
    path: '/api/v1/auth',
    expires: expiresAt,
    ...(env.COOKIE_DOMAIN ? { domain: env.COOKIE_DOMAIN } : {}),
  });
}

function clearRefreshCookie(res: Response, env: Env) {
  const secure = env.COOKIE_SECURE ?? env.NODE_ENV === 'production';
  res.clearCookie(REFRESH_COOKIE_NAME, {
    httpOnly: true,
    secure,
    sameSite: env.COOKIE_SAMESITE,
    path: '/api/v1/auth',
    ...(env.COOKIE_DOMAIN ? { domain: env.COOKIE_DOMAIN } : {}),
  });
}

function getSessionMeta(req: { headers: Record<string, unknown>; ip?: string }) {
  const ua = req.headers['user-agent'];
  return {
    userAgent: typeof ua === 'string' ? ua : null,
    ipAddress: req.ip ?? null,
  };
}

export function createAuthRouter(deps: {
  prisma: AppPrismaClient;
  env: Env;
  requireAuth: RequestHandler;
  authRateLimiter: RequestHandler;
}) {
  const router = Router();
  const service = createAuthService(deps.prisma, deps.env);

  router.post('/register', deps.authRateLimiter, async (req, res) => {
    const input = registerSchema.parse(req.body);
    const result = await service.register(input, getSessionMeta(req));
    setRefreshCookie(res, result.rawRefreshToken, result.refreshExpiresAt, deps.env);
    sendSuccess(
      res,
      'Registration successful',
      { user: result.user, accessToken: result.accessToken },
      201,
    );
  });

  router.post('/login', deps.authRateLimiter, async (req, res) => {
    const input = loginSchema.parse(req.body);
    const result = await service.login(input, getSessionMeta(req));
    setRefreshCookie(res, result.rawRefreshToken, result.refreshExpiresAt, deps.env);
    sendSuccess(res, 'Login successful', { user: result.user, accessToken: result.accessToken });
  });

  router.post('/refresh', deps.authRateLimiter, async (req, res) => {
    const cookieToken = req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined;
    try {
      const result = await service.refresh(cookieToken, getSessionMeta(req));
      setRefreshCookie(res, result.rawRefreshToken, result.refreshExpiresAt, deps.env);
      sendSuccess(res, 'Token refreshed successfully', {
        user: result.user,
        accessToken: result.accessToken,
      });
    } catch (error) {
      clearRefreshCookie(res, deps.env);
      throw error;
    }
  });

  router.post('/logout', async (req, res) => {
    const cookieToken = req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined;
    await service.logout(cookieToken);
    clearRefreshCookie(res, deps.env);
    sendSuccess(res, 'Logged out successfully', null);
  });

  router.post('/logout-all', deps.requireAuth, async (req, res) => {
    await service.logoutAll(req.user!.id);
    clearRefreshCookie(res, deps.env);
    sendSuccess(res, 'All sessions revoked successfully', null);
  });

  router.get('/me', deps.requireAuth, async (req, res) => {
    const user = await service.getMe(req.user!.id);
    sendSuccess(res, 'Profile retrieved successfully', user);
  });

  router.post('/change-password', deps.requireAuth, deps.authRateLimiter, async (req, res) => {
    const input = changePasswordSchema.parse(req.body);
    await service.changePassword(req.user!.id, input, getSessionMeta(req));
    clearRefreshCookie(res, deps.env);
    sendSuccess(res, 'Password changed successfully. Please log in again.', null);
  });

  return router;
}
