import { randomUUID } from 'node:crypto';
import { templates } from '@inspecthub/core';
import { propertyInspectionV2Definition } from '@inspecthub/domain/fixtures';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CSRF, createTestApp } from './helpers.js';
import {
  completeAnswers,
  createDraft,
  createSubmitted,
  createTemplate,
  createTestTenant,
  createUser,
  signIn,
} from './factories.js';

const harness = createTestApp();
const { app, knex } = harness;

let tenant;
let template;
let changing;
let foreignTemplate;
const agents = {};
const reports = {};

const ids = (res) => res.body.items.map((item) => item.id);
const queue = (query) => agents.reviewer.get('/api/review-queue').query(query);

beforeAll(async () => {
  tenant = await createTestTenant();
  const admin = await createUser(knex, tenant.id, { role: 'admin' });
  const actor = { id: admin.id, tenantId: tenant.id, role: 'admin', requestId: null };
  agents.inspector = await signIn(
    app,
    tenant,
    await createUser(knex, tenant.id, { role: 'inspector' }),
  );
  agents.reviewer = await signIn(
    app,
    tenant,
    await createUser(knex, tenant.id, { role: 'reviewer' }),
  );
  agents.admin = await signIn(app, tenant, admin);

  // The demo template: reports on v1, then v2 (which adds solar_panels).
  template = await createTemplate(knex, tenant.id, admin);
  reports.poorV1 = await createSubmitted(agents.inspector, template.id, {
    ...completeAnswers(),
    roof_condition: 'poor',
    roof_age_years: 25,
  });
  reports.goodV1 = await createSubmitted(agents.inspector, template.id);
  reports.poorDraft = await createDraft(agents.inspector, template.id);
  await agents.inspector
    .put(`/api/reports/${reports.poorDraft.id}/answers`)
    .set(CSRF)
    .send({ version: 1, answers: { roof_condition: 'poor' } });
  await templates.publishVersion({ knex }, actor, template.id, {
    basedOnVersion: 1,
    definition: propertyInspectionV2Definition,
  });
  reports.solarV2 = await createSubmitted(agents.inspector, template.id, {
    ...completeAnswers(),
    solar_panels: true,
  });

  // A field whose type changes: a number in v1, a select in v2 (EC-TPL-5).
  const field = (rating) => ({ sections: [{ key: 'main', title: 'Main', fields: [rating] }] });
  changing = await templates.create({ knex }, actor, {
    key: `rated_${randomUUID().slice(0, 8)}`,
    name: 'Rated',
    definition: field({ key: 'rating', label: 'Rating', type: 'number' }),
  });
  reports.ratedNumber = await createSubmitted(agents.inspector, changing.id, { rating: 5 });
  await templates.publishVersion({ knex }, actor, changing.id, {
    basedOnVersion: 1,
    definition: field({
      key: 'rating',
      label: 'Rating',
      type: 'select',
      rules: { options: ['low', 'high'] },
    }),
  });
  reports.ratedHigh = await createSubmitted(agents.inspector, changing.id, { rating: 'high' });

  const foreign = await createTestTenant();
  foreignTemplate = await createTemplate(
    knex,
    foreign.id,
    await createUser(knex, foreign.id, { role: 'admin' }),
  );
});

afterAll(() => harness.close());

describe('the field-value filter (FR-REV-3, A-11)', () => {
  it('matches a select value, ignoring case', async () => {
    for (const value of ['poor', 'Poor']) {
      const res = await queue({ templateId: template.id, field: 'roof_condition', value });
      expect(res.status).toBe(200);
      expect(ids(res)).toEqual([reports.poorV1.id]);
    }
  });

  it('converts numbers and yes/no values like CSV cells', async () => {
    expect(
      ids(await queue({ templateId: template.id, field: 'roof_age_years', value: '25' })),
    ).toEqual([reports.poorV1.id]);
    expect(
      ids(await queue({ templateId: template.id, field: 'solar_panels', value: 'yes' })),
    ).toEqual([reports.solarV2.id]);
  });

  it('combines with the other filters', async () => {
    const res = await queue({
      templateId: template.id,
      field: 'roof_condition',
      value: 'poor',
      status: 'approved',
    });
    expect(ids(res)).toEqual([]);
  });

  it('shows an admin the drafts that match too', async () => {
    const res = await agents.admin
      .get('/api/review-queue')
      .query({ templateId: template.id, field: 'roof_condition', value: 'poor' });
    expect(ids(res).sort()).toEqual([reports.poorV1.id, reports.poorDraft.id].sort());
  });

  it('matches only versions that have the field (EC-TPL-5)', async () => {
    const res = await queue({ templateId: template.id, field: 'solar_panels', value: 'no' });
    expect(ids(res)).toEqual([]);
  });

  it('matches only versions where the value fits the field’s type there (EC-TPL-5)', async () => {
    expect(ids(await queue({ templateId: changing.id, field: 'rating', value: '5' }))).toEqual([
      reports.ratedNumber.id,
    ]);
    expect(ids(await queue({ templateId: changing.id, field: 'rating', value: 'HIGH' }))).toEqual([
      reports.ratedHigh.id,
    ]);
  });

  it('answers an empty list for another tenant’s template, not 422 (EC-TEN-3)', async () => {
    const res = await queue({
      templateId: foreignTemplate.id,
      field: 'roof_condition',
      value: 'poor',
    });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ items: [], nextCursor: null });
  });

  it.each([
    ['field without templateId', { field: 'roof_condition', value: 'poor' }, 'templateId'],
    ['field without value', () => ({ templateId: template.id, field: 'roof_condition' }), 'value'],
    ['value without field', () => ({ templateId: template.id, value: 'poor' }), 'field'],
    [
      'a field no version has',
      () => ({ templateId: template.id, field: 'roof_colour', value: 'red' }),
      'field',
    ],
    [
      'a key that isn’t a field key',
      () => ({ templateId: template.id, field: 'Roof Condition', value: 'x' }),
      'field',
    ],
    [
      'a value of the wrong type',
      () => ({ templateId: template.id, field: 'roof_age_years', value: 'old' }),
      'value',
    ],
    [
      'an option that doesn’t exist',
      () => ({ templateId: template.id, field: 'roof_condition', value: 'awful' }),
      'value',
    ],
    [
      'a value no version accepts',
      () => ({ templateId: changing.id, field: 'rating', value: 'medium' }),
      'value',
    ],
  ])('answers 422 INVALID_FILTER for %s (EC-REV-10)', async (_, query, field) => {
    const res = await queue(typeof query === 'function' ? query() : query);
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('INVALID_FILTER');
    expect(res.body.error.details.fields.map((problem) => problem.field)).toContain(field);
  });
});
