import { createKnex, withTenant } from '@inspecthub/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testOwnerUrl } from '../../../test/env.js';
import { CSRF, createTestApp } from './helpers.js';
import { createTestTenant, createUser, signIn } from './factories.js';

const harness = createTestApp();
const { app, knex } = harness;

let tenant;
let otherTenant;
let admin;
let adminAgent;

beforeAll(async () => {
  tenant = await createTestTenant();
  otherTenant = await createTestTenant();
  admin = await createUser(knex, tenant.id, { role: 'admin', displayName: 'Ada Admin' });
  adminAgent = await signIn(app, tenant, admin);
});

afterAll(() => harness.close());

function auditEntries(tenantId, entityId) {
  return withTenant(knex, { tenantId }, ({ trx }) =>
    trx('auditLog')
      .where({ tenantId, entityId })
      .orderBy('createdAt')
      .select('actorId', 'entityType', 'action', 'changes', 'reason', 'requestId'),
  );
}

const newUser = (overrides = {}) => ({
  email: `new-${Math.random().toString(36).slice(2, 10)}@example.test`,
  displayName: 'Nina New',
  role: 'reviewer',
  temporaryPassword: 'a temporary password',
  ...overrides,
});

async function addUser(body) {
  return adminAgent.post('/api/users').set(CSRF).send(body);
}

describe('GET /api/users', () => {
  it('lists the tenant by name, filtered by role and active flag', async () => {
    const removed = await createUser(knex, tenant.id, { role: 'inspector', active: false });
    const all = await adminAgent.get('/api/users');
    expect(all.status).toBe(200);
    expect(all.body.nextCursor).toBeNull();
    const names = all.body.items.map((user) => user.displayName);
    expect(names).toEqual([...names].sort());
    expect(all.body.items[0]).not.toHaveProperty('passwordHash');

    const inactive = await adminAgent.get('/api/users?active=false');
    expect(inactive.body.items.map((user) => user.id)).toContain(removed.id);
    expect(inactive.body.items.every((user) => !user.active)).toBe(true);

    const admins = await adminAgent.get('/api/users?role=admin');
    expect(admins.body.items.every((user) => user.role === 'admin')).toBe(true);
  });

  it('answers 422 INVALID_FILTER for an unknown role', async () => {
    const res = await adminAgent.get('/api/users?role=owner');
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('INVALID_FILTER');
  });

  it.each(['inspector', 'reviewer'])('refuses a %s with 403 (EC-TEN-8)', async (role) => {
    const user = await createUser(knex, tenant.id, { role });
    const agent = await signIn(app, tenant, user);
    expect((await agent.get('/api/users')).status).toBe(403);
    expect((await agent.post('/api/users').set(CSRF).send(newUser())).status).toBe(403);
  });

  it('never shows another tenant’s users (EC-TEN-1)', async () => {
    const stranger = await createUser(knex, otherTenant.id, { role: 'admin' });
    const res = await adminAgent.get('/api/users');
    expect(res.body.items.map((user) => user.id)).not.toContain(stranger.id);
  });
});

describe('GET /api/users/directory', () => {
  it('gives any role names and roles, but no emails', async () => {
    const inspector = await createUser(knex, tenant.id, { role: 'inspector' });
    const agent = await signIn(app, tenant, inspector);
    const res = await agent.get('/api/users/directory');
    expect(res.status).toBe(200);
    expect(res.body.items).toContainEqual({
      id: admin.id,
      displayName: 'Ada Admin',
      role: 'admin',
      active: true,
    });
    expect(res.body.items.every((user) => !('email' in user))).toBe(true);
  });
});

describe('POST /api/users', () => {
  it('adds a user who can then sign in, and records user.added', async () => {
    const body = newUser({ email: ' Nina.New@Example.TEST ' });
    const res = await addUser(body);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      email: 'nina.new@example.test',
      displayName: 'Nina New',
      role: 'reviewer',
      active: true,
    });

    const agent = await signIn(app, tenant, {
      email: 'nina.new@example.test',
      password: body.temporaryPassword,
    });
    expect((await agent.get('/api/auth/me')).body.user.id).toBe(res.body.id);

    expect(await auditEntries(tenant.id, res.body.id)).toEqual([
      {
        actorId: admin.id,
        entityType: 'user',
        action: 'user.added',
        changes: {
          email: { old: null, new: 'nina.new@example.test' },
          display_name: { old: null, new: 'Nina New' },
          role: { old: null, new: 'reviewer' },
        },
        reason: null,
        requestId: expect.any(String),
      },
    ]);
  });

  it('refuses a password under 12 characters with 422, and writes nothing (A-23)', async () => {
    const body = newUser({ temporaryPassword: 'too short' });
    const res = await addUser(body);
    expect(res.status).toBe(422);
    expect(res.body.error.details.fields).toEqual([
      expect.objectContaining({ field: 'temporaryPassword', code: 'BELOW_MIN' }),
    ]);
    const list = await adminAgent.get('/api/users');
    expect(list.body.items.map((user) => user.email)).not.toContain(body.email);
  });

  it('refuses an email already in the tenant with 409, even a removed user’s (EC-USR-4)', async () => {
    const removed = await createUser(knex, tenant.id, { role: 'inspector', active: false });
    for (const email of [admin.email, removed.email.toUpperCase()]) {
      const res = await addUser(newUser({ email }));
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('EMAIL_TAKEN');
    }
  });

  it('allows the same email in another tenant (EC-USR-4, A-20)', async () => {
    const elsewhere = await createUser(knex, otherTenant.id, { role: 'inspector' });
    const res = await addUser(newUser({ email: elsewhere.email }));
    expect(res.status).toBe(201);
  });

  it('rolls the user back when its audit entry cannot be written (EC-AUD-1)', async () => {
    // A real failure inside the transaction: a trigger, scoped to a fresh tenant, that rejects
    // every audit insert. Created and dropped by the owner around this test only.
    const failing = await createTestTenant();
    const failingAdmin = await createUser(knex, failing.id, { role: 'admin' });
    const agent = await signIn(app, failing, failingAdmin);
    const owner = createKnex(testOwnerUrl);
    const trigger = `audit_fails_${failing.id.replaceAll('-', '')}`;
    await owner.raw(
      `create function ${trigger}() returns trigger language plpgsql as
       $$ begin raise exception 'audit insert failed on purpose'; end $$`,
    );
    await owner.raw(
      `create trigger ${trigger} before insert on audit_log for each row
       when (new.tenant_id = '${failing.id}') execute function ${trigger}()`,
    );
    try {
      const body = newUser();
      const res = await agent.post('/api/users').set(CSRF).send(body);
      expect(res.status).toBe(500);

      const stored = await withTenant(knex, { tenantId: failing.id }, ({ trx }) =>
        trx('users').where({ email: body.email }),
      );
      expect(stored).toEqual([]);
    } finally {
      await owner.raw(`drop trigger ${trigger} on audit_log`);
      await owner.raw(`drop function ${trigger}()`);
      await owner.destroy();
    }
  });
});

describe('PATCH /api/users/:id/role', () => {
  it('changes the role, records user.role_changed, and takes effect on the next request (EC-USR-2)', async () => {
    const target = await createUser(knex, tenant.id, { role: 'admin' });
    const targetAgent = await signIn(app, tenant, target);
    expect((await targetAgent.get('/api/users')).status).toBe(200);

    const res = await adminAgent
      .patch(`/api/users/${target.id}/role`)
      .set(CSRF)
      .send({ role: 'inspector' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ changed: true, user: { id: target.id, role: 'inspector' } });

    expect((await targetAgent.get('/api/users')).status).toBe(403);
    expect(await auditEntries(tenant.id, target.id)).toEqual([
      expect.objectContaining({
        actorId: admin.id,
        action: 'user.role_changed',
        changes: { role: { old: 'admin', new: 'inspector' } },
      }),
    ]);
  });

  it('changes nothing and writes nothing for the role the user already has', async () => {
    const target = await createUser(knex, tenant.id, { role: 'reviewer' });
    const res = await adminAgent
      .patch(`/api/users/${target.id}/role`)
      .set(CSRF)
      .send({ role: 'reviewer' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ changed: false, user: { role: 'reviewer' } });
    expect(await auditEntries(tenant.id, target.id)).toEqual([]);
  });

  it('refuses the admin’s own account with 409 (EC-USR-3)', async () => {
    const res = await adminAgent
      .patch(`/api/users/${admin.id}/role`)
      .set(CSRF)
      .send({ role: 'inspector' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CANNOT_CHANGE_OWN_ACCOUNT');
  });

  it('refuses a removed user with 409 USER_INACTIVE', async () => {
    const removed = await createUser(knex, tenant.id, { role: 'inspector', active: false });
    const res = await adminAgent
      .patch(`/api/users/${removed.id}/role`)
      .set(CSRF)
      .send({ role: 'reviewer' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('USER_INACTIVE');
  });

  it('answers 422 for an unknown role', async () => {
    const target = await createUser(knex, tenant.id, { role: 'reviewer' });
    const res = await adminAgent
      .patch(`/api/users/${target.id}/role`)
      .set(CSRF)
      .send({ role: 'owner' });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
  });

  it('answers 404 for another tenant’s user, a missing user or an ID that isn’t a UUID (EC-TEN-1)', async () => {
    const stranger = await createUser(knex, otherTenant.id, { role: 'reviewer' });
    for (const id of [stranger.id, '00000000-0000-4000-8000-000000000000', 'not-a-uuid']) {
      const res = await adminAgent.patch(`/api/users/${id}/role`).set(CSRF).send({ role: 'admin' });
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('NOT_FOUND');
    }
    expect(await auditEntries(otherTenant.id, stranger.id)).toEqual([]);
  });
});

describe('DELETE /api/users/:id', () => {
  it('deactivates the user, ends their sessions, and records user.removed (EC-USR-1, A-21)', async () => {
    const target = await createUser(knex, tenant.id, { role: 'reviewer' });
    const targetAgent = await signIn(app, tenant, target);

    const res = await adminAgent.delete(`/api/users/${target.id}`).set(CSRF);
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ id: target.id, active: false });

    expect((await targetAgent.get('/api/auth/me')).status).toBe(401);
    const sessions = await knex('session').whereRaw("sess->>'userId' = ?", [target.id]);
    expect(sessions).toEqual([]);
    expect(await auditEntries(tenant.id, target.id)).toEqual([
      expect.objectContaining({
        actorId: admin.id,
        action: 'user.removed',
        changes: { active: { old: true, new: false } },
      }),
    ]);
  });

  it('refuses the admin’s own account, and an already removed user, with 409', async () => {
    const own = await adminAgent.delete(`/api/users/${admin.id}`).set(CSRF);
    expect(own.status).toBe(409);
    expect(own.body.error.code).toBe('CANNOT_CHANGE_OWN_ACCOUNT');

    const removed = await createUser(knex, tenant.id, { role: 'inspector', active: false });
    const again = await adminAgent.delete(`/api/users/${removed.id}`).set(CSRF);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('USER_INACTIVE');
  });

  it('keeps a removed admin’s audit entries, still naming them (EC-AUD-4)', async () => {
    const leaving = await createUser(knex, tenant.id, {
      role: 'admin',
      displayName: 'Lee Leaving',
    });
    const leavingAgent = await signIn(app, tenant, leaving);
    const added = await leavingAgent.post('/api/users').set(CSRF).send(newUser());
    expect(added.status).toBe(201);

    await adminAgent.delete(`/api/users/${leaving.id}`).set(CSRF);

    const [entry] = await auditEntries(tenant.id, added.body.id);
    expect(entry.actorId).toBe(leaving.id);
    const directory = await adminAgent.get('/api/users/directory');
    expect(directory.body.items).toContainEqual({
      id: leaving.id,
      displayName: 'Lee Leaving',
      role: 'admin',
      active: false,
    });
  });
});
