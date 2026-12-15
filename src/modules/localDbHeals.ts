/**
 * The statements SqlInitializer runs on an existing local database that are
 * not files of their own: the two dedup scans and the long healing script.
 * They live outside the component so that the import of a user data export
 * (src/modules/userDump/upgradeSteps.ts) runs the same statements, as the
 * same text, on the database it loads such a file into. The initializer's
 * stamp hashes them unchanged.
 */

// remove duplicate layer_presentations per vector_layer_id or wms_layer_id
// (the old insert triggers created rows without operations — they never
// synced client-side and raced the client's own rows into duplicates).
// Keeps the active row first, then the newest.
export const dedupLayerPresentationsSql = `
            DELETE FROM layer_presentations
            WHERE layer_presentation_id NOT IN (
              SELECT DISTINCT ON (vector_layer_id) layer_presentation_id
              FROM layer_presentations
              WHERE vector_layer_id IS NOT NULL
              ORDER BY vector_layer_id, active DESC, layer_presentation_id
            )
            AND vector_layer_id IS NOT NULL;

            DELETE FROM layer_presentations
            WHERE layer_presentation_id NOT IN (
              SELECT DISTINCT ON (wms_layer_id) layer_presentation_id
              FROM layer_presentations
              WHERE wms_layer_id IS NOT NULL
              ORDER BY wms_layer_id, active DESC, layer_presentation_id
            )
            AND wms_layer_id IS NOT NULL;
          `

// remove duplicate service layers per (service, name), keeping the newest
// row (uuidv7 orders by creation time): created by racing capabilities
// fetches (the fetch button in two tabs, or on two devices); the unique
// index in createTables.sql prevents new ones, but existing local databases
// need the duplicates gone before the index can be created
export const dedupServiceLayersSql = `
            DO $$
            BEGIN
              IF to_regclass('public.wms_service_layers') IS NOT NULL THEN
                DELETE FROM wms_service_layers a
                USING wms_service_layers b
                WHERE a.wms_service_layer_id < b.wms_service_layer_id
                  AND a.wms_service_id = b.wms_service_id
                  AND a.name = b.name;
                CREATE UNIQUE INDEX IF NOT EXISTS wms_service_layers_service_name_idx
                  ON wms_service_layers (wms_service_id, name);
              END IF;
              IF to_regclass('public.wfs_service_layers') IS NOT NULL THEN
                DELETE FROM wfs_service_layers a
                USING wfs_service_layers b
                WHERE a.wfs_service_layer_id < b.wfs_service_layer_id
                  AND a.wfs_service_id = b.wfs_service_id
                  AND a.name = b.name;
                CREATE UNIQUE INDEX IF NOT EXISTS wfs_service_layers_service_name_idx
                  ON wfs_service_layers (wfs_service_id, name);
              END IF;
            END $$;
          `

// heals local databases created before the schema caught up: column
// renames, added columns, label triggers — extracted verbatim, previously
// inline below
export const healExistingDbSql = `
            -- the users→roles rename (2026-08) missed these flag columns;
            -- heal local databases created before the schema caught up
            DO $$
            BEGIN
              IF EXISTS (
                SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'projects'
                  AND column_name = 'subproject_users_in_subproject'
              ) AND NOT EXISTS (
                SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'projects'
                  AND column_name = 'subproject_roles_in_subproject'
              ) THEN
                ALTER TABLE projects RENAME COLUMN subproject_users_in_subproject TO subproject_roles_in_subproject;
              END IF;
              IF EXISTS (
                SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'place_levels'
                  AND column_name = 'place_users_in_place'
              ) AND NOT EXISTS (
                SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'place_levels'
                  AND column_name = 'place_roles_in_place'
              ) THEN
                ALTER TABLE place_levels RENAME COLUMN place_users_in_place TO place_roles_in_place;
              END IF;
              IF EXISTS (
                SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'projects_history'
                  AND column_name = 'subproject_users_in_subproject'
              ) THEN
                ALTER TABLE projects_history RENAME COLUMN subproject_users_in_subproject TO subproject_roles_in_subproject;
              END IF;
              IF EXISTS (
                SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'place_levels_history'
                  AND column_name = 'place_users_in_place'
              ) THEN
                ALTER TABLE place_levels_history RENAME COLUMN place_users_in_place TO place_roles_in_place;
              END IF;
            END $$;
            ALTER TABLE IF EXISTS auth_sessions ADD COLUMN IF NOT EXISTS sys_period tstzrange DEFAULT NULL;
            -- charts gained the project-level template flag (2026-09);
            -- heal local databases created before the schema caught up.
            -- charts_history is created via LIKE charts, so it needs the
            -- column too or the versioning trigger breaks on chart updates
            ALTER TABLE IF EXISTS charts ADD COLUMN IF NOT EXISTS for_subprojects boolean NOT NULL DEFAULT FALSE;
            -- reports can point at the design they were created with (2026-09)
            ALTER TABLE IF EXISTS subproject_reports ADD COLUMN IF NOT EXISTS subproject_report_design_id uuid DEFAULT NULL;
            ALTER TABLE IF EXISTS charts_history ADD COLUMN IF NOT EXISTS for_subprojects boolean NOT NULL DEFAULT FALSE;
            -- chart subject tables gained the taxa quantity tables (2026-09);
            -- heal local databases created before the schema caught up.
            -- NB: ADD VALUE has no "IF EXISTS" form for the type itself
            ALTER TYPE chart_subject_table_names_enum ADD VALUE IF NOT EXISTS 'check_taxa' BEFORE 'actions';
            ALTER TYPE chart_subject_table_names_enum ADD VALUE IF NOT EXISTS 'action_taxa' AFTER 'action_quantities';
            ALTER TABLE IF EXISTS auth_accounts ADD COLUMN IF NOT EXISTS sys_period tstzrange DEFAULT NULL;
            ALTER TABLE IF EXISTS auth_accounts DROP CONSTRAINT IF EXISTS auth_accounts_user_id_fkey;
            ALTER TABLE IF EXISTS auth_accounts
              ADD CONSTRAINT auth_accounts_user_id_fkey
              FOREIGN KEY (user_id) REFERENCES users(user_id)
              ON DELETE CASCADE ON UPDATE NO ACTION
              DEFERRABLE INITIALLY DEFERRED;
            ALTER TABLE IF EXISTS accounts DROP CONSTRAINT IF EXISTS accounts_user_id_fkey;
            ALTER TABLE IF EXISTS accounts
              ADD CONSTRAINT accounts_user_id_fkey
              FOREIGN KEY (user_id) REFERENCES users(user_id)
              ON DELETE CASCADE ON UPDATE NO ACTION
              DEFERRABLE INITIALLY DEFERRED;
            ALTER TABLE IF EXISTS auth_verifications ADD COLUMN IF NOT EXISTS sys_period tstzrange DEFAULT NULL;
            CREATE TABLE IF NOT EXISTS auth_passkeys(
              auth_passkey_id uuid PRIMARY KEY DEFAULT uuidv7(),
              name text DEFAULT NULL,
              public_key text NOT NULL,
              user_id uuid NOT NULL REFERENCES users(user_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
              credential_id text NOT NULL,
              counter integer NOT NULL DEFAULT 0,
              device_type text NOT NULL,
              backed_up boolean NOT NULL DEFAULT FALSE,
              transports text DEFAULT NULL,
              aaguid text DEFAULT NULL,
              sys_period tstzrange DEFAULT NULL,
              created_at timestamptz NOT NULL DEFAULT now(),
              updated_at timestamptz NOT NULL DEFAULT now()
            );
            ALTER TABLE IF EXISTS auth_passkeys ADD COLUMN IF NOT EXISTS sys_period tstzrange DEFAULT NULL;
            CREATE INDEX IF NOT EXISTS auth_passkeys_user_id_idx ON auth_passkeys USING btree(user_id);
            CREATE UNIQUE INDEX IF NOT EXISTS auth_passkeys_credential_id_idx ON auth_passkeys USING btree(credential_id);
            ALTER TABLE IF EXISTS subproject_taxa ADD COLUMN IF NOT EXISTS sys_period tstzrange DEFAULT NULL;
            ALTER TABLE IF EXISTS units ADD COLUMN IF NOT EXISTS sys_period tstzrange DEFAULT NULL;
            ALTER TABLE IF EXISTS messages ADD COLUMN IF NOT EXISTS sys_period tstzrange DEFAULT NULL;
            ALTER TABLE IF EXISTS user_messages ADD COLUMN IF NOT EXISTS sys_period tstzrange DEFAULT NULL;
            ALTER TABLE IF EXISTS field_types ADD COLUMN IF NOT EXISTS sys_period tstzrange DEFAULT NULL;
            ALTER TABLE IF EXISTS widget_types ADD COLUMN IF NOT EXISTS sys_period tstzrange DEFAULT NULL;
            ALTER TABLE IF EXISTS widgets_for_fields ADD COLUMN IF NOT EXISTS sys_period tstzrange DEFAULT NULL;
            ALTER TABLE IF EXISTS fields ADD COLUMN IF NOT EXISTS sys_period tstzrange DEFAULT NULL;
            ALTER TABLE IF EXISTS field_sorts ADD COLUMN IF NOT EXISTS sys_period tstzrange DEFAULT NULL;
            ALTER TABLE IF EXISTS vector_layer_geoms ADD COLUMN IF NOT EXISTS sys_period tstzrange DEFAULT NULL;
            ALTER TABLE IF EXISTS layer_presentations ADD COLUMN IF NOT EXISTS sys_period tstzrange DEFAULT NULL;
            ALTER TABLE IF EXISTS layer_presentations ADD COLUMN IF NOT EXISTS cluster_markers boolean NOT NULL DEFAULT TRUE;
            ALTER TABLE IF EXISTS layer_presentations ADD COLUMN IF NOT EXISTS project_id uuid DEFAULT NULL REFERENCES projects(project_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED;
            CREATE INDEX IF NOT EXISTS layer_presentations_project_id_idx ON layer_presentations USING btree(project_id);
            UPDATE layer_presentations SET project_id = wl.project_id FROM wms_layers wl WHERE layer_presentations.wms_layer_id = wl.wms_layer_id AND layer_presentations.project_id IS NULL;
            UPDATE layer_presentations SET project_id = vl.project_id FROM vector_layers vl WHERE layer_presentations.vector_layer_id = vl.vector_layer_id AND layer_presentations.project_id IS NULL;
            ALTER TABLE IF EXISTS crs ADD COLUMN IF NOT EXISTS sys_period tstzrange DEFAULT NULL;
            -- composite indices for the nav-data queries (2026-11): fresh
            -- databases get them from createTables.sql
            CREATE INDEX IF NOT EXISTS place_levels_project_id_level_idx ON place_levels USING btree(project_id, level);
            CREATE INDEX IF NOT EXISTS charts_project_id_for_subprojects_idx ON charts USING btree(project_id, for_subprojects);
            -- a subproject's assignments carry their project (2026-12), so
            -- a project qc or export assigned to two subprojects shares one
            -- (project_id, x): the old key would refuse the second. Before
            -- syncReplaceStaleUniqueRows below, which then forgets the key
            ALTER TABLE IF EXISTS project_qc_assignments DROP CONSTRAINT IF EXISTS project_qc_assignments_project_id_project_qc_id_key;
            ALTER TABLE IF EXISTS project_export_assignments DROP CONSTRAINT IF EXISTS project_export_assignments_project_id_project_exports_id_key;
            ALTER TABLE IF EXISTS places ADD COLUMN IF NOT EXISTS name text DEFAULT NULL;
            ALTER TABLE IF EXISTS places ADD COLUMN IF NOT EXISTS gps_accuracy_m double precision;
            ALTER TABLE IF EXISTS checks ADD COLUMN IF NOT EXISTS gps_accuracy_m double precision;
            ALTER TABLE IF EXISTS actions ADD COLUMN IF NOT EXISTS gps_accuracy_m double precision;
            ALTER TABLE IF EXISTS places_history ADD COLUMN IF NOT EXISTS gps_accuracy_m double precision;
            ALTER TABLE IF EXISTS checks_history ADD COLUMN IF NOT EXISTS gps_accuracy_m double precision;
            ALTER TABLE IF EXISTS actions_history ADD COLUMN IF NOT EXISTS gps_accuracy_m double precision;
            -- wms_service_layers gained the WGS84 extent for zoom-to-layer
            -- (2026-11); heal local databases created before the schema
            -- caught up
            ALTER TABLE IF EXISTS wms_service_layers ADD COLUMN IF NOT EXISTS extent jsonb DEFAULT NULL;
            -- offline file availability (2026-11): heal local databases
            -- created before the schema caught up. files syncs the offline
            -- column via Electric — without it the shape would fail to apply
            ALTER TABLE IF EXISTS files ADD COLUMN IF NOT EXISTS offline boolean DEFAULT FALSE;
            ALTER TABLE IF EXISTS place_levels ADD COLUMN IF NOT EXISTS place_files_offline boolean DEFAULT FALSE;
            ALTER TABLE IF EXISTS place_levels ADD COLUMN IF NOT EXISTS action_files_offline boolean DEFAULT FALSE;
            ALTER TABLE IF EXISTS place_levels ADD COLUMN IF NOT EXISTS check_files_offline boolean DEFAULT FALSE;
            -- tile layers (2026-11): project-owned raster xyz tile layers,
            -- background ones feed the Hintergrundkarte section. fresh
            -- databases get them from createTables.sql
            CREATE TABLE IF NOT EXISTS tile_layers(
              tile_layer_id uuid PRIMARY KEY DEFAULT uuidv7(),
              project_id uuid NOT NULL REFERENCES projects(project_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
              label text DEFAULT NULL,
              url_template text DEFAULT NULL,
              subdomains jsonb DEFAULT NULL,
              max_native_zoom integer DEFAULT NULL,
              attribution text DEFAULT NULL,
              is_background boolean DEFAULT FALSE,
              sys_period tstzrange DEFAULT NULL,
              created_at timestamptz NOT NULL DEFAULT now(),
              updated_at timestamptz NOT NULL DEFAULT now(),
              updated_by text DEFAULT NULL
            );
            CREATE INDEX IF NOT EXISTS tile_layers_project_id_idx ON tile_layers USING btree(project_id);
            CREATE INDEX IF NOT EXISTS tile_layers_label_idx ON tile_layers USING btree(label);
            ALTER TABLE IF EXISTS layer_presentations ADD COLUMN IF NOT EXISTS tile_layer_id uuid DEFAULT NULL REFERENCES tile_layers(tile_layer_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED;
            CREATE INDEX IF NOT EXISTS layer_presentations_tile_layer_id_idx ON layer_presentations USING btree(tile_layer_id);
            -- offline maps (2026-12): what a project declares its tile, wms
            -- and wfs providers allow (offline-maps-proposal.md, D6). The
            -- history tables are created LIKE the tables, so an existing
            -- database needs the columns on both
            ALTER TABLE IF EXISTS tile_layers ADD COLUMN IF NOT EXISTS offline_allowed boolean DEFAULT FALSE;
            ALTER TABLE IF EXISTS tile_layers ADD COLUMN IF NOT EXISTS offline_max_days integer DEFAULT NULL;
            ALTER TABLE IF EXISTS tile_layers ADD COLUMN IF NOT EXISTS offline_max_zoom integer DEFAULT NULL;
            ALTER TABLE IF EXISTS tile_layers ADD COLUMN IF NOT EXISTS offline_max_tiles integer DEFAULT NULL;
            ALTER TABLE IF EXISTS tile_layers_history ADD COLUMN IF NOT EXISTS offline_allowed boolean DEFAULT FALSE;
            ALTER TABLE IF EXISTS tile_layers_history ADD COLUMN IF NOT EXISTS offline_max_days integer DEFAULT NULL;
            ALTER TABLE IF EXISTS tile_layers_history ADD COLUMN IF NOT EXISTS offline_max_zoom integer DEFAULT NULL;
            ALTER TABLE IF EXISTS tile_layers_history ADD COLUMN IF NOT EXISTS offline_max_tiles integer DEFAULT NULL;
            ALTER TABLE IF EXISTS wms_services ADD COLUMN IF NOT EXISTS offline_allowed boolean DEFAULT FALSE;
            ALTER TABLE IF EXISTS wms_services ADD COLUMN IF NOT EXISTS offline_max_days integer DEFAULT NULL;
            ALTER TABLE IF EXISTS wms_services ADD COLUMN IF NOT EXISTS offline_max_zoom integer DEFAULT NULL;
            ALTER TABLE IF EXISTS wms_services ADD COLUMN IF NOT EXISTS offline_max_tiles integer DEFAULT NULL;
            ALTER TABLE IF EXISTS wms_services_history ADD COLUMN IF NOT EXISTS offline_allowed boolean DEFAULT FALSE;
            ALTER TABLE IF EXISTS wms_services_history ADD COLUMN IF NOT EXISTS offline_max_days integer DEFAULT NULL;
            ALTER TABLE IF EXISTS wms_services_history ADD COLUMN IF NOT EXISTS offline_max_zoom integer DEFAULT NULL;
            ALTER TABLE IF EXISTS wms_services_history ADD COLUMN IF NOT EXISTS offline_max_tiles integer DEFAULT NULL;
            ALTER TABLE IF EXISTS wfs_services ADD COLUMN IF NOT EXISTS offline_allowed boolean DEFAULT FALSE;
            ALTER TABLE IF EXISTS wfs_services ADD COLUMN IF NOT EXISTS offline_max_days integer DEFAULT NULL;
            ALTER TABLE IF EXISTS wfs_services_history ADD COLUMN IF NOT EXISTS offline_allowed boolean DEFAULT FALSE;
            ALTER TABLE IF EXISTS wfs_services_history ADD COLUMN IF NOT EXISTS offline_max_days integer DEFAULT NULL;

            CREATE OR REPLACE FUNCTION subproject_taxon_label_trigger()
            RETURNS TRIGGER AS $$
            DECLARE
              is_syncing BOOLEAN;
              taxon_name TEXT;
              _taxonomy_id uuid;
              taxonomy_name TEXT;
            BEGIN
              SELECT COALESCE(NULLIF(current_setting('electric.syncing', true), ''), 'false')::boolean INTO is_syncing;
              IF is_syncing THEN
                RETURN OLD;
              END IF;

              IF NEW.taxon_id IS NULL THEN
                taxon_name := NULL;
              ELSE
                SELECT taxa.name INTO taxon_name FROM taxa WHERE taxa.taxon_id = NEW.taxon_id;
              END IF;

              IF NEW.taxon_id IS NULL THEN
                _taxonomy_id := NULL;
              ELSE
                SELECT taxa.taxonomy_id INTO _taxonomy_id FROM taxa WHERE taxa.taxon_id = NEW.taxon_id;
              END IF;

              IF _taxonomy_id IS NULL THEN
                taxonomy_name := NULL;
              ELSE
                SELECT taxonomies.name INTO taxonomy_name FROM taxonomies WHERE taxonomies.taxonomy_id = _taxonomy_id;
              END IF;

              UPDATE subproject_taxa
                SET label = (
                  CASE
                    WHEN taxon_name is null THEN NEW.subproject_taxon_id::text
                    ELSE taxonomy_name || ': ' || taxon_name
                  END
                )
              WHERE subproject_taxon_id = NEW.subproject_taxon_id;

              RETURN NEW;
            END;
            $$ LANGUAGE plpgsql;

            DROP TRIGGER IF EXISTS subproject_taxon_label_trigger ON subproject_taxa;

            CREATE TRIGGER subproject_taxon_label_trigger
            AFTER INSERT OR UPDATE OF taxon_id ON subproject_taxa
            FOR EACH ROW
            EXECUTE PROCEDURE subproject_taxon_label_trigger();

            CREATE OR REPLACE FUNCTION check_taxon_label_trigger()
            RETURNS TRIGGER AS $$
            DECLARE
              is_syncing BOOLEAN;
              _taxon_name TEXT;
              _taxonomy_id uuid;
              _taxonomy_name TEXT;
            BEGIN
              SELECT COALESCE(NULLIF(current_setting('electric.syncing', true), ''), 'false')::boolean INTO is_syncing;
              IF is_syncing THEN
                RETURN OLD;
              END IF;

              IF NEW.taxon_id IS NULL THEN
                _taxon_name := NULL;
              ELSE
                SELECT taxa.name INTO _taxon_name FROM taxa WHERE taxa.taxon_id = NEW.taxon_id;
              END IF;

              IF NEW.taxon_id IS NULL THEN
                _taxonomy_id := NULL;
              ELSE
                SELECT taxa.taxonomy_id INTO _taxonomy_id FROM taxa WHERE taxa.taxon_id = NEW.taxon_id;
              END IF;

              IF _taxonomy_id IS NULL THEN
                _taxonomy_name := NULL;
              ELSE
                SELECT taxonomies.name INTO _taxonomy_name FROM taxonomies WHERE taxonomies.taxonomy_id = _taxonomy_id;
              END IF;

              UPDATE check_taxa
                SET label = (
                  CASE
                    WHEN _taxon_name is null THEN NEW.check_taxon_id::text
                    WHEN _taxonomy_name is null THEN NEW.check_taxon_id::text
                    ELSE _taxonomy_name || ': ' || _taxon_name
                  END
                )
              WHERE check_taxon_id = NEW.check_taxon_id;

              RETURN NEW;
            END;
            $$ LANGUAGE plpgsql;

            DROP TRIGGER IF EXISTS check_taxon_label_trigger ON check_taxa;

            CREATE TRIGGER check_taxon_label_trigger
            AFTER UPDATE OF taxon_id OR INSERT ON check_taxa
            FOR EACH ROW
            EXECUTE PROCEDURE check_taxon_label_trigger();

            CREATE OR REPLACE FUNCTION action_taxon_label_trigger()
            RETURNS TRIGGER AS $$
            DECLARE
              is_syncing BOOLEAN;
              _taxon_name TEXT;
              _taxonomy_id uuid;
              _taxonomy_name TEXT;
            BEGIN
              SELECT COALESCE(NULLIF(current_setting('electric.syncing', true), ''), 'false')::boolean INTO is_syncing;
              IF is_syncing THEN
                RETURN OLD;
              END IF;

              IF NEW.taxon_id IS NULL THEN
                _taxon_name := NULL;
              ELSE
                SELECT taxa.name INTO _taxon_name FROM taxa WHERE taxa.taxon_id = NEW.taxon_id;
              END IF;

              IF NEW.taxon_id IS NULL THEN
                _taxonomy_id := NULL;
              ELSE
                SELECT taxa.taxonomy_id INTO _taxonomy_id FROM taxa WHERE taxa.taxon_id = NEW.taxon_id;
              END IF;

              IF _taxonomy_id IS NULL THEN
                _taxonomy_name := NULL;
              ELSE
                SELECT taxonomies.name INTO _taxonomy_name FROM taxonomies WHERE taxonomies.taxonomy_id = _taxonomy_id;
              END IF;

              UPDATE action_taxa
                SET label = (
                  CASE
                    WHEN _taxon_name is null THEN NEW.action_taxon_id::text
                    WHEN _taxonomy_name is null THEN NEW.action_taxon_id::text
                    ELSE _taxonomy_name || ': ' || _taxon_name
                  END
                )
              WHERE action_taxon_id = NEW.action_taxon_id;

              RETURN NEW;
            END;
            $$ LANGUAGE plpgsql;

            DROP TRIGGER IF EXISTS action_taxon_label_trigger ON action_taxa;

            CREATE TRIGGER action_taxon_label_trigger
            AFTER UPDATE OF taxon_id OR INSERT ON action_taxa
            FOR EACH ROW
            EXECUTE PROCEDURE action_taxon_label_trigger();

            CREATE OR REPLACE FUNCTION accounts_projects_label_trigger()
            RETURNS TRIGGER AS $$
            DECLARE
              is_syncing BOOLEAN;
            BEGIN
              SELECT COALESCE(NULLIF(current_setting('electric.syncing', true), ''), 'false')::boolean INTO is_syncing;
              IF is_syncing THEN
                RETURN OLD;
              END IF;

              UPDATE projects
                SET label = CASE
                  WHEN NEW.projects_label_by is null THEN projects.name
                  WHEN NEW.projects_label_by = 'name' THEN projects.name
                  ELSE coalesce(projects.data ->> NEW.projects_label_by, projects.project_id::text)
                END
              WHERE projects.account_id = NEW.account_id;

              RETURN NEW;
            END;
            $$ LANGUAGE plpgsql;

            DROP TRIGGER IF EXISTS accounts_projects_label_trigger ON accounts;

            CREATE TRIGGER accounts_projects_label_trigger
            AFTER UPDATE OF projects_label_by ON accounts
            FOR EACH ROW
            EXECUTE PROCEDURE accounts_projects_label_trigger();

            CREATE OR REPLACE FUNCTION projects_places_label_trigger()
            RETURNS TRIGGER AS $$
            DECLARE
              is_syncing BOOLEAN;
            BEGIN
              SELECT COALESCE(NULLIF(current_setting('electric.syncing', true), ''), 'false')::boolean INTO is_syncing;
              IF is_syncing THEN
                RETURN OLD;
              END IF;

              UPDATE places
                SET label = CASE
                  WHEN NEW.places_label_by = 'id' THEN places.place_id::text
                  WHEN NEW.places_label_by = 'level' THEN places.level::text
                  WHEN NEW.places_label_by = 'name' THEN coalesce(nullif(places.name, ''), places.place_id::text)
                  WHEN places.data -> NEW.places_label_by is null THEN places.place_id::text
                  ELSE places.data ->> NEW.places_label_by
                END
              WHERE places.subproject_id IN (
                SELECT subprojects.subproject_id
                FROM subprojects
                WHERE subprojects.project_id = NEW.project_id
              );

              RETURN NEW;
            END;
            $$ LANGUAGE plpgsql;

            DROP TRIGGER IF EXISTS projects_places_label_trigger ON projects;

            CREATE TRIGGER projects_places_label_trigger
            AFTER UPDATE OF places_label_by ON projects
            FOR EACH ROW
            EXECUTE PROCEDURE projects_places_label_trigger();

            CREATE OR REPLACE FUNCTION places_label_trigger()
            RETURNS TRIGGER AS $$
            DECLARE
              is_syncing BOOLEAN;
              _project_id uuid;
              _project_places_label_by TEXT;
            BEGIN
              SELECT COALESCE(NULLIF(current_setting('electric.syncing', true), ''), 'false')::boolean INTO is_syncing;
              IF is_syncing THEN
                RETURN OLD;
              END IF;

              IF NEW.subproject_id IS NULL THEN
                _project_id := NULL;
              ELSE
                SELECT subprojects.project_id INTO _project_id FROM subprojects WHERE subprojects.subproject_id = NEW.subproject_id;
              END IF;

              IF _project_id IS NULL THEN
                _project_places_label_by := NULL;
              ELSE
                SELECT projects.places_label_by INTO _project_places_label_by FROM projects WHERE projects.project_id = _project_id;
              END IF;

              UPDATE places
                SET label = CASE
                  WHEN _project_places_label_by is null THEN places.place_id::text
                  WHEN _project_places_label_by = 'id' THEN places.place_id::text
                  WHEN _project_places_label_by = 'level' THEN places.level::text
                  WHEN _project_places_label_by = 'name' THEN coalesce(nullif(places.name, ''), places.place_id::text)
                  WHEN places.data -> _project_places_label_by is null THEN places.place_id::text
                  ELSE places.data ->> _project_places_label_by
                END
              WHERE places.place_id = NEW.place_id;

              RETURN NEW;
            END;
            $$ LANGUAGE plpgsql;

            DROP TRIGGER IF EXISTS places_label_trigger ON places;

            CREATE TRIGGER places_label_trigger
            AFTER INSERT OR UPDATE OF level, name, data ON places
            FOR EACH ROW
            EXECUTE PROCEDURE places_label_trigger();

            CREATE OR REPLACE FUNCTION projects_goals_label_trigger()
            RETURNS TRIGGER AS $$
            DECLARE
              is_syncing BOOLEAN;
            BEGIN
              SELECT COALESCE(NULLIF(current_setting('electric.syncing', true), ''), 'false')::boolean INTO is_syncing;
              IF is_syncing THEN
                RETURN OLD;
              END IF;

              UPDATE goals
                SET label = CASE
                  WHEN NEW.goals_label_by = 'id' THEN goals.goal_id::text
                  WHEN goals.data -> NEW.goals_label_by is null THEN goals.goal_id::text
                  ELSE goals.data ->> NEW.goals_label_by
                END
              WHERE goals.subproject_id IN (
                SELECT subprojects.subproject_id
                FROM subprojects
                WHERE subprojects.project_id = NEW.project_id
              );

              RETURN NEW;
            END;
            $$ LANGUAGE plpgsql;

            DROP TRIGGER IF EXISTS projects_goals_label_trigger ON projects;

            CREATE TRIGGER projects_goals_label_trigger
            AFTER UPDATE OF goals_label_by ON projects
            FOR EACH ROW
            EXECUTE PROCEDURE projects_goals_label_trigger();

            -- places.parent_id gained ON DELETE CASCADE (2026-11): deleting
            -- a level-1 place takes its level-2 child places with it. heal
            -- local databases whose constraint still says NO ACTION (fresh
            -- databases get the cascade from createTables.sql)
            DO $$
            BEGIN
              IF EXISTS (
                SELECT 1 FROM pg_constraint
                WHERE conname = 'places_parent_id_fkey'
                  AND conrelid = 'places'::regclass
                  AND confdeltype <> 'c'
              ) THEN
                ALTER TABLE places DROP CONSTRAINT places_parent_id_fkey;
                ALTER TABLE places ADD CONSTRAINT places_parent_id_fkey
                  FOREIGN KEY (parent_id) REFERENCES places(place_id)
                  ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED;
              END IF;
            END $$;

            -- goal_reports gained the report year (2026-11): the goal report
            -- form was empty — the table had no year column (unlike every
            -- other report table) and projects usually define no fields for
            -- it. heal local databases created before the schema caught up.
            -- goal_reports_history is created via LIKE goal_reports, so it
            -- needs the column too or the versioning trigger breaks on goal
            -- report updates
            ALTER TABLE IF EXISTS goal_reports ADD COLUMN IF NOT EXISTS year integer DEFAULT DATE_PART('year', now()::date);
            ALTER TABLE IF EXISTS goal_reports_history ADD COLUMN IF NOT EXISTS year integer;
            CREATE INDEX IF NOT EXISTS goal_reports_year_idx ON goal_reports USING btree(year);

            CREATE OR REPLACE FUNCTION goal_reports_label_trigger()
            RETURNS TRIGGER AS $$
            DECLARE
              is_syncing BOOLEAN;
              _subproject_id uuid;
              _project_id uuid;
              _project_goal_reports_label_by TEXT;
            BEGIN
              SELECT COALESCE(NULLIF(current_setting('electric.syncing', true), ''), 'false')::boolean INTO is_syncing;
              IF is_syncing THEN
                RETURN OLD;
              END IF;

              if NEW.goal_id is null then
                _subproject_id := null;
              else
                select goals.subproject_id INTO _subproject_id from goals where goals.goal_id = NEW.goal_id;
              end if;

              if _subproject_id is null then
                _project_id := null;
              else
                select subprojects.project_id INTO _project_id from subprojects where subprojects.subproject_id = _subproject_id;
              end if;

              if _project_id is null then
                _project_goal_reports_label_by := null;
              else
                select projects.goal_reports_label_by INTO _project_goal_reports_label_by from projects where projects.project_id = _project_id;
              end if;

              UPDATE goal_reports SET label =
              CASE
                WHEN _project_goal_reports_label_by IS NULL THEN coalesce(NEW.year::text, NEW.goal_report_id::text)
                WHEN _project_goal_reports_label_by = 'goal_id' THEN NEW.goal_id::text
                WHEN NEW.data -> _project_goal_reports_label_by IS NULL THEN coalesce(NEW.year::text, NEW.goal_report_id::text)
                ELSE NEW.data ->> _project_goal_reports_label_by
              END
              WHERE goal_reports.goal_report_id = NEW.goal_report_id;
              RETURN NEW;
            END;
            $$ LANGUAGE plpgsql;

            DROP TRIGGER IF EXISTS goal_reports_label_trigger ON goal_reports;

            CREATE TRIGGER goal_reports_label_trigger
            AFTER INSERT OR UPDATE OF data, year ON goal_reports
            FOR EACH ROW
            EXECUTE PROCEDURE goal_reports_label_trigger();

            -- relabel goal reports that still carry the uuid fallback label
            UPDATE goal_reports SET label = coalesce(year::text, goal_report_id::text) WHERE label = goal_report_id::text;
          `
