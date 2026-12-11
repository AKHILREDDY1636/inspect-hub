import { describe, expect, it } from 'vitest';
import {
  normalizeEmail,
  normalizeOrganisationCode,
  planRemoval,
  planRoleChange,
  validateNewUser,
} from './userRules.js';

const admin = { id: 'admin-1', role: 'admin', active: true };
const reviewer = { id: 'reviewer-1', role: 'reviewer', active: true };
const removed = { id: 'reviewer-2', role: 'reviewer', active: false };

describe('planRoleChange', () => {
  it('records the old and new role', () => {
    expect(planRoleChange(admin, reviewer, 'admin')).toEqual({
      changed: true,
      changes: { role: { old: 'reviewer', new: 'admin' } },
    });
  });

  it('changes nothing when the user already has the role', () => {
    expect(planRoleChange(admin, reviewer, 'reviewer')).toEqual({ changed: false });
  });

  it("refuses an admin's own account (A-24, EC-USR-3)", () => {
    expect(() => planRoleChange(admin, admin, 'inspector')).toThrow(
      expect.objectContaining({ name: 'ConflictError', code: 'CANNOT_CHANGE_OWN_ACCOUNT' }),
    );
  });

  it('refuses a removed user', () => {
    expect(() => planRoleChange(admin, removed, 'admin')).toThrow(
      expect.objectContaining({ code: 'USER_INACTIVE' }),
    );
  });

  it('rejects an unknown role', () => {
    expect(() => planRoleChange(admin, reviewer, 'owner')).toThrow(
      expect.objectContaining({
        code: 'VALIDATION_FAILED',
        details: { fields: [expect.objectContaining({ field: 'role', code: 'INVALID_OPTION' })] },
      }),
    );
  });
});

describe('planRemoval', () => {
  it('deactivates the user', () => {
    expect(planRemoval(admin, reviewer)).toEqual({
      changes: { active: { old: true, new: false } },
    });
  });

  it("refuses the admin's own account (A-24, EC-USR-3)", () => {
    expect(() => planRemoval(admin, admin)).toThrow(
      expect.objectContaining({ code: 'CANNOT_CHANGE_OWN_ACCOUNT' }),
    );
  });

  it('refuses a user who is already removed', () => {
    expect(() => planRemoval(admin, removed)).toThrow(
      expect.objectContaining({ code: 'USER_INACTIVE' }),
    );
  });
});

describe('sign-in normalisation', () => {
  it('ignores case and surrounding spaces in emails and organisation codes (A-20)', () => {
    expect(normalizeEmail('  Ana@Acme.TEST ')).toBe('ana@acme.test');
    expect(normalizeOrganisationCode(' ACME ')).toBe('acme');
  });
});

describe('validateNewUser', () => {
  const valid = {
    email: ' Rui@Example.TEST ',
    displayName: ' Rui Reviewer ',
    role: 'reviewer',
    temporaryPassword: 'twelve chars',
  };

  it('normalises the email to lower case and trims the name', () => {
    expect(validateNewUser(valid)).toEqual({
      email: 'rui@example.test',
      displayName: 'Rui Reviewer',
      role: 'reviewer',
      temporaryPassword: 'twelve chars',
    });
  });

  it('needs a temporary password of at least 12 characters (A-23)', () => {
    expect(() => validateNewUser({ ...valid, temporaryPassword: 'eleven char' })).toThrow(
      expect.objectContaining({
        code: 'VALIDATION_FAILED',
        details: {
          fields: [
            {
              field: 'temporaryPassword',
              code: 'BELOW_MIN',
              message: 'Must be at least 12 characters.',
            },
          ],
        },
      }),
    );
  });

  it('lists every problem at once', () => {
    let error;
    try {
      validateNewUser({ email: 'not-an-email', displayName: '  ', role: 'owner' });
    } catch (caught) {
      error = caught;
    }
    expect(error.details.fields.map(({ field, code }) => [field, code])).toEqual([
      ['email', 'INVALID_TYPE'],
      ['displayName', 'REQUIRED'],
      ['role', 'INVALID_OPTION'],
      ['temporaryPassword', 'REQUIRED'],
    ]);
  });
});
