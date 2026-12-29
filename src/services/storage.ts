import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { AppError } from '../utils/app-error.js';

export type StorageFolder = 'submissions' | 'payments' | 'resources' | 'avatars';

export interface UploadInput {
  folder: StorageFolder;
  buffer: Buffer;
  originalName: string;
  mimeType: string;
}

export interface StoredObject {
  storageKey: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
}

export interface PresignedUpload {
  storageKey: string;
  uploadUrl: string;
  method: 'PUT';
  headers: Record<string, string>;
  expiresInSeconds: number;
}

export interface StorageService {
  readonly provider: 'local' | 's3';
  readonly maxFileBytes: number;
  upload(input: UploadInput): Promise<StoredObject>;
  getDownloadUrl(storageKey: string, ttlSeconds?: number): Promise<string>;
  getPresignedUploadUrl(params: {
    folder: StorageFolder;
    originalName: string;
    mimeType: string;
    sizeBytes: number;
    ttlSeconds?: number;
  }): Promise<PresignedUpload | null>;
  delete(storageKey: string): Promise<void>;
  readLocalObject?(storageKey: string): Promise<{ buffer: Buffer; fullPath: string }>;
  verifyLocalDownloadSignature?(storageKey: string, expiresAt: number, sig: string): boolean;
}

const ALLOWED_MIME_TYPES: Record<StorageFolder, Record<string, string>> = {
  submissions: {
    'application/pdf': '.pdf',
    'application/zip': '.zip',
    'application/x-zip-compressed': '.zip',
    'text/plain': '.txt',
    'text/csv': '.csv',
    'image/png': '.png',
    'image/jpeg': '.jpg',
    'image/webp': '.webp',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
    'application/msword': '.doc',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation': '.pptx',
  },
  payments: {
    'image/png': '.png',
    'image/jpeg': '.jpg',
    'image/webp': '.webp',
    'application/pdf': '.pdf',
  },
  resources: {
    'application/pdf': '.pdf',
    'application/zip': '.zip',
    'text/plain': '.txt',
    'image/png': '.png',
    'image/jpeg': '.jpg',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation': '.pptx',
  },
  avatars: {
    'image/png': '.png',
    'image/jpeg': '.jpg',
    'image/webp': '.webp',
  },
};

export function sanitizeDisplayFilename(name: string): string {
  const base = path
    .basename(name)
    .split('')
    .map((ch) => (ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127 ? '_' : ch))
    .join('')
    .replace(/[<>:"/\\|?*]+/g, '_')
    .trim();
  return (base || 'file').slice(0, 200);
}

export function validateAndBuildKey(
  folder: StorageFolder,
  mimeType: string,
  sizeBytes: number,
  maxFileBytes: number,
): { storageKey: string; ext: string } {
  if (sizeBytes <= 0) {
    throw new AppError(400, 'EMPTY_FILE', 'Uploaded file cannot be empty');
  }
  if (sizeBytes > maxFileBytes) {
    throw new AppError(
      413,
      'FILE_TOO_LARGE',
      `File exceeds the maximum allowed size of ${Math.round(maxFileBytes / (1024 * 1024))} MB`,
    );
  }
  const normalizedMime = mimeType.toLowerCase().split(';')[0]?.trim() ?? '';
  const ext = ALLOWED_MIME_TYPES[folder][normalizedMime];
  if (!ext) {
    throw new AppError(400, 'UNSUPPORTED_FILE_TYPE', `File type "${normalizedMime}" is not allowed`);
  }
  const storageKey = `${folder}/${randomUUID()}${ext}`;
  return { storageKey, ext };
}

export function isValidStorageKey(key: string): boolean {
  return /^(submissions|payments|resources|avatars)\/[0-9a-f-]{36}\.[a-z0-9]{2,5}$/i.test(key);
}

export function createLocalStorage(options: {
  baseDir: string;
  signingSecret: string;
  apiPublicUrl: string;
  maxFileBytes: number;
  presignTtlSeconds: number;
}): StorageService {
  const resolvedRoot = path.resolve(options.baseDir);

  function signKey(storageKey: string, expiresAt: number): string {
    return createHmac('sha256', options.signingSecret)
      .update(`${storageKey}:${expiresAt}`)
      .digest('hex');
  }

  function resolveSafePath(storageKey: string): string {
    if (!isValidStorageKey(storageKey)) {
      throw new AppError(400, 'INVALID_STORAGE_KEY', 'Invalid file key');
    }
    const target = path.resolve(resolvedRoot, storageKey);
    if (!target.startsWith(resolvedRoot + path.sep)) {
      throw new AppError(400, 'INVALID_STORAGE_KEY', 'Invalid file key');
    }
    return target;
  }

  return {
    provider: 'local',
    maxFileBytes: options.maxFileBytes,

    async upload(input) {
      const { storageKey } = validateAndBuildKey(
        input.folder,
        input.mimeType,
        input.buffer.byteLength,
        options.maxFileBytes,
      );
      const target = resolveSafePath(storageKey);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, input.buffer);
      return {
        storageKey,
        originalName: sanitizeDisplayFilename(input.originalName),
        mimeType: input.mimeType.toLowerCase().split(';')[0]?.trim() ?? 'application/octet-stream',
        sizeBytes: input.buffer.byteLength,
      };
    },

    async getDownloadUrl(storageKey, ttlSeconds = options.presignTtlSeconds) {
      if (!isValidStorageKey(storageKey)) {
        throw new AppError(400, 'INVALID_STORAGE_KEY', 'Invalid file key');
      }
      const expiresAt = Math.floor(Date.now() / 1000) + ttlSeconds;
      const sig = signKey(storageKey, expiresAt);
      const url = new URL('/api/v1/uploads/local-download', options.apiPublicUrl);
      url.searchParams.set('key', storageKey);
      url.searchParams.set('expires', String(expiresAt));
      url.searchParams.set('sig', sig);
      return url.toString();
    },

    async getPresignedUploadUrl() {
      // Local provider uses direct multipart upload endpoints.
      return null;
    },

    async delete(storageKey) {
      const target = resolveSafePath(storageKey);
      try {
        await unlink(target);
      } catch (err) {
        if ((err as { code?: string }).code !== 'ENOENT') throw err;
      }
    },

    async readLocalObject(storageKey) {
      const fullPath = resolveSafePath(storageKey);
      try {
        const buffer = await readFile(fullPath);
        return { buffer, fullPath };
      } catch (err) {
        if ((err as { code?: string }).code === 'ENOENT') {
          throw new AppError(404, 'FILE_NOT_FOUND', 'File not found');
        }
        throw err;
      }
    },

    verifyLocalDownloadSignature(storageKey, expiresAt, sig) {
      if (!isValidStorageKey(storageKey)) return false;
      if (!Number.isFinite(expiresAt) || expiresAt < Math.floor(Date.now() / 1000)) return false;
      const expected = signKey(storageKey, expiresAt);
      const a = Buffer.from(expected, 'hex');
      const b = Buffer.from(sig, 'hex');
      if (a.length !== b.length) return false;
      return timingSafeEqual(a, b);
    },
  };
}

export function createS3Storage(options: {
  bucket: string;
  region: string;
  endpoint?: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
  maxFileBytes: number;
  presignTtlSeconds: number;
}): StorageService {
  const client = new S3Client({
    region: options.region,
    endpoint: options.endpoint,
    forcePathStyle: options.forcePathStyle,
    credentials: {
      accessKeyId: options.accessKeyId,
      secretAccessKey: options.secretAccessKey,
    },
  });

  return {
    provider: 's3',
    maxFileBytes: options.maxFileBytes,

    async upload(input) {
      const { storageKey } = validateAndBuildKey(
        input.folder,
        input.mimeType,
        input.buffer.byteLength,
        options.maxFileBytes,
      );
      const mimeType = input.mimeType.toLowerCase().split(';')[0]?.trim() ?? 'application/octet-stream';
      await client.send(
        new PutObjectCommand({
          Bucket: options.bucket,
          Key: storageKey,
          Body: input.buffer,
          ContentType: mimeType,
        }),
      );
      return {
        storageKey,
        originalName: sanitizeDisplayFilename(input.originalName),
        mimeType,
        sizeBytes: input.buffer.byteLength,
      };
    },

    async getDownloadUrl(storageKey, ttlSeconds = options.presignTtlSeconds) {
      if (!isValidStorageKey(storageKey)) {
        throw new AppError(400, 'INVALID_STORAGE_KEY', 'Invalid file key');
      }
      return getSignedUrl(
        client,
        new GetObjectCommand({
          Bucket: options.bucket,
          Key: storageKey,
        }),
        { expiresIn: ttlSeconds },
      );
    },

    async getPresignedUploadUrl(params) {
      const { storageKey } = validateAndBuildKey(
        params.folder,
        params.mimeType,
        params.sizeBytes,
        options.maxFileBytes,
      );
      const mimeType = params.mimeType.toLowerCase().split(';')[0]?.trim() ?? 'application/octet-stream';
      const ttl = params.ttlSeconds ?? options.presignTtlSeconds;
      const uploadUrl = await getSignedUrl(
        client,
        new PutObjectCommand({
          Bucket: options.bucket,
          Key: storageKey,
          ContentType: mimeType,
          ContentLength: params.sizeBytes,
        }),
        { expiresIn: ttl },
      );
      return {
        storageKey,
        uploadUrl,
        method: 'PUT',
        headers: { 'Content-Type': mimeType },
        expiresInSeconds: ttl,
      };
    },

    async delete(storageKey) {
      if (!isValidStorageKey(storageKey)) {
        throw new AppError(400, 'INVALID_STORAGE_KEY', 'Invalid file key');
      }
      await client.send(
        new DeleteObjectCommand({
          Bucket: options.bucket,
          Key: storageKey,
        }),
      );
    },
  };
}
