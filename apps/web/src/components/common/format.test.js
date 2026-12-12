import { describe, expect, it } from 'vitest';
import { reportName } from './format.js';

describe('reportName', () => {
  it('uses the reference when the report has one', () => {
    expect(reportName({ id: '3f2a9c1e-0000-4000-8000-000000000000', reference: 'DEMO-001' })).toBe(
      'DEMO-001',
    );
  });

  it('falls back to "Report" and the start of the ID for a report made in the app', () => {
    expect(reportName({ id: '3f2a9c1e-0000-4000-8000-000000000000', reference: null })).toBe(
      'Report 3f2a9c',
    );
  });
});
