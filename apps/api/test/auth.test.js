import { createKnex, withTenant } from '@inspecthub/core';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CSRF, createTestApp } from './helpers.js';
import { PASSWORD, createTestTenant, createUser, signIn } from './factories.js';

const harness = createTestApp();
const { app, knex } = harness;

let tenant;
let otherTenant;
const users = {};

beforeAll(async () => {
  tenant = await createTestTenant();
  otherTenant = await createTestTenant();
  for (const role of ['admin', 'inspector', 'reviewer']) {
    users[role] = await createUser(knex, tenant.id, { role });
  }
  users.removed = await createUser(knex, tenant.id, { role: 'inspector', active: false });
});

afterAll(() => harness.close());

const login = (body) => request(app).post('/api/auth/login').set(CSRF).send(body);

function setUserActive(userId, tenantId, active) {
  return withTenant(knex, { tenantId }, ({ trx }) =>
    trx('users')
      .where({ id: userId })
      .update({ active, deactivatedAt: active ? null : new Date() }),
  );
}

describe('POST /api/auth/login', () => {
  it.each(['admin', 'inspector', 'reviewer'])('signs in a %s', async (role) => {
    const user = users[role];
    const res = await login({ organisation: tenant.code, email: user.email, password: PASSWORD });

    expect(res.status).toBe(200);
    expect(res.body.user).toEqual({
      id: user.id,
      email: user.email,
      displayName: `Test ${role}`,
      role,
      active: true,
      createdAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/),
    });
    expect(res.body.tenant).toEqual({ id: tenant.id, code: tenant.code, name: expect.any(String) });
    const cookie = res.headers['set-cookie'].join(';');
    expect(cookie).toMatch(/ih\.sid=/);
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Lax/);
  });

  it('ignores case and spaces in the organisation code and email (A-20)', async () => {
    const res = await login({
      organisation: ` ${tenant.code.toUpperCase()} `,
      email: users.inspector.email.toUpperCase(),
      password: PASSWORD,
    });
    expect(res.status).toBe(200);
  });

  it('answers every failure with the same INVALID_CREDENTIALS (EC-USR-5)', async () => {
    const attempts = [
      { organisation: 'no-such-org', email: users.inspector.email, password: PASSWORD },
      { organisation: tenant.code, email: 'nobody@example.test', password: PASSWORD },
      { organisation: tenant.code, email: users.inspector.email, password: 'wrong password!' },
      { organisation: tenant.code, email: users.removed.email, password: PASSWORD },
      { organisation: otherTenant.code, email: users.inspector.email, password: PASSWORD },
    ];
    const bodies = [];
    for (const attempt of attempts) {
      const res = await login(attempt);
      expect(res.status).toBe(401);
      expect(res.headers['set-cookie']).toBeUndefined();
      const error = { ...res.body.error };
      delete error.requestId;
      bodies.push(error);
    }
    expect(new Set(bodies.map((body) => JSON.stringify(body))).size).toBe(1);
    expect(bodies[0]).toEqual({
      code: 'INVALID_CREDENTIALS',
      message: 'The organisation, email or password is not right.',
    });
  });

  it('answers 422 VALIDATION_FAILED listing each missing field', async () => {
    const res = await login({ organisation: ' ', email: users.inspector.email });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
    expect(res.body.error.details.fields).toEqual([
      expect.objectContaining({ field: 'organisation', code: 'REQUIRED' }),
      expect.objectContaining({ field: 'password', code: 'REQUIRED' }),
    ]);
  });
});

describe('GET /api/auth/me', () => {
  it('returns the signed-in user and tenant', async () => {
    const agent = await signIn(app, tenant, users.reviewer);
    const res = await agent.get('/api/auth/me');
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ id: users.reviewer.id, role: 'reviewer' });
    expect(res.body.tenant).toMatchObject({ id: tenant.id, code: tenant.code });
  });

  it('re-reads the role on every request (A-22)', async () => {
    const user = await createUser(knex, tenant.id, { role: 'reviewer' });
    const agent = await signIn(app, tenant, user);
    await withTenant(knex, { tenantId: tenant.id }, ({ trx }) =>
      trx('users').where({ id: user.id }).update({ role: 'inspector' }),
    );
    const res = await agent.get('/api/auth/me');
    expect(res.body.user.role).toBe('inspector');
  });
});

describe('sessions (EC-USR-6)', () => {
  it('answers 401 UNAUTHENTICATED without a session cookie', async () => {
    const res = await request(app).get('/api/auth/me');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('answers 401 for a session cookie with a tampered signature', async () => {
    const res = await login({
      organisation: tenant.code,
      email: users.admin.email,
      password: PASSWORD,
    });
    const cookie = res.headers['set-cookie'][0].split(';')[0];
    const tampered = `${cookie.slice(0, -4)}AAAA`;
    const me = await request(app).get('/api/auth/me').set('Cookie', tampered);
    expect(me.status).toBe(401);
  });

  it('answers 401 for an expired session', async () => {
    const user = await createUser(knex, tenant.id, { role: 'inspector' });
    const agent = await signIn(app, tenant, user);
    // In SQL: expire is a timestamp without time zone, compared with the server's clock.
    await knex.raw(
      `update "session" set expire = now() at time zone 'utc' - interval '1 second'
       where sess->>'userId' = ?`,
      [user.id],
    );
    const res = await agent.get('/api/auth/me');
    expect(res.status).toBe(401);
  });

  it('ends the session for a user removed after signing in, and deletes it (EC-USR-1)', async () => {
    const user = await createUser(knex, tenant.id, { role: 'inspector' });
    const agent = await signIn(app, tenant, user);
    await setUserActive(user.id, tenant.id, false);

    const res = await agent.get('/api/auth/me');
    expect(res.status).toBe(401);
    const sessions = await knex('session').whereRaw("sess->>'userId' = ?", [user.id]);
    expect(sessions).toEqual([]);
  });
});

describe('POST /api/auth/logout', () => {
  it('destroys the session, so the old cookie no longer works', async () => {
    const agent = await signIn(app, tenant, users.inspector);
    const res = await agent.post('/api/auth/logout').set(CSRF);
    expect(res.status).toBe(204);
    expect((await agent.get('/api/auth/me')).status).toBe(401);
  });

  it('needs the CSRF header like every change request', async () => {
    const agent = await signIn(app, tenant, users.inspector);
    const res = await agent.post('/api/auth/logout');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('CSRF_CHECK_FAILED');
  });
});

describe('unexpected errors', () => {
  it('answer a JSON 500 with no stack trace or SQL when an async handler throws', async () => {
    const agent = await signIn(app, tenant, users.admin);
    const cookie = agent.jar.getCookie('ih.sid', { path: '/', domain: '127.0.0.1' });
    // The same sessions, but a database the user lookup can't reach: loadUser's await rejects.
    const broken = createTestApp({ knex: createKnex('postgres://nobody:none@127.0.0.1:1/none') });
    try {
      const res = await request(broken.app)
        .get('/api/auth/me')
        .set('Cookie', `ih.sid=${cookie.value}`);
      expect(res.status).toBe(500);
      expect(res.body).toEqual({
        error: {
          code: 'INTERNAL_ERROR',
          message: 'Something went wrong. Please try again.',
          requestId: expect.any(String),
        },
      });
      expect(JSON.stringify(res.body)).not.toMatch(/ECONNREFUSED|at |select/i);
    } finally {
      await broken.close();
    }
  });
});
