import { LIMITS } from './constants.js';
import { ERROR_CODES, ValidationError } from './errors.js';

/**
 * Applies a transition's reason rule (docs/RULES.md §2) to what the user typed.
 *   'none'     → null, whatever was sent
 *   'optional' → the trimmed reason, or null if empty
 *   'required' → the trimmed reason; empty or whitespace-only throws REASON_REQUIRED
 * Over 1,000 characters is a VALIDATION_FAILED error on the `reason` field.
 */
export function normalizeReason(raw, requirement) {
  if (requirement === 'none') return null;

  if (raw !== undefined && raw !== null && typeof raw !== 'string') {
    throw ValidationError.fields([
      { field: 'reason', code: 'INVALID_TYPE', message: 'The reason must be text.' },
    ]);
  }
  const reason = (raw ?? '').trim();

  if (reason === '') {
    if (requirement === 'required') {
      throw new ValidationError(ERROR_CODES.REASON_REQUIRED, 'A reason is required.');
    }
    return null;
  }
  if (reason.length > LIMITS.REASON_MAX_LENGTH) {
    throw ValidationError.fields([
      {
        field: 'reason',
        code: 'TOO_LONG',
        message: `The reason must be at most ${LIMITS.REASON_MAX_LENGTH} characters.`,
      },
    ]);
  }
  return reason;
}
