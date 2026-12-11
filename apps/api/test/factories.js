import { randomUUID } from 'node:crypto';
import { createKnex, hashPassword, withTenant } from '@inspecthub/core';
import request from 'supertest';
import { testOwnerUrl } from '../../../test/env.js';
import { CSRF } from './helpers.js';
import { createTenant } from '../../../packages/core/test/factories.js';

// The password every factory user gets. Test data only.
export const PASSWORD = 'correct horse battery staple';

/** A new tenant, created as the owner (the app role can only read tenants). → { id, code } */
export async function createTestTenant() {
  const owner = createKnex(testOwnerUrl);
  try {
    return await createTenant(owner);
  } finally {
    await owner.destroy();
  }
}

/** Inserts a user directly, as the app role. → { id, email, role, password } */
export async function createUser(knex, tenantId, { role, active = true, displayName } = {}) {
  const email = `${role}-${randomUUID().slice(0, 8)}@example.test`;
  const passwordHash = await hashPassword(PASSWORD);
  const [user] = await withTenant(knex, { tenantId }, ({ trx }) =>
    trx('users')
      .insert({
        tenantId,
        email,
        displayName: displayName ?? `Test ${role}`,
        passwordHash,
        role,
        active,
        deactivatedAt: active ? null : new Date(),
      })
      .returning(['id', 'email', 'role']),
  );
  return { ...user, password: PASSWORD };
}

/** Signs in and returns a Supertest agent that keeps the session cookie. */
export async function signIn(app, tenant, user) {
  const agent = request.agent(app);
  const res = await agent
    .post('/api/auth/login')
    .set(CSRF)
    .send({ organisation: tenant.code, email: user.email, password: user.password });
  if (res.status !== 200)
    throw new Error(`sign-in failed: ${res.status} ${JSON.stringify(res.body)}`);
  return agent;
}
