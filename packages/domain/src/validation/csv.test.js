import { describe, expect, it } from 'vitest';
import { validateDefinition } from '../templateDefinition.js';
import { checkCsvHeader, coerceRow, coerceValue } from './csv.js';
import { validateAnswers } from './validateAnswers.js';

const { value: definition } = validateDefinition({
  sections: [
    {
      key: 'main',
      title: 'Main',
      fields: [
        {
          key: 'roof_condition',
          label: 'Roof condition',
          type: 'select',
          required: true,
          rules: { options: ['good', 'fair', 'poor'] },
        },
        { key: 'roof_age_years', label: 'Roof age', type: 'number', rules: { min: 0, max: 200 } },
        { key: 'inspected_on', label: 'Inspected on', type: 'date' },
        { key: 'gutters_clear', label: 'Gutters clear?', type: 'yesno', required: true },
        { key: 'notes', label: 'Notes', type: 'text' },
      ],
    },
  ],
});
const fields = Object.fromEntries(definition.sections[0].fields.map((f) => [f.key, f]));

describe('checkCsvHeader (EC-BLK-1)', () => {
  it('accepts the reference, every required column and some optional ones, in any case', () => {
    expect(checkCsvHeader(definition, [' Reference ', 'ROOF_CONDITION', 'gutters_clear'])).toEqual({
      ok: true,
      columns: ['reference', 'roof_condition', 'gutters_clear'],
    });
  });

  it('reports every header problem at once', () => {
    expect(checkCsvHeader(definition, ['roof_condition', 'roof_condition', 'colour'])).toEqual({
      ok: false,
      problems: [
        { column: 'roof_condition', code: 'duplicate_column' },
        { column: 'colour', code: 'unknown_column' },
        { column: 'reference', code: 'missing_column' },
        { column: 'gutters_clear', code: 'missing_column' },
      ],
    });
  });
});

describe('coerceValue: every conversion rule (docs/RULES.md §5)', () => {
  it.each([
    ['text', ' Moss, two cracked tiles ', 'Moss, two cracked tiles'],
    ['number', '25', 25],
    ['number', '-12', -12],
    ['number', '3.50', 3.5],
    ['inspected_on', '2026-11-02', '2026-11-02'],
    ['select', 'Good', 'good'],
    ['select', ' POOR ', 'poor'],
    ['yesno', 'yes', true],
    ['yesno', 'TRUE', true],
    ['yesno', '1', true],
    ['yesno', 'No', false],
    ['yesno', 'false', false],
    ['yesno', '0', false],
  ])('%s %o → %o', (type, cell, expected) => {
    const field = {
      text: fields.notes,
      number: fields.roof_age_years,
      inspected_on: fields.inspected_on,
      select: fields.roof_condition,
      yesno: fields.gutters_clear,
    }[type];
    expect(coerceValue(field, cell)).toEqual({ ok: true, value: expected });
  });

  it.each([undefined, null, '', '   '])('treats %o as no value', (cell) => {
    expect(coerceValue(fields.roof_age_years, cell)).toEqual({ ok: true, value: undefined });
  });

  it.each([
    ['roof_age_years', 'twenty', 'INVALID_NUMBER'],
    ['roof_age_years', '1,200', 'INVALID_NUMBER'],
    ['roof_age_years', '3,5', 'INVALID_NUMBER'],
    ['roof_age_years', '1e3', 'INVALID_NUMBER'],
    ['inspected_on', '02/11/2026', 'INVALID_DATE'],
    ['inspected_on', '45232', 'INVALID_DATE'],
    ['inspected_on', '2026-02-30', 'INVALID_DATE'],
    ['roof_condition', 'awful', 'INVALID_OPTION'],
    ['gutters_clear', 'y', 'INVALID_TYPE'],
  ])('%s %o → %s', (key, cell, code) => {
    expect(coerceValue(fields[key], cell)).toEqual({
      ok: false,
      code,
      message: expect.stringContaining(`Got "${cell}".`),
    });
  });
});

describe('coerceRow', () => {
  it('converts a valid row into answers ready to store', () => {
    const row = {
      reference: ' INS-0001 ',
      roof_condition: 'Poor',
      roof_age_years: '25',
      gutters_clear: 'no',
      notes: '',
    };
    expect(coerceRow(definition, row)).toEqual({
      ok: true,
      reference: 'INS-0001',
      answers: { roof_condition: 'poor', roof_age_years: 25, gutters_clear: false },
    });
  });

  it('reports the reference, conversion and validation problems together, in order', () => {
    const row = {
      reference: '  ',
      roof_condition: 'awful',
      roof_age_years: '250',
      gutters_clear: '',
    };
    expect(coerceRow(definition, row)).toEqual({
      ok: false,
      reference: '',
      errors: [
        expect.objectContaining({ field: 'reference', code: 'INVALID_REFERENCE' }),
        expect.objectContaining({ field: 'roof_condition', code: 'INVALID_OPTION' }),
        expect.objectContaining({ field: 'roof_age_years', code: 'ABOVE_MAX' }),
        expect.objectContaining({ field: 'gutters_clear', code: 'REQUIRED' }),
      ],
    });
  });

  it('rejects a reference over 100 characters', () => {
    const row = { reference: 'R'.repeat(101), roof_condition: 'good', gutters_clear: 'yes' };
    expect(coerceRow(definition, row).errors).toEqual([
      expect.objectContaining({ field: 'reference', code: 'INVALID_REFERENCE' }),
    ]);
  });

  it('stores exactly what the same answers sent through the form would (NFR-INT-6)', () => {
    const csvRow = {
      reference: 'INS-7',
      roof_condition: 'FAIR',
      roof_age_years: '40',
      inspected_on: '2026-01-15',
      gutters_clear: 'Yes',
      notes: '  Moss  ',
    };
    const formAnswers = {
      roof_condition: 'fair',
      roof_age_years: 40,
      inspected_on: '2026-01-15',
      gutters_clear: true,
      notes: 'Moss',
    };
    expect(coerceRow(definition, csvRow).answers).toEqual(
      validateAnswers(definition, formAnswers, 'submit').value,
    );
  });
});
