-- Scale data for query plans only (docs/BUILD_PLAN.md, Phase 8); never part of the seed.
--
-- Creates a tenant `scale` with 200,000 reports and their audit entries, in batches of 10,000, then
-- runs VACUUM (ANALYZE) so the planner sees real statistics. It copies the demo template and one
-- full set of demo answers from `acme`, so it needs the demo seed, and rows have a realistic size.
-- Runs once: if the tenant exists, it does nothing. To remove it: docker compose down -v.
--
-- Run as the owner, against the local stack:
--   docker compose exec -T db psql -v ON_ERROR_STOP=1 -U inspecthub_owner -d inspecthub \
--     < packages/db/scripts/generate-scale-data.sql
--
-- Every tenant table forces row-level security, also for the owner, so the script sets
-- app.tenant_id for the session before reading or writing a tenant's rows.
--
-- The data, by design:
--   status       10% draft, 25% submitted, 15% in_review, 35% approved, 15% rejected
--   created_at   spread over the last 365 days; submitted up to 2 days later, decided up to 3 days
--                after that (never in the future)
--   inspector    one of 20; reviewer (in_review, approved, rejected) one of 10
--   answers      the demo answers (61 fields), with roof_condition 50% good, 35% fair, 15% poor,
--                and roof_age_years varied
--   audit        report.created and report.draft_edited for every report, then report.submitted,
--                report.assigned and report.approved/rejected as its status implies: about 4.3
--                entries per report

SELECT setseed(0.42);  -- the same data on every run

DO $$
DECLARE
  acme        uuid;
  scale       uuid;
  hash        text;
  definition  jsonb;
  base        jsonb;
  admin_id    uuid;
  inspectors  uuid[];
  reviewers   uuid[];
  tpl         uuid;
  tv          uuid;
  batch_size  constant integer := 10000;
  batches     constant integer := 20;
BEGIN
  IF EXISTS (SELECT 1 FROM tenants WHERE code = 'scale') THEN
    RAISE NOTICE 'The scale tenant already exists; nothing to do.';
    RETURN;
  END IF;

  -- What to copy from the demo tenant: a password hash (so the scale users sign in with the demo
  -- password), the template's latest definition, and the answers of a complete demo report.
  SELECT id INTO STRICT acme FROM tenants WHERE code = 'acme';
  PERFORM set_config('app.tenant_id', acme::text, false);
  SELECT password_hash INTO STRICT hash FROM users WHERE email = 'admin@acme.test';
  SELECT tv.definition INTO STRICT definition
    FROM templates t JOIN template_versions tv
      ON tv.template_id = t.id AND tv.version = t.latest_version
    WHERE t.key = 'property_inspection';
  SELECT answers INTO STRICT base
    FROM reports WHERE status = 'approved' ORDER BY created_at LIMIT 1;

  INSERT INTO tenants (code, name) VALUES ('scale', 'Scale Test') RETURNING id INTO scale;
  PERFORM set_config('app.tenant_id', scale::text, false);

  INSERT INTO users (tenant_id, email, display_name, password_hash, role)
    VALUES (scale, 'admin@scale.test', 'Scale Admin', hash, 'admin')
    RETURNING id INTO admin_id;
  WITH added AS (
    INSERT INTO users (tenant_id, email, display_name, password_hash, role)
    SELECT scale, format('inspector%s@scale.test', i), format('Inspector %s', i), hash, 'inspector'
    FROM generate_series(1, 20) i
    RETURNING id
  ) SELECT array_agg(id) INTO inspectors FROM added;
  WITH added AS (
    INSERT INTO users (tenant_id, email, display_name, password_hash, role)
    SELECT scale, format('reviewer%s@scale.test', i), format('Reviewer %s', i), hash, 'reviewer'
    FROM generate_series(1, 10) i
    RETURNING id
  ) SELECT array_agg(id) INTO reviewers FROM added;

  INSERT INTO templates (tenant_id, key, name, latest_version, created_by)
    VALUES (scale, 'property_inspection', 'Property inspection', 1, admin_id)
    RETURNING id INTO tpl;
  INSERT INTO template_versions (tenant_id, template_id, version, definition, created_by)
    VALUES (scale, tpl, 1, definition, admin_id)
    RETURNING id INTO tv;
  COMMIT;

  FOR b IN 0 .. batches - 1 LOOP
    WITH draws AS (
      SELECT n, random() AS r_status, random() AS r_created, random() AS r_submit,
             random() AS r_decide, random() AS r_roof
      FROM generate_series(b * batch_size + 1, (b + 1) * batch_size) n
    ), shaped AS (
      SELECT n,
             CASE WHEN r_status < 0.10 THEN 'draft'
                  WHEN r_status < 0.35 THEN 'submitted'
                  WHEN r_status < 0.50 THEN 'in_review'
                  WHEN r_status < 0.85 THEN 'approved'
                  ELSE 'rejected' END AS status,
             now() - r_created * interval '365 days' AS created_at,
             r_submit, r_decide,
             CASE WHEN r_roof < 0.50 THEN 'good' WHEN r_roof < 0.85 THEN 'fair' ELSE 'poor' END AS roof
      FROM draws
    ), timed AS (
      SELECT s.*,
             CASE WHEN status <> 'draft'
                  THEN least(now(), created_at + r_submit * interval '48 hours') END AS submitted_at
      FROM shaped s
    ), rows AS (
      SELECT t.*,
             CASE WHEN status IN ('approved', 'rejected')
                  THEN least(now(), submitted_at + r_decide * interval '72 hours') END AS decided_at,
             inspectors[1 + (n * 7) % 20] AS inspector_id,
             CASE WHEN status IN ('in_review', 'approved', 'rejected')
                  THEN reviewers[1 + (n * 3) % 10] END AS assignee_id
      FROM timed t
    ), inserted AS (
      INSERT INTO reports (tenant_id, template_id, template_version_id, inspector_id, assignee_id,
                           reference, status, answers, version,
                           created_at, updated_at, submitted_at, decided_at)
      SELECT scale, tpl, tv, inspector_id, assignee_id,
             format('SCALE-%s', lpad(n::text, 6, '0')), status,
             base || jsonb_build_object('roof_condition', roof, 'roof_age_years', n % 80),
             CASE status WHEN 'draft' THEN 2 WHEN 'submitted' THEN 3 WHEN 'in_review' THEN 4 ELSE 5 END,
             created_at, coalesce(decided_at, submitted_at, created_at), submitted_at, decided_at
      FROM rows
      RETURNING id, inspector_id, assignee_id, status, created_at, submitted_at, decided_at
    )
    INSERT INTO audit_log (tenant_id, created_at, actor_id, entity_type, entity_id, action,
                           changes, reason)
    SELECT scale, e.at, e.actor, 'report', i.id, e.action, e.changes, e.reason
    FROM inserted i
    CROSS JOIN LATERAL (VALUES
      (i.created_at, i.inspector_id, 'report.created', NULL::jsonb, NULL::text),
      (i.created_at + interval '1 minute', i.inspector_id, 'report.draft_edited',
       '{"roof_condition": {"old": null, "new": "good"}}'::jsonb, NULL),
      (i.submitted_at, i.inspector_id, 'report.submitted',
       '{"status": {"old": "draft", "new": "submitted"}}'::jsonb, NULL),
      (i.submitted_at + (coalesce(i.decided_at, now()) - i.submitted_at) / 2, i.assignee_id,
       'report.assigned', '{"status": {"old": "submitted", "new": "in_review"}}'::jsonb, NULL),
      (i.decided_at, i.assignee_id,
       CASE i.status WHEN 'approved' THEN 'report.approved' ELSE 'report.rejected' END,
       jsonb_build_object('status', jsonb_build_object('old', 'in_review', 'new', i.status)),
       'Generated scale data.')
    ) AS e (at, actor, action, changes, reason)
    WHERE e.at IS NOT NULL                                          -- no submitted_at: a draft
      AND (e.action <> 'report.assigned' OR i.assignee_id IS NOT NULL);
    COMMIT;
    RAISE NOTICE 'batch % of % committed', b + 1, batches;
  END LOOP;
END
$$;

-- Fresh statistics and visibility map, as autovacuum would leave them in steady state.
VACUUM (ANALYZE) reports, audit_log, users, templates, template_versions;
