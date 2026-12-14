-- 38_assignmentProjectId.sql
--
-- A subproject's qc and export assignments carry their project too: the sync
-- shapes deliver assignments by project_id (backend/auth/shapeDefinitions.mjs)
-- and the role policies read them by it (31_rolePolicies.sql, kind
-- project_sub). Clients before 14 December 2026 wrote a subproject's
-- assignments with subproject_id alone: no browser received those rows, so
-- the subproject's run pages listed none of them, and the API could neither
-- update nor delete them.
--
-- The trigger takes project_id from the subproject whenever a row names one,
-- whatever the client sent; the backfill repairs the rows written before.
-- Root (both NULL) and project-level rows (subproject_id NULL) are untouched.
--
-- With project_id on a subproject's row, project_qc_assignments and
-- project_export_assignments can no longer be unique by project_id: one
-- project qc or export may be assigned to many subprojects. Their project
-- level stays unique through a partial index, here on the server only —
-- the clients' stale-unique sync guard knows constraints only, and the
-- server lets no duplicate through to them.
--
-- Safe to apply to an existing server, as often as needed.

ALTER TABLE project_qc_assignments
  DROP CONSTRAINT IF EXISTS project_qc_assignments_project_id_project_qc_id_key;
CREATE UNIQUE INDEX IF NOT EXISTS project_qc_assignments_project_level_key
  ON project_qc_assignments (project_id, project_qc_id)
  WHERE subproject_id IS NULL;

ALTER TABLE project_export_assignments
  DROP CONSTRAINT IF EXISTS project_export_assignments_project_id_project_exports_id_key;
CREATE UNIQUE INDEX IF NOT EXISTS project_export_assignments_project_level_key
  ON project_export_assignments (project_id, project_exports_id)
  WHERE subproject_id IS NULL;

-- SECURITY DEFINER: the lookup must not depend on what the writer's policies
-- let it read of subprojects — the write checks decide whether the row may
-- be written at all
CREATE OR REPLACE FUNCTION assignments_set_project_id()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.subproject_id IS NOT NULL THEN
    NEW.project_id := COALESCE(
      (SELECT sp.project_id FROM subprojects sp
       WHERE sp.subproject_id = NEW.subproject_id),
      NEW.project_id
    );
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER assignments_set_project_id_trigger
BEFORE INSERT OR UPDATE OF project_id, subproject_id ON qc_assignments
FOR EACH ROW
EXECUTE FUNCTION assignments_set_project_id();

CREATE OR REPLACE TRIGGER assignments_set_project_id_trigger
BEFORE INSERT OR UPDATE OF project_id, subproject_id ON export_assignments
FOR EACH ROW
EXECUTE FUNCTION assignments_set_project_id();

CREATE OR REPLACE TRIGGER assignments_set_project_id_trigger
BEFORE INSERT OR UPDATE OF project_id, subproject_id ON project_qc_assignments
FOR EACH ROW
EXECUTE FUNCTION assignments_set_project_id();

CREATE OR REPLACE TRIGGER assignments_set_project_id_trigger
BEFORE INSERT OR UPDATE OF project_id, subproject_id ON project_export_assignments
FOR EACH ROW
EXECUTE FUNCTION assignments_set_project_id();

-- electric.syncing: the write-permission trigger asks for a signed-in user,
-- and this repair runs as the database owner. The rows then enter the
-- project's shapes, and Electric delivers them to its members.
BEGIN;
SET LOCAL electric.syncing = 'true';

UPDATE qc_assignments a
SET project_id = sp.project_id
FROM subprojects sp
WHERE sp.subproject_id = a.subproject_id
  AND a.project_id IS DISTINCT FROM sp.project_id;

UPDATE export_assignments a
SET project_id = sp.project_id
FROM subprojects sp
WHERE sp.subproject_id = a.subproject_id
  AND a.project_id IS DISTINCT FROM sp.project_id;

UPDATE project_qc_assignments a
SET project_id = sp.project_id
FROM subprojects sp
WHERE sp.subproject_id = a.subproject_id
  AND a.project_id IS DISTINCT FROM sp.project_id;

UPDATE project_export_assignments a
SET project_id = sp.project_id
FROM subprojects sp
WHERE sp.subproject_id = a.subproject_id
  AND a.project_id IS DISTINCT FROM sp.project_id;

COMMIT;
