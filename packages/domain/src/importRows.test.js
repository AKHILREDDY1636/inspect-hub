import { describe, expect, it } from 'vitest';
import { propertyInspection, sampleAnswers } from '../fixtures/propertyInspection.js';
import { importNeedsProcessing, planImportRows } from './importRows.js';
import { validateDefinition } from './templateDefinition.js';

const definition = validateDefinition(propertyInspection.definition).value;
const answers = sampleAnswers();
const columns = ['reference', ...Object.keys(answers)];
const cellsFor = (reference, overrides = {}) =>
  columns.map((column) => {
    if (column === 'reference') return reference;
    const value = { ...answers, ...overrides }[column];
    if (typeof value === 'boolean') return value ? 'yes' : 'no';
    return value === undefined ? '' : String(value);
  });
const row = (rowNumber, cells) => ({ rowNumber, line: rowNumber + 1, cells });

describe('planImportRows', () => {
  it('turns a valid row into typed answers, as a form save would (NFR-INT-6)', () => {
    const [result] = planImportRows(definition, columns, [
      row(1, cellsFor(' INS-1 ', { roof_condition: 'POOR' })),
    ]);
    expect(result).toEqual({
      rowNumber: 1,
      reference: 'INS-1',
      ok: true,
      answers: { ...answers, roof_condition: 'poor' },
    });
  });

  it('fails a row with conversion and validation errors, keeping the rest (EC-BLK-4)', () => {
    const results = planImportRows(definition, columns, [
      row(1, cellsFor('INS-1', { roof_condition: 'awful' })),
      row(2, cellsFor('INS-2')),
    ]);
    expect(results[0]).toMatchObject({
      ok: false,
      errors: [expect.objectContaining({ field: 'roof_condition', code: 'INVALID_OPTION' })],
    });
    expect(results[1].ok).toBe(true);
  });

  it('fails a row with the wrong number of values as PARSE_ERROR, naming the line (EC-BLK-6)', () => {
    const [result, next] = planImportRows(definition, columns, [
      row(1, ['INS-1', 'only two']),
      row(2, cellsFor('INS-2')),
    ]);
    expect(result).toEqual({
      rowNumber: 1,
      reference: 'INS-1',
      ok: false,
      errors: [
        {
          field: null,
          code: 'PARSE_ERROR',
          message: `Line 2: expected ${columns.length} values, found 2.`,
        },
      ],
    });
    expect(next.ok).toBe(true);
  });

  it('keeps the first row with a reference and fails later ones (EC-BLK-7)', () => {
    const results = planImportRows(definition, columns, [
      row(1, cellsFor('INS-1', { roof_condition: 'bad' })),
      row(2, cellsFor('INS-1')),
      row(3, cellsFor('INS-2')),
      row(4, cellsFor(' INS-2')),
    ]);
    expect(results.map((result) => [result.ok, result.errors?.[0].code])).toEqual([
      [false, 'INVALID_OPTION'],
      [false, 'DUPLICATE_REFERENCE'],
      [true, undefined],
      [false, 'DUPLICATE_REFERENCE'],
    ]);
  });

  it('fails a row without a reference, without counting it as a duplicate', () => {
    const results = planImportRows(definition, columns, [
      row(1, cellsFor('')),
      row(2, cellsFor('')),
    ]);
    expect(results.map((result) => result.errors[0].code)).toEqual([
      'INVALID_REFERENCE',
      'INVALID_REFERENCE',
    ]);
  });
});

describe('importNeedsProcessing', () => {
  it('processes queued and running imports, never finished ones', () => {
    expect(['queued', 'running', 'completed', 'failed'].map(importNeedsProcessing)).toEqual([
      true,
      true,
      false,
      false,
    ]);
  });
});
