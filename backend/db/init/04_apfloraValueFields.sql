-- Additive upgrade for existing databases; history parents propagate to their
-- partitions. Fresh databases get the columns from createTables.
ALTER TABLE IF EXISTS list_values ADD COLUMN IF NOT EXISTS sort integer DEFAULT NULL;
ALTER TABLE IF EXISTS list_values_history ADD COLUMN IF NOT EXISTS sort integer DEFAULT NULL;
ALTER TABLE IF EXISTS check_taxa ADD COLUMN IF NOT EXISTS data jsonb DEFAULT NULL;
ALTER TABLE IF EXISTS check_taxa_history ADD COLUMN IF NOT EXISTS data jsonb DEFAULT NULL;
