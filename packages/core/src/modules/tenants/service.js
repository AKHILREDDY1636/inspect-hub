import { randomUUID } from 'node:crypto';
import { validateNewUser } from '@inspecthub/domain';
import { recordAudit } from '../../audit/record.js';
import { withTenant } from '../../db/withTenant.js';
import { hashPassword } from '../auth/password.js';
import * as usersRepo from '../users/repo.js';
import * as repo from './repo.js';

/**
 * Creates a tenant and its first admin (A-24), in one transaction scoped to the new tenant. Only
 * the seed calls it, connected as the owner: the app role may only read `tenants`. The admin's
 * user.added entry has no actor, because the system created them.
 * → { tenant: { id, code, name }, admin: { id, … } }
 */
export async function provision({ knex }, { code, name, admin }) {
  const input = validateNewUser({ ...admin, role: 'admin' });
  const passwordHash = await hashPassword(input.temporaryPassword);
  const tenantId = randomUUID();
  return withTenant(knex, { tenantId }, async (ctx) => {
    const tenant = await repo.insert(ctx, { code, name });
    const user = await usersRepo.insert(ctx, {
      email: input.email,
      displayName: input.displayName,
      role: input.role,
      passwordHash,
    });
    await recordAudit(ctx, {
      entityType: 'user',
      entityId: user.id,
      action: 'user.added',
      changes: {
        email: { old: null, new: input.email },
        display_name: { old: null, new: input.displayName },
        role: { old: null, new: input.role },
      },
    });
    return { tenant, admin: user };
  });
}
