import { describe, expect, it } from 'vitest';
import { normalizeReason } from './reason.js';

describe('normalizeReason', () => {
  it('trims a reason', () => {
    expect(normalizeReason('  Photos missing.  ', 'required')).toBe('Photos missing.');
  });

  it.each([undefined, null, '', '   ', '\n\t'])(
    'treats %o as missing when a reason is required (EC-REP-3, EC-REV-7)',
    (raw) => {
      expect(() => normalizeReason(raw, 'required')).toThrow(
        expect.objectContaining({ name: 'ValidationError', code: 'REASON_REQUIRED' }),
      );
    },
  );

  it.each([undefined, '', '   '])('returns null for an empty optional reason (%o)', (raw) => {
    expect(normalizeReason(raw, 'optional')).toBeNull();
  });

  it('ignores whatever was sent when the transition takes no reason', () => {
    expect(normalizeReason('ignored', 'none')).toBeNull();
  });

  it('accepts 1,000 characters and rejects 1,001', () => {
    expect(normalizeReason('x'.repeat(1000), 'required')).toHaveLength(1000);
    expect(() => normalizeReason('x'.repeat(1001), 'required')).toThrow(
      expect.objectContaining({
        code: 'VALIDATION_FAILED',
        details: { fields: [expect.objectContaining({ field: 'reason', code: 'TOO_LONG' })] },
      }),
    );
  });

  it('rejects a reason that is not text', () => {
    expect(() => normalizeReason(42, 'required')).toThrow(
      expect.objectContaining({
        details: { fields: [expect.objectContaining({ field: 'reason', code: 'INVALID_TYPE' })] },
      }),
    );
  });
});
