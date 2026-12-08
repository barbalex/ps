-- Existing databases, including local clients. History mirrors the current
-- tables; pg_partman also needs the columns on its partition templates.
ALTER TABLE place_levels ADD COLUMN IF NOT EXISTS order_by text;
ALTER TABLE table_views ADD COLUMN IF NOT EXISTS order_by text;
ALTER TABLE IF EXISTS place_levels_history ADD COLUMN IF NOT EXISTS order_by text;
ALTER TABLE IF EXISTS table_views_history ADD COLUMN IF NOT EXISTS order_by text;
ALTER TABLE IF EXISTS partman.template_public_place_levels_history ADD COLUMN IF NOT EXISTS order_by text;
ALTER TABLE IF EXISTS partman.template_public_table_views_history ADD COLUMN IF NOT EXISTS order_by text;
