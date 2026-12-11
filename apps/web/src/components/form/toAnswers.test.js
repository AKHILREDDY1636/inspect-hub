import { validateAnswers, validateDefinition } from '@inspecthub/domain';
import { describe, expect, it } from 'vitest';
import { fromAnswers, toAnswers } from './toAnswers.js';

const definition = validateDefinition({
  sections: [
    {
      key: 'main',
      title: 'Main',
      fields: [
        { key: 'notes', label: 'Notes', type: 'text' },
        { key: 'storeys', label: 'Storeys', type: 'number', rules: { min: 1 } },
        { key: 'inspected_on', label: 'Inspected on', type: 'date' },
        {
          key: 'condition',
          label: 'Condition',
          type: 'select',
          rules: { options: ['good', 'poor'] },
        },
        { key: 'occupied', label: 'Occupied?', type: 'yesno' },
      ],
    },
  ],
}).value;

describe('toAnswers', () => {
  it('turns form text into typed answers', () => {
    expect(
      toAnswers(definition, {
        notes: '  Two cracked tiles  ',
        storeys: ' 3 ',
        inspected_on: '2026-12-01',
        condition: 'poor',
        occupied: 'no',
      }),
    ).toEqual({
      notes: 'Two cracked tiles',
      storeys: 3,
      inspected_on: '2026-12-01',
      condition: 'poor',
      occupied: false,
    });
  });

  it('leaves out empty and whitespace-only fields: no value', () => {
    expect(toAnswers(definition, { notes: '   ', storeys: '', occupied: '' })).toEqual({});
  });

  it('keeps a number field’s text when it isn’t a number, so validation names the problem', () => {
    const answers = toAnswers(definition, { storeys: 'two' });
    expect(answers).toEqual({ storeys: 'two' });
    expect(validateAnswers(definition, answers, 'draft').errors).toEqual([
      expect.objectContaining({ field: 'storeys', code: 'INVALID_TYPE' }),
    ]);
  });

  it.each(['1,000', '1e3', '0x10', '3.'])('treats %s as text, as the CSV import does', (text) => {
    expect(toAnswers(definition, { storeys: text })).toEqual({ storeys: text });
  });

  it('accepts negative and decimal numbers', () => {
    expect(toAnswers(definition, { storeys: '-2.5' })).toEqual({ storeys: -2.5 });
  });
});

describe('fromAnswers', () => {
  it('turns stored answers into form text, every field present', () => {
    expect(fromAnswers(definition, { storeys: 3, occupied: true, condition: 'good' })).toEqual({
      notes: '',
      storeys: '3',
      inspected_on: '',
      condition: 'good',
      occupied: 'yes',
    });
  });

  it('round-trips with toAnswers', () => {
    const answers = { notes: 'Fine', storeys: 2, occupied: false, condition: 'poor' };
    expect(toAnswers(definition, fromAnswers(definition, answers))).toEqual(answers);
  });
});
