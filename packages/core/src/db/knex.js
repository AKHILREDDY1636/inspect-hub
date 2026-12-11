import knexFactory from 'knex';

const toSnakeCase = (name) => name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
const toCamelCase = (name) => name.replace(/_([a-z0-9])/g, (_, letter) => letter.toUpperCase());

// Converts only the top-level column names of a row. JSONB columns such as reports.answers and
// audit_log.changes are keyed by template field keys (roof_condition), which must stay as they are.
function camelizeRow(row) {
  if (row === null || typeof row !== 'object' || Array.isArray(row) || Buffer.isBuffer(row)) {
    return row;
  }
  return Object.fromEntries(Object.entries(row).map(([key, value]) => [toCamelCase(key), value]));
}

function camelizeResult(result) {
  if (Array.isArray(result)) return result.map(camelizeRow);
  if (result && Array.isArray(result.rows))
    return { ...result, rows: result.rows.map(camelizeRow) };
  return camelizeRow(result);
}

/**
 * A Knex instance for one connection string. Query-builder identifiers are written in camelCase
 * and sent as snake_case; result column names come back in camelCase. Raw SQL is left untouched.
 */
export function createKnex(connectionString, { poolMax = 10 } = {}) {
  return knexFactory({
    client: 'pg',
    connection: connectionString,
    pool: { min: 0, max: poolMax },
    wrapIdentifier: (value, wrap) => wrap(value === '*' ? value : toSnakeCase(value)),
    postProcessResponse: camelizeResult,
  });
}
