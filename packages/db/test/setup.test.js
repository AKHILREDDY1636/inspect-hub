import { randomUUID } from 'node:crypto';
import { APP_ROLE_BOSS_OPTIONS, JOBS, createKnex, withTenant } from '@inspecthub/core';
import { PgBoss } from 'pg-boss';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testAppUrl, testOwnerUrl } from '../../../test/env.js';
import { DEMO_TENANTS, seed } from '../src/seed.js';
import { setup } from '../src/setup.js';

// The only test file that seeds the demo tenants. Its tests run in order: the injected failure
// first, while db-test (reset for every run) has no demo data yet.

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
  it('leaves no demo data when it fails partway through', async () => {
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

  it('creates both tenants with users, the template at v1 and v2, and reports in every status, each audited', async () => {
    expect(await seed(owner)).toEqual({ seeded: true });
    // Audit: 3 user.added, template created and versioned, then per report: created and edited,
    // plus submitted (6 reports), assigned (3) and approved or rejected (2): 5 + 14 + 6 + 3 + 2.
    const expected = {
      users: 3,
      templates: 1,
      templateVersions: 2,
      auditLog: 30,
      reportsByStatus: { draft: 1, submitted: 3, in_review: 1, approved: 1, rejected: 1 },
    };
    expect(await demoCounts()).toEqual({ acme: expected, globex: expected });
  });

  it('changes nothing when run again', async () => {
    const before = await demoCounts();
    expect(await seed(owner)).toEqual({ seeded: false });
    expect(await demoCounts()).toEqual(before);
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
