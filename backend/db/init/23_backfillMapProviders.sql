-- Run after all seed data. Also safe to apply to an existing server (after
-- 08_mapProviders.sql), in a separate transaction; never synthesize rows on
-- receiving clients. A re-run gives every project the providers it lacks —
-- including a seeded one that was removed since.
BEGIN;
SET LOCAL electric.syncing = 'true';
SELECT provision_project_map_providers(project_id) FROM projects;
COMMIT;
