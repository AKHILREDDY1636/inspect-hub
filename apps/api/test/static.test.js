import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp } from './helpers.js';

// A stand-in for apps/web/dist: the page and one hashed asset.
const PAGE = '<!doctype html><div id="root"></div>';
let dir;
let harness;

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'inspecthub-web-'));
  await mkdir(path.join(dir, 'assets'));
  await writeFile(path.join(dir, 'index.html'), PAGE);
  await writeFile(path.join(dir, 'assets', 'index-abc123.js'), 'export {};');
  harness = createTestApp({ webDir: dir });
});

afterAll(async () => {
  await harness.close();
  await rm(dir, { recursive: true, force: true });
});

describe('serving the built web app', () => {
  it('serves the page at / and for the app’s own routes, never cached', async () => {
    for (const url of ['/', '/reports/1b2c', '/queue?status=submitted']) {
      const res = await request(harness.app).get(url);
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toMatch(/text\/html/);
      expect(res.headers['cache-control']).toBe('no-cache');
      expect(res.text).toBe(PAGE);
    }
  });

  it('serves hashed assets with a long cache, and a missing one as 404', async () => {
    const asset = await request(harness.app).get('/assets/index-abc123.js');
    expect(asset.status).toBe(200);
    expect(asset.headers['content-type']).toMatch(/javascript/);
    expect(asset.headers['cache-control']).toBe('public, max-age=31536000, immutable');

    const missing = await request(harness.app).get('/assets/index-old.js');
    expect(missing.status).toBe(404);
    expect(missing.body.error).toMatchObject({ code: 'NOT_FOUND' });
  });

  it('keeps /api answering in the API’s own error shape', async () => {
    const res = await request(harness.app).get('/api/no-such-thing');
    expect(res.status).toBe(404);
    expect(res.body.error).toMatchObject({ code: 'NOT_FOUND' });
  });

  it('keeps helmet’s security headers on the page', async () => {
    const res = await request(harness.app).get('/');
    expect(res.headers['content-security-policy']).toContain("script-src 'self'");
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });
});
