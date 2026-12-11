import { daysBefore, daysBetween, isIsoDate, startOfNextDay } from './dates.js';
import { ERROR_CODES, ValidationError } from './errors.js';

// The admin's tenant-wide audit log always reads a bounded time window (docs/API.md §9), so every
// query is a range scan on the (tenant_id, created_at, seq) index.
export const AUDIT_WINDOW = Object.freeze({ DEFAULT_DAYS: 30, MAX_DAYS: 366 });

/**
 * The window for the audit log, from inclusive YYYY-MM-DD dates. Without `from`, it starts
 * DEFAULT_DAYS before `to` counting `to`; without `to`, it ends `today`. At most MAX_DAYS apart.
 * @param today the server's date, YYYY-MM-DD in UTC, so this stays a pure function
 * @returns { start, before }: ISO timestamps, start inclusive, before exclusive
 * Throws INVALID_FILTER listing every problem.
 */
export function resolveAuditWindow({ from, to }, today) {
  const problems = [];
  for (const [name, value] of [
    ['from', from],
    ['to', to],
  ]) {
    if (value !== undefined && !isIsoDate(value)) {
      problems.push({
        field: name,
        code: 'INVALID_DATE',
        message: 'Must be a real date written YYYY-MM-DD.',
      });
    }
  }
  if (problems.length === 0) {
    const end = to ?? today;
    const start = from ?? daysBefore(end, AUDIT_WINDOW.DEFAULT_DAYS - 1);
    if (start > end) {
      problems.push({ field: 'to', code: 'BELOW_MIN', message: 'Must be on or after from.' });
    } else if (daysBetween(start, end) > AUDIT_WINDOW.MAX_DAYS) {
      problems.push({
        field: 'from',
        code: 'BELOW_MIN',
        message: `The window can be at most ${AUDIT_WINDOW.MAX_DAYS} days.`,
      });
    } else {
      return { start: `${start}T00:00:00.000Z`, before: startOfNextDay(end) };
    }
  }
  throw new ValidationError(ERROR_CODES.INVALID_FILTER, 'Some filters are not valid.', {
    fields: problems,
  });
}
