import { createKnex, withTenant } from '@inspecthub/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testOwnerUrl } from '../../../test/env.js';
import { DEMO_TENANTS, seed } from '../src/seed.js';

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

  it('creates both tenants with three users and the template at v1 and v2, each audited', async () => {
    expect(await seed(owner)).toEqual({ seeded: true });
    const expected = { users: 3, templates: 1, templateVersions: 2, auditLog: 5 };
    expect(await demoCounts()).toEqual({ acme: expected, globex: expected });
  });

  it('changes nothing when run again', async () => {
    const before = await demoCounts();
    expect(await seed(owner)).toEqual({ seeded: false });
    expect(await demoCounts()).toEqual(before);
  });
});
