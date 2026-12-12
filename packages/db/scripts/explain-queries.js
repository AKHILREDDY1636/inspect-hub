// Records EXPLAIN (ANALYZE, BUFFERS) for the main read queries on the scale tenant, into
// docs/perf/explain.md. Run generate-scale-data.sql first, then, with the stack up:
//   node packages/db/scripts/explain-queries.js && npx prettier --write docs/perf/explain.md
//
// The queries are the application's own: each one is made by calling the real service (review
// queue, report history, audit log) as the app role, so row-level security applies as in
// production, and capturing the SQL and bindings Knex sends. That SQL is then explained in the
// same tenant. Each query is explained RUNS times and the last plan is kept, so the numbers are a
// warm cache; every run's time is listed.
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { audit, createKnex, reports, review, withTenant } from '@inspecthub/core';

const RUNS = 3;
const PAGE = 50;
const OUT = fileURLToPath(new URL('../../../docs/perf/explain.md', import.meta.url));

process.loadEnvFile(fileURLToPath(new URL('../../../.env', import.meta.url)));
const knex = createKnex(process.env.DATABASE_URL_APP);

// The SQL each service call sends, in order.
let captured = [];
knex.on('query', (query) => captured.push({ sql: query.sql, bindings: query.bindings ?? [] }));

async function capture(call, pattern) {
  captured = [];
  const result = await call();
  const query = captured.findLast((q) => pattern.test(q.sql));
  if (!query) throw new Error(`No query matching ${pattern}`);
  return { result, query };
}

const scope = (actor) => ({ tenantId: actor.tenantId });

async function explain(actor, { sql, bindings }) {
  // Knex reports pg's $n placeholders; raw() takes ? in the same order.
  const text = `explain (analyze, buffers) ${sql.replace(/\$\d+/g, '?')}`;
  const runs = [];
  for (let i = 0; i < RUNS; i += 1) {
    const rows = await withTenant(knex, scope(actor), (ctx) => ctx.trx.raw(text, bindings));
    runs.push(rows.rows.map((row) => row['QUERY PLAN']).join('\n'));
  }
  const ms = (plan, label) => Number(plan.match(new RegExp(`${label}: ([\\d.]+) ms`))[1]);
  return {
    plan: runs.at(-1),
    execution: runs.map((plan) => ms(plan, 'Execution Time')),
    planning: ms(runs.at(-1), 'Planning Time'),
  };
}

const REPORTS = /from "reports" as "r"/;
const AUDIT = /from "audit_log" as "a"/;

async function main() {
  const tenant = await knex('tenants').where({ code: 'scale' }).first('id');
  if (!tenant) throw new Error('No scale tenant: run generate-scale-data.sql first.');
  const people = await withTenant(knex, { tenantId: tenant.id }, (ctx) =>
    ctx.trx('users').select('id', 'role', 'email').orderBy('email'),
  );
  const actor = (role) => {
    const user = people.find((person) => person.role === role);
    return { id: user.id, tenantId: tenant.id, role };
  };
  const reviewer = actor('reviewer');
  const admin = actor('admin');
  const facts = await withTenant(knex, { tenantId: tenant.id }, async ({ trx }) => ({
    templateId: (await trx('templates').first('id')).id,
    // A decided report, so its history has every kind of entry.
    reportId: (await trx('reports').where({ status: 'approved' }).first('id')).id,
    // A cursor deep in the reviewer's queue: the 25,000th row, as if paged that far.
    deep: await trx('reports')
      .whereNot({ status: 'draft' })
      .orderBy([
        { column: 'submittedAt', order: 'desc' },
        { column: 'id', order: 'desc' },
      ])
      .offset(25_000 - 1)
      .first('submittedAt', 'id'),
    counts: await trx('reports').select('status').count('* as n').groupBy('status'),
    audit: (await trx('auditLog').count('* as n'))[0].n,
    sizes: (
      await trx.raw(`select pg_size_pretty(pg_table_size('reports')) as reports_table,
        pg_size_pretty(pg_indexes_size('reports')) as reports_indexes,
        pg_size_pretty(pg_relation_size('reports_answers_idx')) as answers_gin,
        pg_size_pretty(pg_total_relation_size('audit_log')) as audit_log_total`)
    ).rows[0],
    version: (await trx.raw('show server_version')).rows[0].serverVersion,
  }));

  const queue =
    (who, filters, after = null) =>
    () =>
      review.queue({ knex }, who, { filters, after, limit: PAGE });
  const cursor = (row) => ({ kind: 's', sortKey: row.submittedAt.toISOString(), id: row.id });

  const page1 = await capture(queue(reviewer, {}), REPORTS);
  const cases = [
    ['Reviewer queue, page 1 (default filters)', reviewer, page1.query],
    [
      'Reviewer queue, page 2 (cursor from page 1)',
      reviewer,
      (await capture(queue(reviewer, {}, cursor(page1.result.items.at(-1))), REPORTS)).query,
    ],
    [
      'Reviewer queue, page 500 (cursor at row 25,000)',
      reviewer,
      (await capture(queue(reviewer, {}, cursor(facts.deep)), REPORTS)).query,
    ],
    [
      'Assignee filter ("assigned to me")',
      reviewer,
      (await capture(queue(reviewer, { assigneeId: reviewer.id }), REPORTS)).query,
    ],
    [
      'Field filter: roof_condition = poor',
      reviewer,
      (
        await capture(
          queue(reviewer, { templateId: facts.templateId, field: 'roof_condition', value: 'poor' }),
          REPORTS,
        )
      ).query,
    ],
    [
      // The weak case in docs/DATA_MODEL.md §10: a value few or no reports have.
      'Field filter: a value no report has (postcode = ZZ9 9ZZ)',
      reviewer,
      (
        await capture(
          queue(reviewer, { templateId: facts.templateId, field: 'postcode', value: 'ZZ9 9ZZ' }),
          REPORTS,
        )
      ).query,
    ],
    [
      'Admin queue, page 1 (all reports, drafts included)',
      admin,
      (await capture(queue(admin, {}), REPORTS)).query,
    ],
    [
      'Report history (one approved report)',
      admin,
      (await capture(() => reports.history({ knex }, admin, facts.reportId), AUDIT)).query,
    ],
    [
      'Tenant audit log, last 30 days (default window), page 1',
      admin,
      (
        await capture(
          () => audit.list({ knex }, admin, { filters: {}, after: null, limit: PAGE }),
          AUDIT,
        )
      ).query,
    ],
  ];

  const results = [];
  for (const [title, who, query] of cases) {
    results.push({ title, query, ...(await explain(who, query)) });
  }
  await writeFile(OUT, render(facts, results));
  console.log(`Wrote ${OUT}`);
  for (const r of results) console.log(`${r.execution.at(-1).toFixed(2)} ms  ${r.title}`);
}

const fence = (text, lang = '') => `\`\`\`${lang}\n${text}\n\`\`\``;

function render(facts, results) {
  const counts = facts.counts.map(({ status, n }) => `${status} ${Number(n).toLocaleString('en')}`);
  return `# Query plans at scale

Generated by \`packages/db/scripts/explain-queries.js\` on ${new Date().toISOString().slice(0, 10)}, against the data from \`packages/db/scripts/generate-scale-data.sql\`. Don't edit by hand: run the script again.

## The data

- One tenant, \`scale\`, with ${facts.counts.reduce((n, c) => n + Number(c.n), 0).toLocaleString('en')} reports (${counts.join(', ')}), 20 inspectors and 10 reviewers, created over the last 365 days; ${Number(facts.audit).toLocaleString('en')} audit entries.
- Sizes: \`reports\` table ${facts.sizes.reportsTable}, its indexes ${facts.sizes.reportsIndexes} (of which the answers GIN index R9 ${facts.sizes.answersGin}); \`audit_log\` ${facts.sizes.auditLogTotal} with its indexes.
- PostgreSQL ${facts.version} in the local Docker Compose stack on a laptop. \`VACUUM (ANALYZE)\` ran after loading.

## How it was measured

Each query is the application's own SQL, captured from the real service call (review queue, report history, audit log) as the app role inside \`withTenant\`, so row-level security is on, as in production. Each was explained ${RUNS} times; the plan shown is the last, so the times are a **warm cache**. Times are server-side (\`Execution Time\`), without the network or the API.

## Summary

| Query | Execution (ms), each run | Planning (ms) | Index used |
|---|---|---|---|
${results.map((r) => `| ${r.title} | ${r.execution.map((t) => t.toFixed(2)).join(' / ')} | ${r.planning.toFixed(2)} | ${indexes(r.plan)} |`).join('\n')}

${results
  .map(
    (r) => `## ${r.title}

${fence(r.query.sql, 'sql')}

Bindings: \`${JSON.stringify(r.query.bindings)}\`

${fence(r.plan)}
`,
  )
  .join('\n')}`;
}

// The indexes a plan reads, by name.
function indexes(plan) {
  const names = [
    ...plan.matchAll(
      /(?:Index(?: Only)? Scan(?: Backward)?|Bitmap Index Scan) (?:using |on )(\w+)/g,
    ),
  ].map((m) => m[1]);
  return [...new Set(names)].map((name) => `\`${name}\``).join(', ') || 'none';
}

try {
  await main();
} finally {
  await knex.destroy();
}
