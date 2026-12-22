-- 99_closePublicFunctions.sql
--
-- Makes every routine of this database private to its owner except where a
-- role is granted it. From here on the anonymous role executes nothing at all.
--
-- A function may be executed by PUBLIC unless someone revokes it.
-- 18_hardenFunctionPrivileges.sql revokes the permission helpers and meant to
-- do the same for everything else, looking for a PUBLIC entry in
-- acldefault('FUNCTION', owner). On PostgreSQL 18.7 that default holds the
-- owner alone, so nothing that was open matched. Measured on 22 December
-- 2026 on fresh databases and on the production one: 1081 routines outside
-- the system schemas answered the anonymous role, 914 of them in public, the
-- schema the API exposes — 809 of PostGIS, 39 of dblink and 65 of the app's
-- own, the SECURITY DEFINER oracle user_can_design_project among them. Each
-- of those 914 was an RPC of the API that needed no JWT.
--
-- It runs last of the init files and has to stay there: a routine created
-- later starts executable by PUBLIC on this server, and the default
-- privileges change nothing there (measured: ALTER DEFAULT PRIVILEGES ...
-- REVOKE EXECUTE ON FUNCTIONS leaves no default, and the next function is
-- open all the same). A function a later file adds is closed when this file
-- runs again; a file added to the init directory takes a number below 99.
--
-- Who keeps what:
-- - app_user, the signed-in API role: every function that runs as its caller
--   and that a write of its evaluates, found by rule below. It can do nothing
--   through one of those that its own policies do not allow. What runs as an
--   owner (SECURITY DEFINER) is granted where it is created and nowhere here.
-- - oapif_reader: the PostGIS functions the OGC API – Features service puts
--   into its SQL (backend/auth/oapifCore.mjs) and the operator of its bbox
--   filter. None of the rest of PostGIS: some of it reads the planner's
--   statistics of whatever table it is named.
-- - partman_user: the functions of pg_partman and pg_jobmon keep the explicit
--   grants their extensions give the role, and nothing else is taken from it:
--   its background worker runs the maintenance with the job monitor off. Two
--   functions of pg_partman are granted here as well: a database that was
--   updated to 5.5.1 leaves them to the owner alone where a fresh install
--   grants them, and the worker's own call reaches both.
-- - web_anon: nothing. Its one write, the error report, calls no function of
--   its own.
--
-- Applying it again is safe, and deploy-backend.sh refuses a database where
-- it has not run.

-- ─── Everything: private ───────────────────────────────────────────────────
-- every routine of every schema that is not the system's — procedures and
-- the functions an extension installed into public included

DO $$
DECLARE
  schema record;
BEGIN
  FOR schema IN
    SELECT nspname FROM pg_namespace
    WHERE nspname NOT LIKE 'pg\_%' AND nspname <> 'information_schema'
    ORDER BY nspname
  LOOP
    EXECUTE format('REVOKE EXECUTE ON ALL ROUTINES IN SCHEMA %I FROM PUBLIC', schema.nspname);
  END LOOP;
END$$;

-- ─── The signed-in role: what its writes evaluate as their caller ──────────
-- A default, a generated column, a check constraint, an index expression and
-- a policy are evaluated by the user who writes. So is a trigger function
-- that is SECURITY INVOKER, and every function such code calls. The API role
-- gets each of those: by rule, not by list, so that a helper added later
-- needs no entry here, and the browser's database, which holds helpers of
-- its own, closes the same way in the tests.

DO $$
DECLARE
  f record;
BEGIN
  FOR f IN
    WITH RECURSIVE
    -- what a writer's statement evaluates
    expressions AS (
      SELECT pg_get_expr(polqual, polrelid) AS text FROM pg_policy WHERE polqual IS NOT NULL
      UNION ALL
      SELECT pg_get_expr(polwithcheck, polrelid) FROM pg_policy WHERE polwithcheck IS NOT NULL
      UNION ALL
      SELECT pg_get_expr(adbin, adrelid) FROM pg_attrdef
      UNION ALL
      SELECT pg_get_expr(conbin, conrelid) FROM pg_constraint WHERE contype = 'c'
      UNION ALL
      SELECT pg_get_expr(indexprs, indrelid) FROM pg_index WHERE indexprs IS NOT NULL
    ),
    -- the functions those expressions name
    named AS (
      SELECT DISTINCT m.name[1] AS name
      FROM expressions CROSS JOIN LATERAL
        regexp_matches(expressions.text, '\m([a-z_][a-z0-9_]*)\s*\(', 'g') AS m(name)
    ),
    -- in a schema the API role may use, a function that runs as its caller
    caller AS (
      SELECT p.oid, p.proname, p.prosrc, p.proacl, p.proowner,
             p.prorettype = 'trigger'::regtype AS is_trigger
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE NOT p.prosecdef AND p.prokind = 'f'
        AND n.nspname NOT LIKE 'pg\_%' AND n.nspname <> 'information_schema'
        AND has_schema_privilege('app_user', n.oid, 'USAGE')
    ),
    -- where it starts: a function the expressions name, a trigger function
    -- that a table of the app carries, a function the API role holds a grant
    -- of from elsewhere in the init files — never anything an extension
    -- brought, pg_jobmon and PostGIS carry trigger functions of their own —
    -- and, from each of those, what its body calls
    reached AS (
      SELECT c.oid, c.prosrc, c.is_trigger
      FROM caller c
      WHERE NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = c.oid AND d.deptype = 'e')
        AND (
          c.proname IN (SELECT name FROM named)
          OR (c.is_trigger AND EXISTS (
            SELECT 1 FROM pg_trigger tg
            WHERE tg.tgfoid = c.oid
              AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = tg.tgrelid AND d.deptype = 'e')))
          OR EXISTS (
            SELECT 1 FROM aclexplode(coalesce(c.proacl, acldefault('FUNCTION', c.proowner))) a
            WHERE a.grantee = 'app_user'::regrole AND a.privilege_type = 'EXECUTE')
        )
      UNION
      SELECT c.oid, c.prosrc, c.is_trigger
      FROM reached r
      CROSS JOIN LATERAL regexp_matches(
        regexp_replace(r.prosrc, '--[^\n]*', '', 'g'),
        '\m([a-z_][a-z0-9_]*)\s*\(', 'g') AS m(name)
      JOIN caller c ON c.proname = m.name[1]
    )
    SELECT DISTINCT r.oid
    FROM reached r
    WHERE NOT r.is_trigger
    ORDER BY r.oid
  LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO app_user', f.oid::regprocedure);
  END LOOP;
END$$;

-- ─── The partition worker: two functions of its extension ──────────────────
-- pg_partman's run_maintenance calls partman_safe_obj_name itself, and every
-- partition it makes goes through inherit_parent_properties. A fresh install
-- of 5.5.1 grants both to partman_user; a database that was updated to it does
-- not — on production they carried the owner alone until 22 December 2026 and
-- were reachable through PUBLIC only. Without the extension there is nothing.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_partman') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION partman.inherit_parent_properties(text, text, text, text) TO partman_user';
    EXECUTE 'GRANT EXECUTE ON FUNCTION partman.partman_safe_obj_name(text) TO partman_user';
  END IF;
END$$;

-- ─── The OGC reader: what its SQL names ─────────────────────────────────────
-- a page of features, the box of a collection and the bbox filter

GRANT EXECUTE ON FUNCTION st_isempty(geometry) TO oapif_reader;
GRANT EXECUTE ON FUNCTION st_collectionextract(geometry, integer) TO oapif_reader;
GRANT EXECUTE ON FUNCTION st_numgeometries(geometry) TO oapif_reader;
GRANT EXECUTE ON FUNCTION st_geometryn(geometry, integer) TO oapif_reader;
GRANT EXECUTE ON FUNCTION st_asgeojson(geometry, integer, integer) TO oapif_reader;
GRANT EXECUTE ON FUNCTION st_makeenvelope(
  double precision, double precision, double precision, double precision,
  integer) TO oapif_reader;
-- ST_Extent gives a box2d; reading its corners goes through this cast
GRANT EXECUTE ON FUNCTION box3d(box2d) TO oapif_reader;
GRANT EXECUTE ON FUNCTION st_extent(geometry) TO oapif_reader;
GRANT EXECUTE ON FUNCTION st_xmin(box3d) TO oapif_reader;
GRANT EXECUTE ON FUNCTION st_ymin(box3d) TO oapif_reader;
GRANT EXECUTE ON FUNCTION st_xmax(box3d) TO oapif_reader;
GRANT EXECUTE ON FUNCTION st_ymax(box3d) TO oapif_reader;
-- the && of the bbox filter is this function
GRANT EXECUTE ON FUNCTION geometry_overlaps(geometry, geometry) TO oapif_reader;

-- refresh PostgREST's schema cache so the closed RPC endpoints disappear from
-- its function registry immediately (GRANT/REVOKE emit no DDL event)
NOTIFY pgrst, 'reload schema';
