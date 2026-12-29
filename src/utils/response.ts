import type { Response } from 'express';

export function sendSuccess(res: Response, message: string, data: unknown, status = 200) {
  res.status(status).json({ success: true, message, data });
}

export function sendPage(
  res: Response,
  data: unknown[],
  { page, limit, total }: { page: number; limit: number; total: number },
) {
  res.json({
    success: true,
    data,
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
  });
}
