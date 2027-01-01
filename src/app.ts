import { randomUUID } from 'node:crypto';
import path from 'node:path';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import swaggerUi from 'swagger-ui-express';
import { createAuthMiddlewares } from './middlewares/auth.js';
import { errorHandler, notFoundHandler } from './middlewares/error-handler.js';
import { createRateLimiters } from './middlewares/rate-limit.js';
import { createAcademicRouter } from './modules/academic/academic.routes.js';
import { createAdminRouter } from './modules/admin/admin.routes.js';
import { createAssignmentsRouter } from './modules/assignments/assignments.routes.js';
import { createAuthRouter } from './modules/auth/auth.routes.js';
import { createCategoriesRouter } from './modules/categories/categories.routes.js';
import { createCouponsRouter } from './modules/coupons/coupons.routes.js';
import { createCoursesRouter } from './modules/courses/courses.routes.js';
import { createEnrollmentsRouter } from './modules/enrollments/enrollments.routes.js';
import { healthRouter } from './modules/health/health.routes.js';
import { createLessonsRouter } from './modules/lessons/lessons.routes.js';
import { createNotificationsRouter } from './modules/notifications/notifications.routes.js';
import { createOrdersRouter } from './modules/orders/orders.routes.js';
import { createPaymentsRouter } from './modules/payments/payments.routes.js';
import { createProgressRouter } from './modules/progress/progress.routes.js';
import { createQuizzesRouter } from './modules/quizzes/quizzes.routes.js';
import { createReviewsRouter } from './modules/reviews/reviews.routes.js';
import { createUploadsRouter } from './modules/uploads/uploads.routes.js';
import { createUsersRouter } from './modules/users/users.routes.js';
import { createWishlistsRouter } from './modules/wishlists/wishlists.routes.js';
import { buildOpenApiSpec } from './openapi/spec.js';
import type { AppContext } from './types/context.js';

export interface AppDependencies {
  logger: AppContext['logger'];
  corsOrigins: string[];
  trustProxy: number;
  checkDatabase: () => Promise<void>;
  context?: AppContext;
}

export function createApp({
  logger,
  corsOrigins,
  trustProxy,
  checkDatabase,
  context,
}: AppDependencies) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', trustProxy);

  app.use(
    pinoHttp({
      logger,
      genReqId: (_req, res) => {
        const id = randomUUID();
        res.setHeader('x-request-id', id);
        return id;
      },
    }),
  );

  // Strict security headers on API & frontend routes; relax CSP only for Swagger UI assets.
  const apiHelmet = helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'https:'],
        frameSrc: ["'self'", 'https://www.youtube-nocookie.com'],
        connectSrc: ["'self'"],
        fontSrc: ["'self'", 'https:', 'data:'],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
      },
    },
  });
  app.use((req, res, next) => {
    if (req.path.startsWith('/api/docs')) return next();
    return apiHelmet(req, res, next);
  });

  app.use(cors({ origin: corsOrigins, credentials: true }));
  app.use(cookieParser());
  app.use(express.json({ limit: '100kb' }));

  // Serve the integrated SuperRevibe web frontend from public/
  const publicDir = path.resolve(process.cwd(), 'public');
  app.use(express.static(publicDir, { index: 'index.html' }));

  const apiPublicUrl = context?.env.API_PUBLIC_URL ?? 'http://localhost:4000';
  const openApiSpec = buildOpenApiSpec(apiPublicUrl);
  app.get('/api/openapi.json', (_req, res) => res.json(openApiSpec));
  app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(openApiSpec));

  const api = express.Router();
  api.use('/health', healthRouter(checkDatabase));

  if (context) {
    const { prisma, env, storage } = context;
    const { requireAuth, optionalAuth } = createAuthMiddlewares(prisma, env);
    const { authRateLimiter, apiRateLimiter } = createRateLimiters(env);

    api.use(apiRateLimiter);
    api.use('/auth', createAuthRouter({ prisma, env, requireAuth, authRateLimiter }));
    api.use('/users', createUsersRouter({ prisma, requireAuth }));
    api.use('/', createAcademicRouter({ prisma, requireAuth }));
    api.use('/categories', createCategoriesRouter({ prisma, requireAuth }));
    api.use('/courses', createCoursesRouter({ prisma, requireAuth, optionalAuth }));
    api.use('/', createLessonsRouter({ prisma, storage, requireAuth, optionalAuth }));
    api.use('/', createEnrollmentsRouter({ prisma, requireAuth }));
    api.use('/coupons', createCouponsRouter({ prisma, requireAuth }));
    api.use('/orders', createOrdersRouter({ prisma, env, requireAuth }));
    api.use('/payments', createPaymentsRouter({ prisma, storage, requireAuth }));
    api.use('/', createAssignmentsRouter({ prisma, storage, requireAuth }));
    api.use('/', createQuizzesRouter({ prisma, requireAuth }));
    api.use('/', createProgressRouter({ prisma, requireAuth }));
    api.use('/', createReviewsRouter({ prisma, requireAuth }));
    api.use('/wishlist', createWishlistsRouter({ prisma, requireAuth }));
    api.use('/uploads', createUploadsRouter({ storage, requireAuth }));
    api.use('/notifications', createNotificationsRouter({ prisma, requireAuth }));
    api.use('/admin', createAdminRouter({ prisma, requireAuth }));
  }

  app.use('/api/v1', api);
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
