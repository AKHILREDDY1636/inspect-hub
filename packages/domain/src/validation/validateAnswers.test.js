import { describe, expect, it } from 'vitest';
import { propertyInspection } from '../../fixtures/propertyInspection.js';
import { listFields, validateDefinition } from '../templateDefinition.js';
import { validateAnswers } from './validateAnswers.js';

const definitionOf = (raw) => {
  const result = validateDefinition(raw);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.value;
};

const definition = definitionOf({
  sections: [
    {
      key: 'main',
      title: 'Main',
      fields: [
        { key: 'notes', label: 'Notes', type: 'text', rules: { maxLength: 10 } },
        { key: 'age', label: 'Age', type: 'number', required: true, rules: { min: 0, max: 120 } },
        {
          key: 'visited_on',
          label: 'Visited on',
          type: 'date',
          rules: { min: '2020-01-01', max: '2030-12-31' },
        },
        {
          key: 'condition',
          label: 'Condition',
          type: 'select',
          required: true,
          rules: { options: ['good', 'fair', 'poor'] },
        },
        { key: 'occupied', label: 'Occupied?', type: 'yesno', required: true },
      ],
    },
  ],
});

const complete = {
  notes: 'Fine',
  age: 30,
  visited_on: '2026-12-11',
  condition: 'poor',
  occupied: false,
};
const errorsOf = (answers, mode) => validateAnswers(definition, answers, mode).errors;
const codes = (answers, mode) =>
  Object.fromEntries(errorsOf(answers, mode).map((e) => [e.field, e.code]));

describe('valid answers', () => {
  it.each(['draft', 'submit'])('pass in %s mode', (mode) => {
    expect(validateAnswers(definition, complete, mode)).toEqual({ ok: true, value: complete });
  });

  it('are normalised to the stored JSON shape', () => {
    const result = validateAnswers(
      definition,
      { notes: '  Fine  ', condition: 'POOR', age: 30, occupied: true, visited_on: null },
      'submit',
    );
    expect(result).toEqual({
      ok: true,
      value: { notes: 'Fine', condition: 'poor', age: 30, occupied: true },
    });
  });

  it('drop text that is empty after trimming, and null values', () => {
    expect(validateAnswers(definition, { notes: '   ', age: null }, 'draft')).toEqual({
      ok: true,
      value: {},
    });
  });
});

describe('draft mode (EC-REP-7)', () => {
  it('lets a draft be incomplete', () => {
    expect(validateAnswers(definition, {}, 'draft')).toEqual({ ok: true, value: {} });
  });

  it('never lets a draft be wrong', () => {
    expect(codes({ age: 'abc', notes: 'x'.repeat(11), condition: 'awful' }, 'draft')).toEqual({
      notes: 'TOO_LONG',
      age: 'INVALID_TYPE',
      condition: 'INVALID_OPTION',
    });
  });
});

describe('submit mode', () => {
  it('lists every failing field at once, in template order (EC-REP-8)', () => {
    expect(errorsOf({ notes: 'x'.repeat(11) }, 'submit')).toEqual([
      { field: 'notes', code: 'TOO_LONG', message: 'Must be at most 10 characters.' },
      { field: 'age', code: 'REQUIRED', message: 'Age is required.' },
      { field: 'condition', code: 'REQUIRED', message: 'Condition is required.' },
      { field: 'occupied', code: 'REQUIRED', message: 'Occupied? is required.' },
    ]);
  });

  it('fails a submitted report whose required value is cleared (EC-REP-5)', () => {
    expect(codes({ ...complete, condition: null }, 'submit')).toEqual({ condition: 'REQUIRED' });
  });

  it('reports the field-level error rather than REQUIRED for a wrong required value', () => {
    expect(codes({ ...complete, age: '30' }, 'submit')).toEqual({ age: 'INVALID_TYPE' });
  });

  it('lists every required field of the 60-field template', () => {
    const fixture = definitionOf(propertyInspection.definition);
    const required = [...listFields(fixture).values()].filter((field) => field.required);
    expect(validateAnswers(fixture, {}, 'submit').errors).toHaveLength(required.length);
  });
});

describe('each rule', () => {
  it.each([
    ['text that is too long', { notes: 'x'.repeat(11) }, 'notes', 'TOO_LONG'],
    ['a number as a string', { age: '30' }, 'age', 'INVALID_TYPE'],
    ['a number below min', { age: -1 }, 'age', 'BELOW_MIN'],
    ['a number above max', { age: 121 }, 'age', 'ABOVE_MAX'],
    ['a date that does not exist', { visited_on: '2026-02-30' }, 'visited_on', 'INVALID_DATE'],
    ['a date in another format', { visited_on: '11/12/2026' }, 'visited_on', 'INVALID_DATE'],
    ['a date before min', { visited_on: '2019-12-31' }, 'visited_on', 'BELOW_MIN'],
    ['a date after max', { visited_on: '2031-01-01' }, 'visited_on', 'ABOVE_MAX'],
    ['an option that is not listed', { condition: 'awful' }, 'condition', 'INVALID_OPTION'],
    ['yes/no as a string', { occupied: 'yes' }, 'occupied', 'INVALID_TYPE'],
    ['text as a number', { notes: 42 }, 'notes', 'INVALID_TYPE'],
  ])('%s', (_, answers, field, code) => {
    expect(codes(answers, 'draft')).toEqual({ [field]: code });
  });

  it('accepts the boundaries themselves', () => {
    const answers = { age: 0, visited_on: '2030-12-31', notes: 'x'.repeat(10) };
    expect(validateAnswers(definition, answers, 'draft').ok).toBe(true);
  });
});

describe('the shape of the answers', () => {
  it('rejects a key that is not a field, even when its value is empty (EC-REP-12)', () => {
    expect(errorsOf({ roof: 'poor', extra: null }, 'draft')).toEqual([
      { field: 'roof', code: 'UNKNOWN_FIELD', message: '"roof" is not a field of this template.' },
      {
        field: 'extra',
        code: 'UNKNOWN_FIELD',
        message: '"extra" is not a field of this template.',
      },
    ]);
  });

  it.each([null, [], 'answers', 42])('rejects %o instead of an object', (answers) => {
    expect(errorsOf(answers, 'draft')).toEqual([
      expect.objectContaining({ field: null, code: 'INVALID_TYPE' }),
    ]);
  });

  it('rejects an unknown mode', () => {
    expect(() => validateAnswers(definition, {}, 'final')).toThrow(/Unknown validation mode/);
  });
});
