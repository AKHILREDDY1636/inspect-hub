import { describe, expect, it } from 'vitest';
import { propertyInspection } from '../fixtures/propertyInspection.js';
import { planImportUpload } from './importFile.js';
import { listFields, validateDefinition } from './templateDefinition.js';

const definition = validateDefinition(propertyInspection.definition).value;
const requiredColumns = [...listFields(definition)]
  .filter(([, field]) => field.required)
  .map(([key]) => key);
const goodHeaders = ['reference', ...requiredColumns];

const errorOf = (fn) => {
  try {
    fn();
  } catch (error) {
    return error;
  }
  throw new Error('expected an error');
};

describe('planImportUpload', () => {
  it('accepts a good file, normalising header names and the file name', () => {
    const plan = planImportUpload(definition, {
      fileName: ' december.csv ',
      headers: [' Reference ', ...requiredColumns.map((key) => key.toUpperCase())],
      rowCount: 10000,
    });
    expect(plan.fileName).toBe('december.csv');
    expect(plan.columns).toEqual(goodHeaders);
  });

  it('lists every header problem as INVALID_CSV_HEADER (EC-BLK-1)', () => {
    const error = errorOf(() =>
      planImportUpload(definition, {
        fileName: 'f.csv',
        headers: [...requiredColumns.slice(1), 'roof_colour', 'roof_notes', 'roof_notes'],
        rowCount: 1,
      }),
    );
    expect(error.code).toBe('INVALID_CSV_HEADER');
    expect(error.details.problems).toEqual(
      expect.arrayContaining([
        { column: 'roof_colour', code: 'unknown_column' },
        { column: 'roof_notes', code: 'duplicate_column' },
        { column: 'reference', code: 'missing_column' },
        { column: requiredColumns[0], code: 'missing_column' },
      ]),
    );
  });

  it('refuses a header with no data rows as INVALID_FILE (EC-BLK-2)', () => {
    const error = errorOf(() =>
      planImportUpload(definition, { fileName: 'f.csv', headers: goodHeaders, rowCount: 0 }),
    );
    expect(error.code).toBe('INVALID_FILE');
  });

  it('refuses more than 10,000 data rows as TOO_MANY_ROWS (EC-BLK-3)', () => {
    const error = errorOf(() =>
      planImportUpload(definition, { fileName: 'f.csv', headers: goodHeaders, rowCount: 10001 }),
    );
    expect(error).toMatchObject({ code: 'TOO_MANY_ROWS', details: { limit: 10000, found: 10001 } });
  });

  it('needs a file name', () => {
    const error = errorOf(() =>
      planImportUpload(definition, { fileName: '  ', headers: goodHeaders, rowCount: 1 }),
    );
    expect(error.code).toBe('VALIDATION_FAILED');
  });
});
