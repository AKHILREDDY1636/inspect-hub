// Tenants, users and sessions (docs/DATA_MODEL.md §5.1, §5.2, §5.6).

export async function up(knex) {
  await knex.raw(`
    CREATE TABLE tenants (
      id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      code        text NOT NULL UNIQUE CHECK (code ~ '^[a-z0-9][a-z0-9-]{1,31}$'),
      name        text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
      created_at  timestamptz(3) NOT NULL DEFAULT now()
    );
  `);

  await knex.raw(`
    CREATE TABLE users (
      id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      tenant_id       uuid NOT NULL REFERENCES tenants (id),
      email           text NOT NULL CHECK (email = lower(email) AND length(email) BETWEEN 3 AND 320),
      display_name    text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 200),
      password_hash   text NOT NULL,
      role            text NOT NULL CHECK (role IN ('admin', 'inspector', 'reviewer')),
      active          boolean NOT NULL DEFAULT true,
      deactivated_at  timestamptz(3),
      created_at      timestamptz(3) NOT NULL DEFAULT now(),
      updated_at      timestamptz(3) NOT NULL DEFAULT now(),
      UNIQUE (tenant_id, id),
      UNIQUE (tenant_id, email),
      CHECK (active = (deactivated_at IS NULL))
    );
    CREATE INDEX users_tenant_role_active_idx ON users (tenant_id, role) WHERE active;
  `);

  // The standard connect-pg-simple table. Not tenant-scoped: it is read to find the tenant.
  await knex.raw(`
    CREATE TABLE "session" (
      sid     varchar NOT NULL PRIMARY KEY,
      sess    json NOT NULL,
      expire  timestamp(6) NOT NULL
    );
    CREATE INDEX session_expire_idx ON "session" (expire);
  `);
}

export async function down(knex) {
  await knex.raw('DROP TABLE "session"');
  await knex.raw('DROP TABLE users');
  await knex.raw('DROP TABLE tenants');
}
