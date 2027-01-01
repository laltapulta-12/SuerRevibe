import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { createLogger } from '../../config/logger.js';
import { toPublicError } from '../../middlewares/error-handler.js';

const build = (checkDatabase = async () => {}) =>
  createApp({
    logger: createLogger('silent'),
    corsOrigins: ['http://allowed.test'],
    trustProxy: 0,
    checkDatabase,
  });

describe('foundation', () => {
  it('reports liveness with security headers', async () => {
    const res = await request(build()).get('/api/v1/health');
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('returns 503 without leaking the database error', async () => {
    const app = build(async () => {
      throw new Error('password authentication failed');
    });
    const res = await request(app).get('/api/v1/health/ready');
    expect(res.status).toBe(503);
    expect(JSON.stringify(res.body)).not.toContain('password');
  });

  it('uses the standard error shape for unknown routes and bad JSON', async () => {
    const missing = await request(build()).get('/nope');
    expect(missing.body.error.code).toBe('ROUTE_NOT_FOUND');
    const bad = await request(build())
      .post('/api/v1/health')
      .set('content-type', 'application/json')
      .send('{');
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('INVALID_JSON');
  });

  it('does not allow an unlisted origin', async () => {
    const res = await request(build()).get('/api/v1/health').set('origin', 'http://evil.test');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('serves the integrated frontend on / with CSP allowing YouTube embeds', async () => {
    const res = await request(build()).get('/');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.text).toContain('SuperRevibe');
    expect(res.headers['content-security-policy']).toContain('youtube-nocookie.com');
  });

  it('hides unexpected error details', () => {
    const error = toPublicError(new Error('secret stack'));
    expect([error.status, error.message]).toEqual([500, 'Something went wrong']);
  });
});
