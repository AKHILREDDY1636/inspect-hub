import { createHash, randomUUID } from 'node:crypto';
import { recordAudit, withTenant } from '../src/index.js';

/**
 * Creates a tenant. Only the owner can, because tenants are created by the seed and the app role
 * has SELECT only. Codes are random, so every test file works with its own tenants.
 */
export async function createTenant(owner) {
  const code = `t-${randomUUID().slice(0, 8)}`;
  const [tenant] = await owner('tenants')
    .insert({ code, name: `Tenant ${code}` })
    .returning(['id', 'code']);
  return tenant;
}

/**
 * Inserts one row into every tenant-scoped table for `tenantId`, as the app role inside
 * withTenant, and returns the IDs. `counts` is how many rows each table received.
 */
export function createTenantData(app, tenantId) {
  return withTenant(app, { tenantId }, async (ctx) => {
    const { trx } = ctx;
    const [admin] = await trx('users')
      .insert({
        tenantId,
        email: `admin-${randomUUID()}@example.test`,
        displayName: 'Admin',
        passwordHash: 'not-a-real-hash',
        role: 'admin',
      })
      .returning('id');
    const [inspector] = await trx('users')
      .insert({
        tenantId,
        email: `inspector-${randomUUID()}@example.test`,
        displayName: 'Inspector',
        passwordHash: 'not-a-real-hash',
        role: 'inspector',
      })
      .returning('id');
    const [template] = await trx('templates')
      .insert({
        tenantId,
        key: 'property_inspection',
        name: 'Property inspection',
        latestVersion: 1,
        createdBy: admin.id,
      })
      .returning('id');
    const [version] = await trx('templateVersions')
      .insert({
        tenantId,
        templateId: template.id,
        version: 1,
        definition: JSON.stringify({ sections: [] }),
        createdBy: admin.id,
      })
      .returning('id');
    const content = Buffer.from('reference\nR-1\n');
    const sha256 = createHash('sha256').update(content).digest();
    const [csvImport] = await trx('imports')
      .insert({
        tenantId,
        templateId: template.id,
        templateVersionId: version.id,
        uploadedBy: inspector.id,
        fileName: 'reports.csv',
        totalRows: 1,
        fileSha256: sha256,
      })
      .returning('id');
    await trx('importFiles').insert({
      importId: csvImport.id,
      tenantId,
      content,
      byteSize: content.length,
      sha256,
    });
    const [report] = await trx('reports')
      .insert({
        tenantId,
        templateId: template.id,
        templateVersionId: version.id,
        inspectorId: inspector.id,
        importId: csvImport.id,
        reference: 'R-1',
      })
      .returning('id');
    await trx('importRowResults').insert({
      importId: csvImport.id,
      rowNumber: 1,
      tenantId,
      outcome: 'created',
      reference: 'R-1',
      reportId: report.id,
    });
    await recordAudit(
      { ...ctx, actor: { id: inspector.id } },
      { entityType: 'report', entityId: report.id, action: 'report.created' },
    );

    return {
      adminId: admin.id,
      inspectorId: inspector.id,
      templateId: template.id,
      templateVersionId: version.id,
      importId: csvImport.id,
      reportId: report.id,
      counts: {
        users: 2,
        templates: 1,
        template_versions: 1,
        imports: 1,
        import_files: 1,
        reports: 1,
        import_row_results: 1,
        audit_log: 1,
      },
    };
  });
}
