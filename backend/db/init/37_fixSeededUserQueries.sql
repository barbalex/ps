-- 37_fixSeededUserQueries.sql
--
-- Repairs the seeded exports and quality controls that still query the user
-- model of before the role tables: subproject_users and place_users are gone,
-- and project_users has neither user_id nor role. 09_seedQcs.sql and
-- 13_seedExports.sql seed the corrected queries, but they never overwrite the
-- sql of an existing row (it may have been edited), so an existing database
-- keeps the broken ones until this file runs.
--
-- Each statement matches only the fragment the old seed wrote: a fresh
-- database and a query someone rewrote are left alone. Safe to apply to an
-- existing server, as often as needed.
BEGIN;

-- electric.syncing: the write-permission trigger on qcs and exports asks for
-- a signed-in user, and this repair runs as the database owner.
SET LOCAL electric.syncing = 'true';

UPDATE exports
SET sql = replace(
  sql,
  '(SELECT count(*) FROM subproject_users su WHERE su.subproject_id = s.subproject_id) AS users',
  '(SELECT count(*) FROM subproject_roles sr WHERE sr.subproject_id = s.subproject_id) AS users'
)
WHERE sql LIKE '%FROM subproject_users su WHERE su.subproject_id = s.subproject_id%';

UPDATE exports
SET sql = replace(
  sql,
  '(SELECT count(*) FROM place_users pu WHERE pu.place_id = p.place_id) AS users',
  '(SELECT count(*) FROM place_roles pr WHERE pr.place_id = p.place_id) AS users'
)
WHERE sql LIKE '%FROM place_users pu WHERE pu.place_id = p.place_id%';

-- a project user without user is one who has not signed in yet
UPDATE qcs
SET
  name_de = 'Projekt-Benutzer ohne Anmeldung',
  name_en = 'Project users not signed in yet',
  name_fr = 'Utilisateurs de projet pas encore connectés',
  name_it = 'Utenti di progetto non ancora connessi',
  sql = replace(sql, '  AND pu.user_id IS NULL', '  AND pu.auth_user_id IS NULL')
WHERE name_de = 'Projekt-Benutzer ohne Benutzer'
  AND sql LIKE '%FROM project_users pu%AND pu.user_id IS NULL%'
  AND NOT EXISTS (
    SELECT 1 FROM qcs WHERE name_de = 'Projekt-Benutzer ohne Anmeldung'
  );

UPDATE qcs
SET sql = replace(sql, '  AND pu.role IS NULL', '  AND NOT EXISTS (SELECT 1
FROM project_roles pr
WHERE pr.project_user_id = pu.project_user_id
  AND pr.project_id = pu.project_id)')
WHERE name_de = 'Projekt-Benutzer ohne Rolle'
  AND sql LIKE '%FROM project_users pu%AND pu.role IS NULL%';

-- roles below the project have no members of their own to check any more;
-- their assignments go with them (qc_assignments cascades)
DELETE FROM qcs
WHERE name_de IN (
    'Teil-Projekt-Benutzer ohne Benutzer',
    'Teil-Projekt-Benutzer ohne Rolle',
    'Ort-Benutzer ohne Benutzer',
    'Ort-Benutzer ohne Rolle'
  )
  AND sql ~ '\m(subproject_users|place_users)\M';

COMMIT;
