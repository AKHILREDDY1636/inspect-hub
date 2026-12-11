import { expect, it } from 'vitest';
import { diffAnswers } from './auditDiff.js';

it('records changed, added and removed fields with their old and new values', () => {
  const before = { roof_condition: 'fair', roof_age_years: 20, notes: 'Moss' };
  const after = { roof_condition: 'poor', roof_age_years: 20, gutters_clear: false };
  expect(diffAnswers(before, after)).toEqual({
    roof_condition: { old: 'fair', new: 'poor' },
    gutters_clear: { old: null, new: false },
    notes: { old: 'Moss', new: null },
  });
});

it('is empty when nothing changed, so the save can be skipped (EC-REP-4)', () => {
  expect(diffAnswers({ a: 1, b: true, c: 'x' }, { c: 'x', b: true, a: 1 })).toEqual({});
});

it('treats false and 0 as values, not as missing', () => {
  expect(diffAnswers({}, { occupied: false, storeys: 0 })).toEqual({
    occupied: { old: null, new: false },
    storeys: { old: null, new: 0 },
  });
});

it('handles a brand-new report', () => {
  expect(diffAnswers(undefined, { roof_condition: 'good' })).toEqual({
    roof_condition: { old: null, new: 'good' },
  });
});
