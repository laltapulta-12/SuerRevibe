import multer from 'multer';

export function createUploadMiddleware(maxFileBytes: number) {
  return multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: maxFileBytes,
      files: 5,
    },
  });
}
