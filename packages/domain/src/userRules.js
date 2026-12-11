import { z } from 'zod';
import { LIMITS, ROLES } from './constants.js';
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

const text = (field) => z.string({ error: `${field} must be text.` }).trim();

const newUserSchema = z.object({
  email: text('Email')
    .toLowerCase()
    .max(LIMITS.EMAIL_MAX_LENGTH, `Must be at most ${LIMITS.EMAIL_MAX_LENGTH} characters.`)
    .regex(/^[^\s@]+@[^\s@]+$/, 'Must be an email address.'),
  displayName: text('Name')
    .min(1, 'Name is required.')
    .max(
      LIMITS.DISPLAY_NAME_MAX_LENGTH,
      `Must be at most ${LIMITS.DISPLAY_NAME_MAX_LENGTH} characters.`,
    ),
  role: z.enum(ROLES, { error: `Must be one of: ${ROLES.join(', ')}.` }),
  temporaryPassword: z
    .string({ error: 'Password must be text.' })
    .min(LIMITS.PASSWORD_MIN_LENGTH, `Must be at least ${LIMITS.PASSWORD_MIN_LENGTH} characters.`)
    .max(LIMITS.PASSWORD_MAX_LENGTH, `Must be at most ${LIMITS.PASSWORD_MAX_LENGTH} characters.`),
});

function newUserCode(issue) {
  if (issue.code === 'invalid_type') return issue.input === undefined ? 'REQUIRED' : 'INVALID_TYPE';
  if (issue.code === 'too_small') return issue.path[0] === 'displayName' ? 'REQUIRED' : 'BELOW_MIN';
  if (issue.code === 'too_big') return 'TOO_LONG';
  if (issue.code === 'invalid_value') return 'INVALID_OPTION';
  return 'INVALID_TYPE';
}

/**
 * Checks an admin's new user (FR-USR-4, A-23): an email (stored in lower case), a name, a role and
 * a temporary password of at least 12 characters. Lists every problem at once.
 * → { email, displayName, role, temporaryPassword }, normalised
 */
export function validateNewUser(input) {
  const parsed = newUserSchema.safeParse(input, { reportInput: true });
  if (parsed.success) return parsed.data;
  throw ValidationError.fields(
    parsed.error.issues.map((issue) => ({
      field: issue.path.join('.'),
      code: newUserCode(issue),
      message: issue.message,
    })),
  );
}
