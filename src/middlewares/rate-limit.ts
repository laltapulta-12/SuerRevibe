import { rateLimit } from 'express-rate-limit';
import type { Env } from '../config/env.js';

export function createRateLimiters(env: Env) {
  const isTest = env.NODE_ENV === 'test';

  const authRateLimiter = rateLimit({
    windowMs: env.RATE_LIMIT_WINDOW_MS,
    max: isTest ? 1000 : env.RATE_LIMIT_AUTH_MAX,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: {
      success: false,
      message: 'Too many authentication attempts. Please try again later.',
      error: { code: 'RATE_LIMITED' },
    },
  });

  const apiRateLimiter = rateLimit({
    windowMs: env.RATE_LIMIT_WINDOW_MS,
    max: isTest ? 10000 : env.RATE_LIMIT_API_MAX,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: {
      success: false,
      message: 'Too many requests. Please slow down.',
      error: { code: 'RATE_LIMITED' },
    },
  });

  return { authRateLimiter, apiRateLimiter };
}
