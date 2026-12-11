// The demo template: 5 sections × 12 fields = 60 fields, using every field type and rule.
// Shared by the domain tests, the seed (Phase 4) and the scale-data script (Phase 8).

const text = (key, label, { required = false, maxLength } = {}) => ({
  key,
  label,
  type: 'text',
  required,
  ...(maxLength === undefined ? {} : { rules: { maxLength } }),
});
const number = (key, label, { required = false, min, max } = {}) => ({
  key,
  label,
  type: 'number',
  required,
  rules: { ...(min === undefined ? {} : { min }), ...(max === undefined ? {} : { max }) },
});
const date = (key, label, { required = false, min, max } = {}) => ({
  key,
  label,
  type: 'date',
  required,
  rules: { ...(min === undefined ? {} : { min }), ...(max === undefined ? {} : { max }) },
});
const select = (key, label, options, { required = false } = {}) => ({
  key,
  label,
  type: 'select',
  required,
  rules: { options },
});
const yesno = (key, label, { required = false } = {}) => ({ key, label, type: 'yesno', required });

const CONDITION = ['good', 'fair', 'poor'];

export const propertyInspection = Object.freeze({
  key: 'property_inspection',
  name: 'Property inspection',
  definition: {
    sections: [
      {
        key: 'site',
        title: 'Site',
        fields: [
          text('property_address', 'Property address', { required: true, maxLength: 300 }),
          text('postcode', 'Postcode', { required: true, maxLength: 12 }),
          date('inspected_on', 'Inspected on', { required: true, min: '2000-01-01' }),
          select('property_type', 'Property type', ['house', 'flat', 'commercial'], {
            required: true,
          }),
          number('year_built', 'Year built', { min: 1600, max: 2100 }),
          number('floor_area_m2', 'Floor area (m²)', { min: 1, max: 100000 }),
          number('storeys', 'Storeys', { min: 1, max: 200 }),
          yesno('occupied', 'Occupied?', { required: true }),
          yesno('access_granted', 'Full access granted?', { required: true }),
          select('weather', 'Weather', ['dry', 'wet', 'snow']),
          text('access_notes', 'Access notes'),
          text('site_notes', 'Site notes', { maxLength: 5000 }),
        ],
      },
      {
        key: 'exterior',
        title: 'Exterior',
        fields: [
          select('wall_condition', 'Wall condition', CONDITION, { required: true }),
          select('wall_material', 'Wall material', ['brick', 'stone', 'timber', 'render', 'other']),
          yesno('cracks_visible', 'Cracks visible?', { required: true }),
          number('crack_width_mm', 'Widest crack (mm)', { min: 0, max: 100 }),
          select('window_condition', 'Window condition', CONDITION, { required: true }),
          select('door_condition', 'Door condition', CONDITION),
          yesno('damp_visible', 'Damp visible outside?', { required: true }),
          select('drainage_condition', 'Drainage condition', CONDITION),
          yesno('trees_near_building', 'Trees within 5 m?'),
          select('boundary_condition', 'Boundary condition', CONDITION),
          date('last_repointed_on', 'Last repointed on'),
          text('exterior_notes', 'Exterior notes'),
        ],
      },
      {
        key: 'roof',
        title: 'Roof',
        fields: [
          select('roof_condition', 'Roof condition', CONDITION, { required: true }),
          select('roof_type', 'Roof type', ['pitched', 'flat', 'mixed'], { required: true }),
          select('roof_covering', 'Roof covering', ['tile', 'slate', 'metal', 'felt', 'other']),
          number('roof_age_years', 'Roof age (years)', { min: 0, max: 200 }),
          yesno('missing_tiles', 'Missing or slipped tiles?', { required: true }),
          yesno('gutters_clear', 'Gutters clear?', { required: true }),
          select('chimney_condition', 'Chimney condition', [...CONDITION, 'none']),
          yesno('roof_insulated', 'Loft insulated?'),
          number('insulation_depth_mm', 'Insulation depth (mm)', { min: 0, max: 1000 }),
          yesno('roof_leaks', 'Signs of leaks?', { required: true }),
          date('roof_last_inspected_on', 'Roof last inspected on'),
          text('roof_notes', 'Roof notes'),
        ],
      },
      {
        key: 'interior',
        title: 'Interior',
        fields: [
          select('ceiling_condition', 'Ceiling condition', CONDITION, { required: true }),
          select('floor_condition', 'Floor condition', CONDITION, { required: true }),
          select('wall_finish_condition', 'Internal wall condition', CONDITION),
          yesno('damp_inside', 'Damp inside?', { required: true }),
          number('damp_reading_percent', 'Highest damp reading (%)', { min: 0, max: 100 }),
          yesno('mould_present', 'Mould present?'),
          select('heating_type', 'Heating type', ['gas', 'electric', 'heat_pump', 'oil', 'none']),
          date('boiler_serviced_on', 'Boiler last serviced on'),
          yesno('ventilation_adequate', 'Ventilation adequate?'),
          number('rooms', 'Rooms', { min: 1, max: 500 }),
          select('kitchen_condition', 'Kitchen condition', CONDITION),
          text('interior_notes', 'Interior notes'),
        ],
      },
      {
        key: 'safety',
        title: 'Safety',
        fields: [
          yesno('smoke_alarms_working', 'Smoke alarms working?', { required: true }),
          yesno('co_alarm_present', 'Carbon monoxide alarm present?', { required: true }),
          date('electrical_certificate_on', 'Electrical certificate date'),
          date('gas_certificate_on', 'Gas certificate date'),
          select('electrics_condition', 'Electrics condition', CONDITION, { required: true }),
          yesno('asbestos_suspected', 'Asbestos suspected?', { required: true }),
          yesno('fire_escape_clear', 'Fire escape route clear?'),
          number('fire_extinguishers', 'Fire extinguishers', { min: 0, max: 100 }),
          select('overall_risk', 'Overall risk', ['low', 'medium', 'high'], { required: true }),
          yesno('follow_up_needed', 'Follow-up needed?', { required: true }),
          date('follow_up_by', 'Follow up by'),
          text('safety_notes', 'Safety notes'),
        ],
      },
    ],
  },
});

// Version 2, published by the seed: version 1 plus an optional "solar panels" question in the
// roof section. A field that exists in one version only (A-25, EC-TPL-4, EC-TPL-5).
export const propertyInspectionV2Definition = Object.freeze({
  sections: propertyInspection.definition.sections.map((section) =>
    section.key === 'roof'
      ? { ...section, fields: [...section.fields, yesno('solar_panels', 'Solar panels fitted?')] }
      : section,
  ),
});

// A value that passes each field's rules, by type.
function sampleValue(field) {
  const rules = field.rules ?? {};
  switch (field.type) {
    case 'text':
      return 'Checked';
    case 'number':
      return rules.min ?? 1;
    case 'date':
      return '2026-11-30';
    case 'select':
      return rules.options[0];
    default:
      return true;
  }
}

/**
 * Answers for every required field of the demo template (v1 and v2 alike), enough to submit,
 * with `overrides` on top. Shared by the tests and the seed.
 */
export function sampleAnswers(overrides = {}) {
  return {
    ...Object.fromEntries(
      propertyInspection.definition.sections
        .flatMap((section) => section.fields)
        .filter((field) => field.required)
        .map((field) => [field.key, sampleValue(field)]),
    ),
    ...overrides,
  };
}
