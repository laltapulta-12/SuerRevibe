import { Router } from 'express';
import { AppError } from '../../utils/app-error.js';
import { sendSuccess } from '../../utils/response.js';

export function healthRouter(checkDatabase: () => Promise<void>) {
  const router = Router();

  router.get('/', (_req, res) => sendSuccess(res, 'Service is running', { status: 'ok' }));

  router.get('/ready', async (req, res) => {
    try {
      await checkDatabase();
    } catch (error) {
      req.log?.error({ err: error }, 'Database readiness check failed');
      throw new AppError(503, 'DATABASE_UNAVAILABLE', 'Service is not ready');
    }
    sendSuccess(res, 'Service is ready', { status: 'ready' });
  });

  return router;
}
