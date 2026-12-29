import type { Env } from '../config/env.js';
import type { Logger } from 'pino';
import type { AppPrismaClient } from '../services/prisma.js';
import type { StorageService } from '../services/storage.js';

export interface AppContext {
  env: Env;
  logger: Logger;
  prisma: AppPrismaClient;
  storage: StorageService;
}
