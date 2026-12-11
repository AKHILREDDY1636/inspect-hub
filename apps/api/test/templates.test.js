import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp } from './helpers.js';
import { createTemplate, createTestTenant, createUser, signIn } from './factories.js';

const harness = createTestApp();
const { app, knex } = harness;

let tenant;
let admin;
let template;
let otherTemplate;
const agents = {};

beforeAll(async () => {
  tenant = await createTestTenant();
  admin = await createUser(knex, tenant.id, { role: 'admin', displayName: 'Ada Admin' });
  template = await createTemplate(knex, tenant.id, admin, { versions: 2 });

  const other = await createTestTenant();
  const otherAdmin = await createUser(knex, other.id, { role: 'admin' });
  otherTemplate = await createTemplate(knex, other.id, otherAdmin);

  for (const role of ['admin', 'inspector', 'reviewer']) {
    const user = role === 'admin' ? admin : await createUser(knex, tenant.id, { role });
    agents[role] = await signIn(app, tenant, user);
  }
});

afterAll(() => harness.close());

describe('GET /api/templates', () => {
  it.each(['admin', 'inspector', 'reviewer'])(
    'lists the tenant’s templates for a %s',
    async (role) => {
      const res = await agents[role].get('/api/templates');
      expect(res.status).toBe(200);
      expect(res.body.items).toEqual([
        {
          id: template.id,
          key: template.key,
          name: 'Property inspection',
          latestVersion: 2,
          updatedAt: expect.any(String),
        },
      ]);
    },
  );

  it('needs a session', async () => {
    expect((await request(app).get('/api/templates')).status).toBe(401);
  });
});

describe('GET /api/templates/:id', () => {
  it('returns the latest definition and every version with who published it', async () => {
    const res = await agents.inspector.get(`/api/templates/${template.id}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: template.id, latestVersion: 2 });
    const roof = res.body.definition.sections.find((section) => section.key === 'roof');
    expect(roof.fields.map((field) => field.key)).toContain('solar_panels');
    expect(res.body.versions).toEqual([
      {
        version: 1,
        createdAt: expect.any(String),
        createdBy: { id: admin.id, displayName: 'Ada Admin' },
      },
      {
        version: 2,
        createdAt: expect.any(String),
        createdBy: { id: admin.id, displayName: 'Ada Admin' },
      },
    ]);
  });

  it('answers 404 for another tenant’s template or an ID that isn’t a UUID (EC-TEN-1)', async () => {
    for (const id of [otherTemplate.id, 'nope']) {
      const res = await agents.admin.get(`/api/templates/${id}`);
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('NOT_FOUND');
    }
  });
});

describe('GET /api/templates/:id/versions/:version', () => {
  it('returns an older version unchanged, cacheable (EC-TPL-4)', async () => {
    const res = await agents.reviewer.get(`/api/templates/${template.id}/versions/1`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ templateId: template.id, version: 1 });
    const roof = res.body.definition.sections.find((section) => section.key === 'roof');
    expect(roof.fields.map((field) => field.key)).not.toContain('solar_panels');
    expect(res.headers['cache-control']).toMatch(/immutable/);
  });

  it.each(['3', '0', '1.5', 'one'])('answers 404 for version %s', async (version) => {
    const res = await agents.admin.get(`/api/templates/${template.id}/versions/${version}`);
    expect(res.status).toBe(404);
  });

  it('answers 404 for another tenant’s template version (EC-TEN-1)', async () => {
    const res = await agents.admin.get(`/api/templates/${otherTemplate.id}/versions/1`);
    expect(res.status).toBe(404);
  });
});
