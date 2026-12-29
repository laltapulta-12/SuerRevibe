import { describe, expect, it } from 'vitest';
import { loadEnv } from '../../config/env.js';

const DATABASE_URL = 'postgresql://user:secretpw@localhost:5432/db';
const JWT_ACCESS_SECRET = 'a'.repeat(32);

describe('loadEnv', () => {
  it('applies defaults and splits origins', () => {
    const env = loadEnv({
      DATABASE_URL,
      JWT_ACCESS_SECRET,
      CORS_ORIGINS: 'http://a.test, http://b.test',
    });
    expect(env.PORT).toBe(4000);
    expect(env.CORS_ORIGINS).toEqual(['http://a.test', 'http://b.test']);
    expect(env.STORAGE_PROVIDER).toBe('local');
    expect(env.ORDER_HOLD_HOURS).toBe(48);
  });

  it('requires a database URL and JWT secret', () => {
    expect(() => loadEnv({ JWT_ACCESS_SECRET })).toThrow(/DATABASE_URL/);
    expect(() => loadEnv({ DATABASE_URL })).toThrow(/JWT_ACCESS_SECRET/);
    expect(() => loadEnv({ DATABASE_URL, JWT_ACCESS_SECRET: 'short' })).toThrow(/JWT_ACCESS_SECRET/);
  });

  it('rejects a wildcard CORS origin', () => {
    expect(() => loadEnv({ DATABASE_URL, JWT_ACCESS_SECRET, CORS_ORIGINS: '*' })).toThrow(/Wildcard/);
  });

  it('requires S3 credentials when STORAGE_PROVIDER=s3', () => {
    expect(() => loadEnv({ DATABASE_URL, JWT_ACCESS_SECRET, STORAGE_PROVIDER: 's3' })).toThrow(
      /S3_BUCKET/,
    );
  });

  it('rejects SameSite=none without COOKIE_SECURE=true', () => {
    expect(() =>
      loadEnv({
        DATABASE_URL,
        JWT_ACCESS_SECRET,
        COOKIE_SAMESITE: 'none',
        COOKIE_SECURE: 'false',
      }),
    ).toThrow(/COOKIE_SECURE/);
  });
});
