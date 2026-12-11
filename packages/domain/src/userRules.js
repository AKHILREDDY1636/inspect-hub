import { ROLES } from './constants.js';
import { ConflictError, ERROR_CODES, ValidationError } from './errors.js';

// Rules for changing users (docs/RULES.md §1, A-24). Whether the actor may manage users at all is
// the permission table's job ('user.changeRole', 'user.remove'); these rules apply after it.

function assertChangeable(actor, target) {
  // An admin can't demote or remove themselves, so every tenant keeps at least one admin.
  if (target.id === actor.id) {
    throw new ConflictError(
      ERROR_CODES.CANNOT_CHANGE_OWN_ACCOUNT,
      "You can't change your own role or remove yourself. Ask another admin.",
    );
  }
  if (!target.active) {
    throw new ConflictError(ERROR_CODES.USER_INACTIVE, 'This user has been removed.');
  }
}

/** → { changed: false } for the same role, or { changed: true, changes } for the audit entry. */
export function planRoleChange(actor, target, role) {
  if (!ROLES.includes(role)) {
    throw ValidationError.fields([
      { field: 'role', code: 'INVALID_OPTION', message: `Must be one of: ${ROLES.join(', ')}.` },
    ]);
  }
  assertChangeable(actor, target);
  if (target.role === role) return { changed: false };
  return { changed: true, changes: { role: { old: target.role, new: role } } };
}

/** Removing a user deactivates them (A-21). → { changes } for the audit entry. */
export function planRemoval(actor, target) {
  assertChangeable(actor, target);
  return { changes: { active: { old: true, new: false } } };
}

/** Emails are stored and compared in lower case, so sign-in ignores case (docs/DATA_MODEL.md §4). */
export function normalizeEmail(raw) {
  return raw.trim().toLowerCase();
}

/** Organisation codes are lower case (the CHECK on tenants.code); sign-in ignores case. */
export function normalizeOrganisationCode(raw) {
  return raw.trim().toLowerCase();
}
