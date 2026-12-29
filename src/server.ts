import 'dotenv/config';
import { createApp } from './app.js';
import { loadEnv } from './config/env.js';
import { createLogger } from './config/logger.js';
import { createPrisma } from './services/prisma.js';
import { createLocalStorage, createS3Storage } from './services/storage.js';

const env = loadEnv();
const logger = createLogger(env.LOG_LEVEL);
const prisma = createPrisma(env.DATABASE_URL);

const storage =
  env.STORAGE_PROVIDER === 's3'
    ? createS3Storage({
        bucket: env.S3_BUCKET!,
        region: env.S3_REGION,
        endpoint: env.S3_ENDPOINT,
        accessKeyId: env.S3_ACCESS_KEY_ID!,
        secretAccessKey: env.S3_SECRET_ACCESS_KEY!,
        forcePathStyle: env.S3_FORCE_PATH_STYLE,
        maxFileBytes: env.STORAGE_MAX_FILE_BYTES,
        presignTtlSeconds: env.STORAGE_PRESIGN_TTL_SECONDS,
      })
    : createLocalStorage({
        baseDir: env.LOCAL_UPLOAD_DIR,
        signingSecret: env.JWT_ACCESS_SECRET,
        apiPublicUrl: env.API_PUBLIC_URL,
        maxFileBytes: env.STORAGE_MAX_FILE_BYTES,
        presignTtlSeconds: env.STORAGE_PRESIGN_TTL_SECONDS,
      });

const app = createApp({
  logger,
  corsOrigins: env.CORS_ORIGINS,
  trustProxy: env.TRUST_PROXY,
  checkDatabase: async () => {
    await prisma.$queryRaw`SELECT 1`;
  },
  context: { env, logger, prisma, storage },
});

const server = app.listen(env.PORT, (error?: Error) => {
  if (error) {
    logger.fatal({ err: error }, 'Could not start server');
    process.exit(1);
  }
  logger.info(`Super-Revibe API listening on ${env.API_PUBLIC_URL} (port ${env.PORT})`);
  logger.info(`Swagger UI available at ${env.API_PUBLIC_URL}/api/docs`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    logger.info(`${signal} received, shutting down`);
    server.close(() => {
      void prisma.$disconnect().finally(() => process.exit(0));
    });
  });
}
