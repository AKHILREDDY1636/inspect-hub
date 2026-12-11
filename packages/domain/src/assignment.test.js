import { describe, expect, it } from 'vitest';
import { resolveAssignee } from './assignment.js';

const admin = { id: 'admin-1', role: 'admin' };
const reviewer = { id: 'reviewer-1', role: 'reviewer' };
const inspector = { id: 'inspector-1', role: 'inspector' };

describe('resolveAssignee', () => {
  it('assigns a reviewer to themselves when they send no assignee (T6)', () => {
    expect(resolveAssignee(reviewer, undefined)).toBe('reviewer-1');
  });

  it('refuses a reviewer who names an assignee, even themselves', () => {
    for (const id of ['reviewer-2', 'reviewer-1']) {
      expect(() => resolveAssignee(reviewer, id)).toThrow(
        expect.objectContaining({ code: 'FORBIDDEN' }),
      );
    }
  });

  it('takes the admin’s chosen reviewer, and requires one (T7, T8)', () => {
    expect(resolveAssignee(admin, 'reviewer-2')).toBe('reviewer-2');
    expect(() => resolveAssignee(admin, undefined)).toThrow(
      expect.objectContaining({ code: 'VALIDATION_FAILED' }),
    );
  });

  it('leaves other roles to the permission table', () => {
    expect(resolveAssignee(inspector, undefined)).toBeUndefined();
  });
});
