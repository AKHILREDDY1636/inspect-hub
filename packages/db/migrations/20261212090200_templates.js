// Templates and their immutable versions (docs/DATA_MODEL.md §5.3).

export async function up(knex) {
  await knex.raw(`
    CREATE TABLE templates (
      id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      tenant_id       uuid NOT NULL REFERENCES tenants (id),
      key             text NOT NULL CHECK (key ~ '^[a-z][a-z0-9_]{0,63}$'),
      name            text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
      latest_version  integer NOT NULL DEFAULT 0 CHECK (latest_version >= 0),
      created_by      uuid NOT NULL,
      created_at      timestamptz(3) NOT NULL DEFAULT now(),
      updated_at      timestamptz(3) NOT NULL DEFAULT now(),
      UNIQUE (tenant_id, id),
      UNIQUE (tenant_id, key),
      FOREIGN KEY (tenant_id, created_by) REFERENCES users (tenant_id, id)
    );
  `);

  await knex.raw(`
    CREATE TABLE template_versions (
      id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      tenant_id    uuid NOT NULL,
      template_id  uuid NOT NULL,
      version      integer NOT NULL CHECK (version > 0),
      definition   jsonb NOT NULL CHECK (jsonb_typeof(definition) = 'object'),
      created_by   uuid NOT NULL,
      created_at   timestamptz(3) NOT NULL DEFAULT now(),
      UNIQUE (template_id, version),
      UNIQUE (tenant_id, template_id, id),
      FOREIGN KEY (tenant_id, template_id) REFERENCES templates (tenant_id, id),
      FOREIGN KEY (tenant_id, created_by)  REFERENCES users (tenant_id, id)
    );
  `);
}

export async function down(knex) {
  await knex.raw('DROP TABLE template_versions');
  await knex.raw('DROP TABLE templates');
}
