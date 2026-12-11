import { describe, expect, it } from 'vitest';
import { resolveAuditWindow } from './auditFilters.js';

const fieldsOf = (fn) => {
  try {
    fn();
  } catch (error) {
    return [error.code, error.details.fields.map(({ field, code }) => [field, code])];
  }
  throw new Error('expected an error');
};

describe('resolveAuditWindow (FR-AUD-7)', () => {
  it('defaults to the last 30 days, today included', () => {
    expect(resolveAuditWindow({}, '2026-12-12')).toEqual({
      start: '2026-11-13T00:00:00.000Z',
      before: '2026-12-13T00:00:00.000Z',
    });
  });

  it('takes inclusive dates, and fills in the missing end', () => {
    expect(resolveAuditWindow({ from: '2026-01-01', to: '2026-01-31' }, '2026-12-12')).toEqual({
      start: '2026-01-01T00:00:00.000Z',
      before: '2026-02-01T00:00:00.000Z',
    });
    expect(resolveAuditWindow({ from: '2026-12-01' }, '2026-12-12').before).toBe(
      '2026-12-13T00:00:00.000Z',
    );
    expect(resolveAuditWindow({ to: '2026-06-30' }, '2026-12-12').start).toBe(
      '2026-06-01T00:00:00.000Z',
    );
  });

  it('allows 366 days apart and refuses 367', () => {
    expect(() =>
      resolveAuditWindow({ from: '2025-01-01', to: '2026-01-02' }, '2026-12-12'),
    ).not.toThrow();
    expect(
      fieldsOf(() => resolveAuditWindow({ from: '2025-01-01', to: '2026-01-03' }, '2026-12-12')),
    ).toEqual(['INVALID_FILTER', [['from', 'BELOW_MIN']]]);
  });

  it('refuses "from" after "to", and dates that aren’t dates', () => {
    expect(
      fieldsOf(() => resolveAuditWindow({ from: '2026-12-02', to: '2026-12-01' }, '2026-12-12')),
    ).toEqual(['INVALID_FILTER', [['to', 'BELOW_MIN']]]);
    expect(
      fieldsOf(() => resolveAuditWindow({ from: '2026-02-30', to: 'soon' }, '2026-12-12')),
    ).toEqual([
      'INVALID_FILTER',
      [
        ['from', 'INVALID_DATE'],
        ['to', 'INVALID_DATE'],
      ],
    ]);
  });
});
