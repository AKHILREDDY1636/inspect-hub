import { randomUUID } from 'node:crypto';
import { APP_ROLE_BOSS_OPTIONS, JOBS, createKnex, withTenant } from '@inspecthub/core';
import { PgBoss } from 'pg-boss';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testAppUrl, testOwnerUrl } from '../../../test/env.js';
import { DEMO_TENANTS, seed } from '../src/seed.js';
import { setup } from '../src/setup.js';

// The only test file that seeds the demo tenants. Its tests run in order on db-test (reset for every
// run): a failure in each step first, then the runs that finish the seed.

let owner;

beforeAll(() => {
  owner = createKnex(testOwnerUrl);
});

afterAll(() => owner?.destroy());

const DEMO_CODES = DEMO_TENANTS.map((demo) => demo.code);

async function demoCounts() {
  const tenantRows = await owner('tenants').whereIn('code', DEMO_CODES).select('id', 'code');
  const counts = {};
  for (const { id, code } of tenantRows) {
    counts[code] = await withTenant(owner, { tenantId: id }, async ({ trx }) => {
      const count = async (table) => Number((await trx(table).count({ n: '*' }).first()).n);
      return {
        users: await count('users'),
        templates: await count('templates'),
        templateVersions: await count('templateVersions'),
        auditLog: await count('auditLog'),
        reportsByStatus: Object.fromEntries(
          (await trx('reports').groupBy('status').select('status').count({ n: '*' })).map(
            ({ status, n }) => [status, Number(n)],
          ),
        ),
      };
    });
  }
  return counts;
}

describe('the demo seed', () => {
  // Audit for a tenant: 3 user.added, template created and versioned, then per report: created
  // and edited, plus submitted (6 reports), assigned (3) and approved or rejected (2).
  const FULL = {
    users: 3,
    templates: 1,
    templateVersions: 2,
    auditLog: 5 + 14 + 6 + 3 + 2,
    reportsByStatus: { draft: 1, submitted: 3, in_review: 1, approved: 1, rejected: 1 },
  };

  it('leaves no demo data when step 1 (tenants, users, template) fails partway', async () => {
    const failure = new Error('injected after the first tenant');
    await expect(
      seed(owner, {
        afterTenant: () => {
          throw failure;
        },
      }),
    ).rejects.toBe(failure);
    expect(await demoCounts()).toEqual({});
  });

  it('keeps the reports made so far when step 2 fails partway (recreate the database to reseed)', async () => {
    let made = 0;
    const failure = new Error('injected after the third report');
    await expect(
      seed(owner, {
        afterReport: () => {
          made += 1;
          if (made === 3) throw failure;
        },
      }),
    ).rejects.toBe(failure);
    const counts = await demoCounts();
    // The first three demo reports: a draft and two submitted, each complete and audited.
    expect(counts.acme).toEqual({
      ...FULL,
      auditLog: 5 + 2 + 3 + 3,
      reportsByStatus: { draft: 1, submitted: 2 },
    });
    expect(counts.globex).toEqual({ ...FULL, auditLog: 5, reportsByStatus: {} });
  });

  it('seeds reports only for a tenant that has none', async () => {
    expect(await seed(owner)).toEqual({ seeded: true });
    const counts = await demoCounts();
    expect(counts.globex).toEqual(FULL);
    expect(counts.acme.reportsByStatus).toEqual({ draft: 1, submitted: 2 });
  });

  it('changes nothing when run again', async () => {
    const before = await demoCounts();
    expect(await seed(owner)).toEqual({ seeded: false });
    expect(await demoCounts()).toEqual(before);
  });

  it('gives every demo report its own timestamps', async () => {
    const tenant = await owner('tenants').where({ code: 'globex' }).first('id');
    const times = await withTenant(owner, { tenantId: tenant.id }, ({ trx }) =>
      trx('reports').select('createdAt', 'submittedAt'),
    );
    const created = times.map((row) => row.createdAt.toISOString());
    expect(new Set(created).size).toBe(created.length);
    const submitted = times
      .filter((row) => row.submittedAt)
      .map((row) => row.submittedAt.toISOString());
    expect(new Set(submitted).size).toBe(submitted.length);
  });
});

describe('db:setup', () => {
  async function snapshot() {
    const count = async (table) => Number((await owner(table).count({ n: '*' }).first()).n);
    return {
      demo: await demoCounts(),
      migrations: await count('knex_migrations'),
      // The app's queues only: other tests create queues of their own at the same time.
      queues: (
        await owner.raw('select name from pgboss.queue where name = any(?) order by name', [
          Object.values(JOBS),
        ])
      ).rows,
    };
  }

  it('changes nothing when run twice', async () => {
    const before = await snapshot();
    expect(await setup(testOwnerUrl)).toEqual({ seeded: false });
    expect(await setup(testOwnerUrl)).toEqual({ seeded: false });
    expect(await snapshot()).toEqual(before);
    expect(before.queues).toEqual([
      { name: JOBS.importFail },
      { name: JOBS.importProcess },
      { name: JOBS.importSweep },
    ]);
  });

  it('stops with a clear message when a queue has an older policy', async () => {
    const boss = new PgBoss({ connectionString: testOwnerUrl, supervise: false, schedule: false });
    await boss.start();
    try {
      await boss.deleteQueue(JOBS.importSweep);
      await boss.createQueue(JOBS.importSweep, { policy: 'short' });
      await expect(setup(testOwnerUrl)).rejects.toThrow(
        /"import\.sweep" has policy "short".*docker compose down -v/,
      );
    } finally {
      await boss.deleteQueue(JOBS.importSweep);
      await boss.createQueue(JOBS.importSweep, { policy: 'standard', retryLimit: 0 });
      await boss.stop({ graceful: false });
    }
  });
});

describe('pg-boss as the app role', () => {
  let app;

  beforeAll(() => {
    app = createKnex(testAppUrl);
  });

  afterAll(() => app?.destroy());

  it('cannot create tables in the pgboss schema, or schemas at all', async () => {
    await expect(app.raw('create table pgboss.x (id int)')).rejects.toMatchObject({
      code: '42501',
    });
    await expect(app.raw('create schema x')).rejects.toMatchObject({ code: '42501' });
  });

  it('starts without migrating, and sends, fetches and completes a job', async () => {
    const boss = new PgBoss({
      connectionString: testAppUrl,
      ...APP_ROLE_BOSS_OPTIONS,
      supervise: false,
      schedule: false,
    });
    await boss.start();
    try {
      const data = { tenantId: randomUUID(), importId: randomUUID() };
      const id = await boss.send(JOBS.importSweep, data);
      const [job] = await boss.fetch(JOBS.importSweep);
      expect(job).toMatchObject({ id, data });
      await boss.complete(JOBS.importSweep, id);
    } finally {
      await boss.stop({ graceful: false });
    }
  });
});
