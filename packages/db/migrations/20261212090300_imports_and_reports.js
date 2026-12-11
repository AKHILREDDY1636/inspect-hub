// Imports, reports and per-row import results, with their indexes
// (docs/DATA_MODEL.md §5.4, §5.5, §6). import_row_results references reports, so it comes last.

export async function up(knex) {
  await knex.raw(`
    CREATE TABLE imports (
      id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      tenant_id            uuid NOT NULL,
      template_id          uuid NOT NULL,
      template_version_id  uuid NOT NULL,
      uploaded_by          uuid NOT NULL,
      file_name            text NOT NULL CHECK (length(file_name) BETWEEN 1 AND 255),
      status               text NOT NULL DEFAULT 'queued'
                             CHECK (status IN ('queued', 'running', 'completed', 'failed')),
      total_rows           integer NOT NULL CHECK (total_rows BETWEEN 1 AND 10000),
      processed_rows       integer NOT NULL DEFAULT 0,
      created_count        integer NOT NULL DEFAULT 0,
      failed_count         integer NOT NULL DEFAULT 0,
      skipped_count        integer NOT NULL DEFAULT 0,
      error                text,
      created_at           timestamptz(3) NOT NULL DEFAULT now(),
      updated_at           timestamptz(3) NOT NULL DEFAULT now(),
      started_at           timestamptz(3),
      finished_at          timestamptz(3),
      UNIQUE (tenant_id, id),
      FOREIGN KEY (tenant_id, template_id, template_version_id)
        REFERENCES template_versions (tenant_id, template_id, id),
      FOREIGN KEY (tenant_id, uploaded_by) REFERENCES users (tenant_id, id),
      CHECK (processed_rows = created_count + failed_count + skipped_count),
      CHECK (processed_rows <= total_rows),
      CHECK ((status IN ('completed', 'failed')) = (finished_at IS NOT NULL)),
      CHECK (status <> 'failed' OR error IS NOT NULL)
    );
    CREATE INDEX imports_uploader_idx ON imports (tenant_id, uploaded_by, created_at DESC);
    CREATE INDEX imports_pending_idx ON imports (tenant_id, status, created_at)
      WHERE status IN ('queued', 'running');
  `);

  await knex.raw(`
    CREATE TABLE import_files (
      import_id   uuid PRIMARY KEY,
      tenant_id   uuid NOT NULL,
      content     bytea NOT NULL,
      byte_size   integer NOT NULL CHECK (byte_size BETWEEN 1 AND 20971520),
      sha256      bytea NOT NULL CHECK (length(sha256) = 32),
      FOREIGN KEY (tenant_id, import_id) REFERENCES imports (tenant_id, id)
    );
  `);

  await knex.raw(`
    CREATE TABLE reports (
      id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      tenant_id            uuid NOT NULL,
      template_id          uuid NOT NULL,
      template_version_id  uuid NOT NULL,
      inspector_id         uuid NOT NULL,
      assignee_id          uuid,
      import_id            uuid,
      reference            text CHECK (length(reference) BETWEEN 1 AND 100),
      status               text NOT NULL DEFAULT 'draft'
                             CHECK (status IN ('draft', 'submitted', 'in_review', 'approved', 'rejected')),
      answers              jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(answers) = 'object'),
      version              integer NOT NULL DEFAULT 1 CHECK (version > 0),
      created_at           timestamptz(3) NOT NULL DEFAULT now(),
      updated_at           timestamptz(3) NOT NULL DEFAULT now(),
      submitted_at         timestamptz(3),
      decided_at           timestamptz(3),
      UNIQUE (tenant_id, id),
      UNIQUE (tenant_id, template_id, reference),
      FOREIGN KEY (tenant_id, template_id, template_version_id)
        REFERENCES template_versions (tenant_id, template_id, id),
      FOREIGN KEY (tenant_id, inspector_id) REFERENCES users (tenant_id, id),
      FOREIGN KEY (tenant_id, assignee_id)  REFERENCES users (tenant_id, id),
      FOREIGN KEY (tenant_id, import_id)    REFERENCES imports (tenant_id, id),
      CHECK ((status IN ('draft', 'submitted')) = (assignee_id IS NULL)),
      CHECK (status = 'draft' OR submitted_at IS NOT NULL),
      CHECK ((status IN ('approved', 'rejected')) = (decided_at IS NOT NULL))
    );

    -- Review queue indexes (R3–R7): every one ends in (submitted_at DESC, id DESC) for keyset paging.
    CREATE INDEX reports_queue_all_idx
      ON reports (tenant_id, submitted_at DESC, id DESC) WHERE status <> 'draft';
    CREATE INDEX reports_queue_status_idx
      ON reports (tenant_id, status, submitted_at DESC, id DESC) WHERE status <> 'draft';
    CREATE INDEX reports_assignee_idx
      ON reports (tenant_id, assignee_id, submitted_at DESC, id DESC) WHERE assignee_id IS NOT NULL;
    CREATE INDEX reports_queue_inspector_idx
      ON reports (tenant_id, inspector_id, submitted_at DESC, id DESC) WHERE status <> 'draft';
    CREATE INDEX reports_queue_template_idx
      ON reports (tenant_id, template_id, submitted_at DESC, id DESC) WHERE status <> 'draft';
    -- An inspector's own list, drafts included (R8).
    CREATE INDEX reports_inspector_created_idx
      ON reports (tenant_id, inspector_id, created_at DESC, id DESC);
    -- Field-value filter: answers @> '{"key": value}' (R9).
    CREATE INDEX reports_answers_idx ON reports USING gin (answers jsonb_path_ops);
  `);

  await knex.raw(`
    CREATE TABLE import_row_results (
      import_id   uuid NOT NULL,
      row_number  integer NOT NULL CHECK (row_number > 0),
      tenant_id   uuid NOT NULL,
      outcome     text NOT NULL CHECK (outcome IN ('created', 'failed', 'skipped')),
      reference   text,
      report_id   uuid,
      errors      jsonb,
      PRIMARY KEY (import_id, row_number),
      FOREIGN KEY (tenant_id, import_id) REFERENCES imports (tenant_id, id),
      FOREIGN KEY (tenant_id, report_id) REFERENCES reports (tenant_id, id),
      CHECK ((outcome = 'created') = (report_id IS NOT NULL)),
      CHECK ((outcome = 'failed')  = (errors IS NOT NULL))
    );
  `);
}

export async function down(knex) {
  await knex.raw('DROP TABLE import_row_results');
  await knex.raw('DROP TABLE reports');
  await knex.raw('DROP TABLE import_files');
  await knex.raw('DROP TABLE imports');
}
