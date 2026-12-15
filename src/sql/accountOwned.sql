-- CLIENT ONLY (pglite): not mirrored from backend/db/init.
--
-- Root quality controls and exports carry their account, but without the
-- key the server gives the column (04_createTables.sql). Every signed-in
-- user syncs every root quality control and export. The accounts shape
-- brings each user their own account and those of the projects they see
-- (shapeDefinitions.mjs) — the account that made another user's row is not
-- among them, and the companion syncs no account at all. With the key such
-- a row would be held back: the parked-rows guard (syncParkOrphanedRows.sql)
-- keeps a row whose parent is missing for five seconds and drops it then,
-- and where the guard does not know the key, the apply fails at commit and
-- the sync stops for good. The key is the server's: it takes an account's
-- rows with the account, and the sync brings the deletion.
--
-- This gives the column to a database made before it had it — a first run
-- and every later one run it, in the browser (SqlInitializer) and in the
-- companion (setupSchema) — and takes the key from one that got it from
-- createTables.sql. It runs after createTables.sql and before
-- syncParkOrphanedRows.sql, which is made from the catalog's keys.

ALTER TABLE qcs
ADD COLUMN IF NOT EXISTS account_id uuid DEFAULT NULL;
ALTER TABLE exports
ADD COLUMN IF NOT EXISTS account_id uuid DEFAULT NULL;
ALTER TABLE qcs DROP CONSTRAINT IF EXISTS qcs_account_id_fkey;
ALTER TABLE exports DROP CONSTRAINT IF EXISTS exports_account_id_fkey;
CREATE INDEX IF NOT EXISTS qcs_account_id_idx ON qcs USING btree(account_id);
CREATE INDEX IF NOT EXISTS exports_account_id_idx ON exports USING btree(account_id);
