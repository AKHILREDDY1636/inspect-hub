import { describe, expect, it } from 'vitest';
import {
  propertyInspection,
  propertyInspectionV2Definition,
} from '../fixtures/propertyInspection.js';
import { isIsoDate } from './dates.js';
import {
  assertValidDefinition,
  listFields,
  validateDefinition,
  validateNewTemplate,
} from './templateDefinition.js';

const field = (key, extra = {}) => ({ key, label: key, type: 'text', ...extra });
const oneSection = (...fields) => ({ sections: [{ key: 'main', title: 'Main', fields }] });

describe('the 60-field demo template', () => {
  const result = validateDefinition(propertyInspection.definition);

  it('is valid, with 60 fields of every type (FR-TPL-2, FR-TPL-3)', () => {
    expect(result.ok).toBe(true);
    const fields = listFields(result.value);
    expect(fields.size).toBe(60);
    expect(new Set([...fields.values()].map((f) => f.type))).toEqual(
      new Set(['text', 'number', 'date', 'select', 'yesno']),
    );
  });

  it('gets the defaults: required false, and a 2,000-character text limit', () => {
    const fields = listFields(result.value);
    expect(fields.get('trees_near_building').required).toBe(false);
    expect(fields.get('access_notes').rules).toEqual({ maxLength: 2000 });
    expect(fields.get('site_notes').rules).toEqual({ maxLength: 5000 });
  });
});

describe('a definition with many problems (EC-TPL-1)', () => {
  const definition = {
    sections: [
      {
        key: 'main',
        title: 'Main',
        fields: [
          field('roof_condition', { type: 'select', rules: { options: ['Good', 'good'] } }),
          field('roof_condition'),
          field('reference'),
          field('Bad Key'),
          field('kind', { type: 'checkbox' }),
          field('age', { type: 'number', rules: { min: 10, max: 1 } }),
          field('visited_on', { type: 'date', rules: { min: '2026-02-30' } }),
          field('notes', { rules: { maxlength: 100 } }),
          field('summary', { rules: { maxLength: 6000 } }),
          field('choice', { type: 'select' }),
        ],
      },
      { key: 'main', title: 'Main again', fields: [field('other')] },
    ],
    extra: true,
  };
  const result = validateDefinition(definition);
  const found = (code, path) =>
    result.errors.some((error) => error.code === code && error.path === path);

  it('is invalid', () => {
    expect(result.ok).toBe(false);
  });

  it.each([
    ['UNKNOWN_PROPERTY', 'extra', 'an unknown top-level property'],
    ['DUPLICATE_OPTION', 'sections.0.fields.0.rules.options.1', 'options repeating ignoring case'],
    ['DUPLICATE_KEY', 'sections.0.fields.1.key', 'a repeated field key'],
    ['RESERVED_KEY', 'sections.0.fields.2.key', 'the reserved "reference" key'],
    ['INVALID_VALUE', 'sections.0.fields.3.key', 'a key that breaks the pattern'],
    ['INVALID_VALUE', 'sections.0.fields.4.type', 'an unknown field type'],
    ['MIN_GREATER_THAN_MAX', 'sections.0.fields.5.rules', 'min greater than max'],
    ['INVALID_VALUE', 'sections.0.fields.6.rules.min', 'a date that does not exist'],
    ['UNKNOWN_PROPERTY', 'sections.0.fields.7.rules.maxlength', 'a misspelled rule'],
    ['INVALID_VALUE', 'sections.0.fields.8.rules.maxLength', 'maxLength over 5,000'],
    ['INVALID_VALUE', 'sections.0.fields.9.rules', 'a select with no options'],
    ['DUPLICATE_KEY', 'sections.1.key', 'a repeated section key'],
  ])('reports %s at %s: %s', (code, path) => {
    expect(found(code, path), JSON.stringify(result.errors, null, 2)).toBe(true);
  });
});

describe('limits', () => {
  it('accepts 150 fields and rejects 151', () => {
    const fields = (n) => Array.from({ length: n }, (_, i) => field(`field_${i}`));
    expect(validateDefinition(oneSection(...fields(150))).ok).toBe(true);
    expect(validateDefinition(oneSection(...fields(151))).errors).toContainEqual(
      expect.objectContaining({ code: 'TOO_MANY_FIELDS', path: 'sections' }),
    );
  });

  it('needs at least one section, and at least one field per section', () => {
    expect(validateDefinition({ sections: [] }).ok).toBe(false);
    expect(validateDefinition(oneSection()).ok).toBe(false);
  });

  it('accepts a yes/no field with no rules, and rejects rules on it', () => {
    expect(validateDefinition(oneSection(field('ok', { type: 'yesno' }))).ok).toBe(true);
    expect(
      validateDefinition(oneSection(field('ok', { type: 'yesno', rules: { min: 1 } }))).errors,
    ).toContainEqual(expect.objectContaining({ code: 'UNKNOWN_PROPERTY' }));
  });
});

describe('isIsoDate', () => {
  it.each([
    ['2026-12-11', true],
    ['2024-02-29', true],
    ['2026-02-29', false],
    ['2026-02-30', false],
    ['2026-13-01', false],
    ['11/12/2026', false],
    ['2026-1-5', false],
    [20261211, false],
  ])('%o → %s', (value, expected) => {
    expect(isIsoDate(value)).toBe(expected);
  });
});

describe('validateNewTemplate', () => {
  it('accepts the demo template and applies the definition defaults', () => {
    const result = validateNewTemplate(propertyInspection);
    expect(result.key).toBe('property_inspection');
    expect(result.name).toBe('Property inspection');
    expect(listFields(result.definition).get('access_notes').rules.maxLength).toBe(2000);
  });

  it('lists key, name and definition problems together, under "definition." (EC-TPL-1)', () => {
    let error;
    try {
      validateNewTemplate({ key: 'Bad Key', name: ' ', definition: { sections: [] } });
    } catch (caught) {
      error = caught;
    }
    expect(error.code).toBe('VALIDATION_FAILED');
    const fields = error.details.fields.map((problem) => problem.field);
    expect(fields.slice(0, 2)).toEqual(['key', 'name']);
    expect(fields.slice(2).every((field) => field.startsWith('definition'))).toBe(true);
    expect(fields.length).toBeGreaterThan(2);
  });
});

describe('assertValidDefinition', () => {
  it('returns the v2 demo definition, which adds one field to v1', () => {
    const v2 = assertValidDefinition(propertyInspectionV2Definition);
    expect(listFields(v2).size).toBe(61);
    expect(listFields(v2).get('solar_panels')).toMatchObject({ type: 'yesno', required: false });
  });

  it('throws VALIDATION_FAILED listing every problem (EC-TPL-1)', () => {
    expect(() => assertValidDefinition({ sections: 'none' })).toThrow(
      expect.objectContaining({
        code: 'VALIDATION_FAILED',
        details: { fields: [expect.objectContaining({ field: 'definition.sections' })] },
      }),
    );
  });
});
