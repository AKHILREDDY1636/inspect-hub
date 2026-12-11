import { ERROR_CODES, ForbiddenError, ValidationError } from './errors.js';

/**
 * Who an assignment is for (docs/API.md §6, T6 to T8). A reviewer assigns a report only to
 * themselves and sends no assignee; sending one, even their own ID, is FORBIDDEN. An admin must
 * name the reviewer. Other roles are refused by the permission table afterwards.
 * → the assignee's user ID
 */
export function resolveAssignee(actor, requestedId) {
  if (actor.role === 'reviewer') {
    if (requestedId !== undefined) {
      throw new ForbiddenError('A reviewer can only assign a report to themselves.');
    }
    return actor.id;
  }
  if (actor.role === 'admin' && requestedId === undefined) {
    throw ValidationError.fields([
      { field: 'assigneeId', code: 'REQUIRED', message: 'Choose the reviewer to assign.' },
    ]);
  }
  return requestedId;
}

/** The error for an admin's assignee who isn't an active reviewer in the tenant (EC-REV-4). */
export function invalidAssignee() {
  return new ValidationError(
    ERROR_CODES.INVALID_REFERENCE,
    'Reports can only be assigned to an active reviewer.',
    { field: 'assigneeId' },
  );
}
