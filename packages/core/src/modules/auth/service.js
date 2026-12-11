import {
  AuthenticationError,
  ERROR_CODES,
  normalizeEmail,
  normalizeOrganisationCode,
} from '@inspecthub/domain';
import { withTenant } from '../../db/withTenant.js';
import { verifyPassword } from './password.js';
import * as repo from './repo.js';

const invalidCredentials = () =>
  new AuthenticationError(
    ERROR_CODES.INVALID_CREDENTIALS,
    'The organisation, email or password is not right.',
  );

/**
 * Signs in with organisation code, email and password (A-20). Every failure (unknown
 * organisation, unknown email, wrong password, removed user) throws the same error after the same
 * password check, so neither the answer nor its timing says which part was wrong (EC-USR-5).
 * → { user, tenant }
 */
export async function login({ knex }, { organisation, email, password, requestId }) {
  const tenant = await repo.findTenantByCode(knex, normalizeOrganisationCode(organisation));
  const user = tenant
    ? await withTenant(knex, { tenantId: tenant.id, requestId }, (ctx) =>
        repo.findUserByEmail(ctx, normalizeEmail(email)),
      )
    : undefined;

  const passwordMatches = await verifyPassword(user?.passwordHash ?? null, password);
  if (!user || !user.active || !passwordMatches) throw invalidCredentials();

  const safeUser = { ...user };
  delete safeUser.passwordHash;
  return { user: safeUser, tenant };
}

/**
 * Re-reads the signed-in user for one request (A-22): the role always comes from this row, never
 * from the session. → { actor, user, tenant }, or null when the user is gone or removed.
 * `actor` = { id, tenantId, role, requestId } is what every other service receives.
 */
export async function loadActor({ knex }, { tenantId, userId, requestId }) {
  const found = await withTenant(knex, { tenantId, requestId }, (ctx) =>
    repo.findActiveUserWithTenant(ctx, userId),
  );
  if (!found) return null;
  const actor = Object.freeze({ id: found.user.id, tenantId, role: found.user.role, requestId });
  return { actor, ...found };
}
