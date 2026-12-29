import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { createUploadMiddleware } from '../../middlewares/upload.js';
import type { StorageFolder, StorageService } from '../../services/storage.js';
import { AppError } from '../../utils/app-error.js';
import { sendSuccess } from '../../utils/response.js';

const folderSchema = z.enum(['payments', 'resources', 'avatars', 'submissions']);

const presignSchema = z.object({
  folder: folderSchema,
  originalName: z.string().trim().min(1).max(255),
  mimeType: z.string().trim().min(3).max(120),
  sizeBytes: z.number().int().min(1),
});

function assertFolderPermission(folder: StorageFolder, roles: string[]) {
  if (folder === 'resources') {
    if (!roles.includes('ADMIN') && !roles.includes('INSTRUCTOR')) {
      throw new AppError(403, 'FORBIDDEN', 'Only instructors or admins can upload lesson resources');
    }
  }
}

export function createUploadsRouter(deps: {
  storage: StorageService;
  requireAuth: RequestHandler;
}) {
  const router = Router();
  const upload = createUploadMiddleware(deps.storage.maxFileBytes);

  router.post('/presign', deps.requireAuth, async (req, res) => {
    const input = presignSchema.parse(req.body);
    assertFolderPermission(input.folder, req.user!.roles);

    const presigned = await deps.storage.getPresignedUploadUrl(input);
    if (!presigned) {
      throw new AppError(
        400,
        'PRESIGN_UNSUPPORTED',
        'Direct presigned uploads are only available with S3 storage. Use POST /api/v1/uploads instead.',
      );
    }
    sendSuccess(res, 'Presigned upload URL generated', presigned);
  });

  router.post('/', deps.requireAuth, upload.single('file'), async (req, res) => {
    const folder = folderSchema.parse((req.body as { folder?: string })?.folder ?? 'payments');
    assertFolderPermission(folder, req.user!.roles);

    const file = req.file;
    if (!file) {
      throw new AppError(400, 'FILE_REQUIRED', 'Please attach a file in the "file" field');
    }

    const stored = await deps.storage.upload({
      folder,
      buffer: file.buffer,
      originalName: file.originalname,
      mimeType: file.mimetype,
    });

    sendSuccess(res, 'File uploaded successfully', stored, 201);
  });

  // Serves HMAC-signed temporary local files when STORAGE_PROVIDER=local.
  router.get('/local-download', async (req, res) => {
    if (deps.storage.provider !== 'local' || !deps.storage.readLocalObject || !deps.storage.verifyLocalDownloadSignature) {
      throw new AppError(404, 'ROUTE_NOT_FOUND', 'Local download endpoint is disabled');
    }
    const key = String(req.query.key ?? '');
    const expires = Number(req.query.expires ?? '0');
    const sig = String(req.query.sig ?? '');

    if (!deps.storage.verifyLocalDownloadSignature(key, expires, sig)) {
      throw new AppError(403, 'INVALID_DOWNLOAD_SIGNATURE', 'Download link is invalid or expired');
    }

    const { buffer } = await deps.storage.readLocalObject(key);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', 'attachment');
    res.send(buffer);
  });

  return router;
}
