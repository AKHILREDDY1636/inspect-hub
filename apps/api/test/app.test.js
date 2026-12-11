import { createKnex } from '@inspecthub/core';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { CSRF, createTestApp } from './helpers.js';

const harness = createTestApp();
const { app } = harness;

afterAll(() => harness.close());

describe('GET /api/health', () => {
  it('answers 200 when the database does', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  it('answers 503 when the database does not', async () => {
    const down = createTestApp({ knex: createKnex('postgres://nobody:none@127.0.0.1:1/none') });
    try {
      const res = await request(down.app).get('/api/health');
      expect(res.status).toBe(503);
      expect(res.body).toEqual({ status: 'unavailable' });
    } finally {
      await down.close();
    }
  });
});

describe('the error shape', () => {
  it('refuses a change request without the X-Requested-With header with 403', async () => {
    const res = await request(app).post('/api/auth/login').send({});
    expect(res.status).toBe(403);
    expect(res.body.error).toMatchObject({ code: 'CSRF_CHECK_FAILED' });
  });

  it('carries the request ID that is also sent in X-Request-Id', async () => {
    const res = await request(app).post('/api/auth/login').send({});
    expect(res.body.error.requestId).toBe(res.headers['x-request-id']);
    expect(res.body.error.requestId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('answers 400 MALFORMED_REQUEST for a body that is not JSON', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .set(CSRF)
      .set('Content-Type', 'application/json')
      .send('{"organisation":');
    expect(res.status).toBe(400);
    expect(res.body.error).toMatchObject({ code: 'MALFORMED_REQUEST' });
  });

  it('answers 413 PAYLOAD_TOO_LARGE for a JSON body over 2 MiB', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .set(CSRF)
      .send({ padding: 'x'.repeat(2 * 1024 * 1024) });
    expect(res.status).toBe(413);
    expect(res.body.error).toMatchObject({
      code: 'PAYLOAD_TOO_LARGE',
      details: { limitBytes: 2 * 1024 * 1024 },
    });
  });

  it('answers 404 NOT_FOUND in the same shape for an unknown API path', async () => {
    const res = await request(app).get('/api/no-such-thing');
    expect(res.status).toBe(404);
    expect(res.body.error).toMatchObject({ code: 'NOT_FOUND' });
  });
});
