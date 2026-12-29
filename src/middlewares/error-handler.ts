import type { ErrorRequestHandler, RequestHandler } from 'express';
import multer from 'multer';
import { ZodError } from 'zod';
import { AppError } from '../utils/app-error.js';

export const notFoundHandler: RequestHandler = () => {
  throw new AppError(404, 'ROUTE_NOT_FOUND', 'The requested resource was not found');
};

/** Maps any thrown value to a safe public error. Unknown errors reveal nothing. */
export function toPublicError(error: unknown) {
  if (error instanceof AppError) return error;
  if (error instanceof ZodError) {
    const message = error.issues
      .map((i) => (i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message))
      .join('; ');
    return new AppError(400, 'VALIDATION_ERROR', message || 'Validation failed');
  }
  if (error instanceof multer.MulterError) {
    if (error.code === 'LIMIT_FILE_SIZE') {
      return new AppError(413, 'FILE_TOO_LARGE', 'Uploaded file exceeds the maximum allowed size');
    }
    return new AppError(400, 'UPLOAD_ERROR', error.message);
  }
  const errObj = (error ?? {}) as {
    type?: string;
    code?: string;
    cause?: { code?: string };
    meta?: { driverAdapterError?: { cause?: { code?: string; kind?: string } } };
  };
  if (errObj.type === 'entity.parse.failed') {
    return new AppError(400, 'INVALID_JSON', 'Request body is not valid JSON');
  }
  if (errObj.type === 'entity.too.large') {
    return new AppError(413, 'PAYLOAD_TOO_LARGE', 'Request body is too large');
  }

  const code = errObj.code;
  if (code === 'P2002') return new AppError(409, 'CONFLICT', 'The record already exists');
  if (code === 'P2003') {
    return new AppError(409, 'CONFLICT', 'The record is referenced by or refers to other data');
  }
  if (code === 'P2025') return new AppError(404, 'NOT_FOUND', 'Record not found');
  if (code === 'P2023') return new AppError(400, 'INVALID_ID', 'Invalid identifier format');
  if (code === 'P2034') {
    return new AppError(409, 'CONFLICT', 'Concurrent update conflict, please retry');
  }

  // Raw PostgreSQL error codes (e.g. from $queryRaw or constraint triggers via Prisma 7 adapter).
  const pgCode =
    errObj.meta?.driverAdapterError?.cause?.code ?? errObj.cause?.code ?? (code?.length === 5 ? code : undefined);
  if (pgCode === '23505') return new AppError(409, 'CONFLICT', 'The record already exists');
  if (pgCode === '23503') {
    return new AppError(409, 'CONFLICT', 'The record is referenced by or refers to other data');
  }
  if (pgCode === '23514') {
    return new AppError(400, 'CONSTRAINT_VIOLATION', 'The submitted data violates a business rule');
  }
  if (pgCode === '22P02') {
    return new AppError(400, 'INVALID_INPUT', 'Invalid input format');
  }

  return new AppError(500, 'INTERNAL_ERROR', 'Something went wrong');
}

export const errorHandler: ErrorRequestHandler = (error, req, res, next) => {
  if (res.headersSent) return next(error);
  const publicError = toPublicError(error);
  if (publicError.status >= 500) req.log?.error({ err: error }, 'Unhandled error');
  res.status(publicError.status).json({
    success: false,
    message: publicError.message,
    error: { code: publicError.code },
  });
};
