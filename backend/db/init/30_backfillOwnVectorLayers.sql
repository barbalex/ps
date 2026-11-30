-- 30_backfillOwnVectorLayers.sql
--
-- Brings every project's own vector layers in line with its place levels
-- (the rule: own_vector_layers_needed in 04_ownVectorLayers.sql), once:
-- seeds and imports write under electric.syncing, where the triggers
-- (29_ownVectorLayerTriggers.sql) stand back. Run after all seed data.
--
-- Also safe to apply to an existing server, as often as needed. Under
-- electric.syncing the write-permission triggers stand back, and
-- reconcile_own_vector_layers gives a new layer its display itself.
BEGIN;
SET LOCAL electric.syncing = 'true';
SELECT reconcile_own_vector_layers(project_id) FROM projects;
COMMIT;
