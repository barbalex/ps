BEGIN;
   
--------------------------------------------------------------
-- users
--
CREATE TABLE IF NOT EXISTS users(
  user_id uuid PRIMARY KEY DEFAULT uuidv7(),
  -- id is expected by better-auth
  id uuid DEFAULT NULL,
  name text DEFAULT NULL,
  email text UNIQUE DEFAULT NULL,
  image text DEFAULT NULL,
  email_verified boolean DEFAULT FALSE,
  two_factor_enabled boolean DEFAULT FALSE,
  label text GENERATED ALWAYS AS (coalesce(nullif(email, ''), user_id::text)) STORED,
  -- we need language in db to enable triggers updating labels in the right language
  -- example: subproject_names in projects table
  -- problem: to know user, login is needed - but not yet implemented
  -- language text DEFAULT 'en',
  project_fields_in_account boolean DEFAULT TRUE,
  accounts_in_user boolean DEFAULT FALSE, -- TODO: set true
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS users_email_idx ON users USING btree(email);
-- CREATE INDEX IF NOT EXISTS users_label_idx ON users USING btree(label);

COMMENT ON COLUMN users.name IS 'Users chosen display name';
COMMENT ON COLUMN users.email_verified IS 'Whether the users email is verified';
COMMENT ON COLUMN users.two_factor_enabled IS 'Whether two-factor authentication is enabled for the user';
COMMENT ON COLUMN users.project_fields_in_account IS 'Render project fields inside the account form? Preset: true';
COMMENT ON COLUMN users.accounts_in_user IS 'Render accounts inside the user form? Preset: false';
COMMENT ON COLUMN users.email IS 'Users email address for communication and login. Needs to be unique. Project manager can list project user by email before this user creates an own login (thus has no user_id yet)';
COMMENT ON TABLE users IS 'Goal: manage users and authorize them';

--------------------------------------------------------------
-- auth_sessions
--
CREATE TABLE IF NOT EXISTS auth_sessions(
  auth_session_id uuid PRIMARY KEY DEFAULT uuidv7(),
  -- id is expected by better-auth (kept in sync with auth_session_id by trigger)
  id uuid DEFAULT NULL,
  user_id uuid DEFAULT NULL REFERENCES users(user_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  token text DEFAULT NULL,
  expires_at timestamptz DEFAULT NULL,
  ip_address text DEFAULT NULL,
  user_agent text DEFAULT NULL,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS sessions_user_id_idx ON auth_sessions USING btree(user_id);

--------------------------------------------------------------
-- auth_accounts
--
CREATE TABLE IF NOT EXISTS auth_accounts(
  auth_account_id uuid PRIMARY KEY DEFAULT uuidv7(),
  id uuid DEFAULT NULL,
  user_id uuid DEFAULT NULL REFERENCES users(user_id) ON DELETE CASCADE ON UPDATE NO action DEFERRABLE INITIALLY DEFERRED,
  sso_account_id text DEFAULT NULL,
  provider_id text DEFAULT NULL,
  access_token text DEFAULT NULL,
  refresh_token text DEFAULT NULL,
  access_token_expires_at timestamptz DEFAULT NULL,
  refresh_token_expires_at timestamptz DEFAULT NULL,
  scope text DEFAULT NULL,
  id_token text DEFAULT NULL,
  password text DEFAULT NULL,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS auth_accounts_user_id_idx ON auth_accounts USING btree(user_id);

COMMENT ON TABLE auth_accounts IS 'Goal: earn money. Separate from users to allow for multiple auth_accounts per user. Enables seeing the account history.';
COMMENT ON COLUMN auth_accounts.user_id IS 'user that owns the account. null for auth_accounts that are not owned by a user';
COMMENT ON COLUMN auth_accounts.sso_account_id IS 'The ID of the account as provided by the SSO or equal to userId for credential auth_accounts';
COMMENT ON COLUMN auth_accounts.provider_id IS 'The ID of the provider';
COMMENT ON COLUMN auth_accounts.access_token IS 'The access token for the account. Returned by the provider';
COMMENT ON COLUMN auth_accounts.refresh_token IS 'The refresh token for the account';
COMMENT ON COLUMN auth_accounts.access_token_expires_at IS 'The time when the access token expires';
COMMENT ON COLUMN auth_accounts.refresh_token_expires_at IS 'The time when the refresh token expires';
COMMENT ON COLUMN auth_accounts.scope IS 'The scope of the account. Returned by the provider';
COMMENT ON COLUMN auth_accounts.id_token IS 'The ID token for the account. Returned by the provider';
COMMENT ON COLUMN auth_accounts.password IS 'The password of the account. Mainly used for email and password authentication';

--------------------------------------------------------------
-- accounts
--
CREATE TABLE IF NOT EXISTS accounts(
  account_id uuid PRIMARY KEY DEFAULT uuidv7(),
  user_id uuid DEFAULT NULL REFERENCES users(user_id) ON DELETE CASCADE ON UPDATE NO action DEFERRABLE INITIALLY DEFERRED,
  -- billing contact; defaults to the owner's login email
  email text DEFAULT NULL,
  type text DEFAULT NULL,
  period_start date DEFAULT CURRENT_DATE,
  period_end date DEFAULT NULL,
  projects_label_by text DEFAULT NULL,
  label text DEFAULT NULL,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL
);

-- how to query if date is in range:
-- where period @> '2023-11-01'::date
CREATE INDEX IF NOT EXISTS accounts_user_id_idx ON accounts USING btree(user_id);
CREATE INDEX IF NOT EXISTS accounts_period_start_idx ON accounts USING btree(period_start);
CREATE INDEX IF NOT EXISTS accounts_period_end_idx ON accounts USING btree(period_end);
CREATE INDEX IF NOT EXISTS accounts_label_idx ON accounts USING btree(label);

COMMENT ON TABLE accounts IS 'Goal: earn money. Separate from users to allow for multiple accounts per user. Enables seeing the account history.';
COMMENT ON COLUMN accounts.user_id IS 'user that owns the account. null for accounts that are not owned by a user';
COMMENT ON COLUMN accounts.type IS 'type of account: "free", "basic", "premium"? (TODO: needs to be defined)';
COMMENT ON COLUMN accounts.projects_label_by IS 'Used to label projects in lists. Either "name" or the name of a key in the data field. Assumed value if is null is "name"';

--------------------------------------------------------------
-- auth_verifications
--
CREATE TABLE IF NOT EXISTS auth_verifications(
  auth_verification_id uuid PRIMARY KEY DEFAULT uuidv7(),
  -- id is expected by better-auth (kept in sync with auth_verification_id by trigger)
  id uuid DEFAULT NULL,
  identifier text DEFAULT NULL,
  value text DEFAULT NULL,
  expires_at timestamptz DEFAULT NULL,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

--------------------------------------------------------------
-- auth_two_factors
--
CREATE TABLE IF NOT EXISTS auth_two_factors(
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  user_id uuid NOT NULL REFERENCES users(user_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  secret text NOT NULL,
  backup_codes text NOT NULL,
  verified boolean DEFAULT TRUE,
  -- better-auth >= 1.7 brute-force lockout for two-factor verification
  failed_verification_count integer NOT NULL DEFAULT 0,
  locked_until timestamptz DEFAULT NULL,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS auth_two_factors_user_id_idx ON auth_two_factors USING btree(user_id);

--------------------------------------------------------------
-- auth_passkeys
--
CREATE TABLE IF NOT EXISTS auth_passkeys(
  auth_passkey_id uuid PRIMARY KEY DEFAULT uuidv7(),
  -- id is expected by better-auth (kept in sync with auth_passkey_id by trigger)
  id uuid DEFAULT NULL,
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

CREATE INDEX IF NOT EXISTS auth_passkeys_user_id_idx ON auth_passkeys USING btree(user_id);
CREATE UNIQUE INDEX IF NOT EXISTS auth_passkeys_credential_id_idx ON auth_passkeys USING btree(credential_id);

--------------------------------------------------------------
-- auth_desktop_devices
--
-- The desktop companions signed in to an account (local-postgis-sync-proposal.md, §8):
-- one row per companion, with the hash of its device credential.
-- A row begins as a sign-in waiting to be completed — the authorization
-- code it was issued, for sixty seconds — and becomes the companion once the
-- code is exchanged. Written by the auth server only (backend/auth/desktopSignIn.mjs).
-- The API role gets no access to it, as to every auth_* table (31_rolePolicies.sql;
-- where the table is applied by hand, the auth server withdraws the grant at its start).
CREATE TABLE IF NOT EXISTS auth_desktop_devices(
  device_id uuid PRIMARY KEY DEFAULT uuidv7(),
  user_id uuid NOT NULL REFERENCES users(user_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  -- what the companion says it is: shown on the page that asks for consent, and in the settings
  name text NOT NULL,
  -- SHA-256 of the device credential. Never the credential. Null until the sign-in is completed
  credential_hash text DEFAULT NULL,
  -- the credential before the last rotation, good for ten minutes more: a companion
  -- that was handed the new one and ended before it could store it asks again with this
  previous_hash text DEFAULT NULL,
  rotated_at timestamptz DEFAULT NULL,
  -- while a sign-in waits: its authorization code, hashed, and what it was issued for
  code_hash text DEFAULT NULL,
  code_challenge text DEFAULT NULL,
  redirect_uri text DEFAULT NULL,
  code_expires_at timestamptz DEFAULT NULL,
  last_used_at timestamptz DEFAULT NULL,
  -- set when the user ended it: from the companion, from the settings, or by a password change
  revoked_at timestamptz DEFAULT NULL,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS auth_desktop_devices_user_id_idx ON auth_desktop_devices USING btree(user_id);
CREATE UNIQUE INDEX IF NOT EXISTS auth_desktop_devices_credential_hash_idx ON auth_desktop_devices USING btree(credential_hash) WHERE credential_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS auth_desktop_devices_previous_hash_idx ON auth_desktop_devices USING btree(previous_hash) WHERE previous_hash IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS auth_desktop_devices_code_hash_idx ON auth_desktop_devices USING btree(code_hash) WHERE code_hash IS NOT NULL;

COMMENT ON TABLE auth_desktop_devices IS 'The desktop companions signed in to an account, with the hash of each one''s device credential. A changed or reset password revokes the account''s companions (revoke_desktop_devices_on_password_change)';

--------------------------------------------------------------
-- projects
--
CREATE TYPE project_types_enum AS ENUM ('species', 'biotope');

-- TODO: add crs for presentation
CREATE TABLE IF NOT EXISTS projects(
  project_id uuid PRIMARY KEY DEFAULT uuidv7(),
  account_id uuid DEFAULT NULL REFERENCES accounts(account_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  name text DEFAULT NULL,
  label text DEFAULT NULL,
  type project_types_enum DEFAULT 'species',
  subproject_name_singular text DEFAULT NULL,
  subproject_name_plural text DEFAULT NULL,
  subproject_name_singular_en text DEFAULT NULL,
  subproject_name_plural_en text DEFAULT NULL,
  subproject_name_singular_fr text DEFAULT NULL,
  subproject_name_plural_fr text DEFAULT NULL,
  subproject_name_singular_it text DEFAULT NULL,
  subproject_name_plural_it text DEFAULT NULL,
  subproject_order_by text DEFAULT NULL,
  places_label_by text DEFAULT NULL, -- TODO: jsonb array
  places_label_recipe jsonb DEFAULT NULL,
  places_order_by text DEFAULT NULL, -- TODO: jsonb array
  goals_label_by text DEFAULT NULL, -- TODO: jsonb array
  goal_reports_label_by text DEFAULT NULL, -- TODO: jsonb array
  goal_reports_order_by text DEFAULT NULL, -- TODO: jsonb array
  -- the order of the project's dated collections: the fields the designer
  -- chose (rowOrder.ts), the newest row on top where a column is null
  checks_order_by text DEFAULT NULL,
  actions_order_by text DEFAULT NULL,
  goals_order_by text DEFAULT NULL,
  check_reports_order_by text DEFAULT NULL,
  action_reports_order_by text DEFAULT NULL,
  subproject_reports_order_by text DEFAULT NULL,
  project_reports_order_by text DEFAULT NULL,
  observations_order_by text DEFAULT NULL,
  actions_default_unit_id uuid DEFAULT NULL, -- FK to units added below after units table
  checks_default_unit_id uuid DEFAULT NULL, -- FK to units added below after units table
  check_taxa_default_unit_id uuid DEFAULT NULL, -- FK to units added below after units table
  action_taxa_default_unit_id uuid DEFAULT NULL, -- FK to units added below after units table
  check_reports_default_unit_id uuid DEFAULT NULL, -- FK to units added below after units table
  action_reports_default_unit_id uuid DEFAULT NULL, -- FK to units added below after units table
  values_on_multiple_levels text DEFAULT NULL,
  multiple_action_quantities_on_same_level text DEFAULT NULL,
  multiple_check_quantities_on_same_level text DEFAULT NULL,
  wms_layers boolean DEFAULT TRUE,
  vector_layers boolean DEFAULT TRUE,
  project_reports boolean DEFAULT TRUE,
  subproject_reports boolean DEFAULT TRUE,
  subproject_reports_in_subproject boolean DEFAULT TRUE,
  goal_reports_in_goal boolean DEFAULT TRUE,
  goals boolean DEFAULT TRUE,
  validate_goals boolean NOT NULL DEFAULT false,
  validate_goal_reports boolean NOT NULL DEFAULT false,
  validate_subproject_reports boolean NOT NULL DEFAULT false,
  occurrences boolean DEFAULT TRUE,
  taxa boolean DEFAULT TRUE,
  charts boolean DEFAULT TRUE,
  enable_histories boolean DEFAULT TRUE,
  data jsonb DEFAULT NULL,
  files_offline boolean DEFAULT FALSE,
  files_active_projects boolean DEFAULT TRUE,
  project_files_in_project boolean DEFAULT TRUE,
  project_users_in_project boolean DEFAULT TRUE,
  validate_observations boolean NOT NULL DEFAULT false,
  project_reports_in_project boolean DEFAULT TRUE,
  units_in_project boolean DEFAULT TRUE,
  fields_in_project boolean DEFAULT TRUE,
  list_values_in_list boolean DEFAULT TRUE,
  vlds_in_vector_layer boolean DEFAULT TRUE,
  files_active_subprojects boolean DEFAULT TRUE,
  subproject_taxa_in_subproject boolean DEFAULT TRUE,
  subproject_roles_in_subproject boolean DEFAULT TRUE,
  subproject_files_in_subproject boolean DEFAULT TRUE,
  map_presentation_crs text DEFAULT NULL,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS projects_account_id_idx ON projects USING btree(account_id);
CREATE INDEX IF NOT EXISTS projects_name_idx ON projects USING btree(name);
CREATE INDEX IF NOT EXISTS projects_label_idx ON projects USING btree(label);
CREATE INDEX IF NOT EXISTS projects_actions_default_unit_id_idx ON projects USING btree(actions_default_unit_id);
CREATE INDEX IF NOT EXISTS projects_checks_default_unit_id_idx ON projects USING btree(checks_default_unit_id);
CREATE INDEX IF NOT EXISTS projects_check_taxa_default_unit_id_idx ON projects USING btree(check_taxa_default_unit_id);
CREATE INDEX IF NOT EXISTS projects_action_taxa_default_unit_id_idx ON projects USING btree(action_taxa_default_unit_id);
CREATE INDEX IF NOT EXISTS projects_check_reports_default_unit_id_idx ON projects USING btree(check_reports_default_unit_id);
CREATE INDEX IF NOT EXISTS projects_place_action_reports_default_unit_id_idx ON projects USING btree(action_reports_default_unit_id);

ALTER TABLE projects
ADD COLUMN IF NOT EXISTS enable_histories boolean DEFAULT TRUE;

ALTER TABLE projects
ADD COLUMN IF NOT EXISTS vlds_in_vector_layer boolean DEFAULT TRUE;

ALTER TABLE projects
ADD COLUMN IF NOT EXISTS project_reports_in_project boolean DEFAULT TRUE;

COMMENT ON COLUMN projects.account_id IS 'redundant account_id enhances data safety';
COMMENT ON COLUMN projects.type IS '"species" or "biotope", preset: "species"';
COMMENT ON COLUMN projects.subproject_name_singular IS 'Preset: "Art"';
COMMENT ON COLUMN projects.subproject_name_plural IS 'Preset: "Arten"';
COMMENT ON COLUMN projects.places_label_by IS 'Used to label places in lists. Contains an array of names of fields included in the data field (first priority) or table itself. TODO: One or multiple comma separated virtual fields will be added in sqlite and postgresql.';
COMMENT ON COLUMN projects.places_order_by IS 'Used to order places in lists. Contains an array of names of fields included in the data field (first priority) or table itself. TODO: One or multiple comma separated virtual fields will be added and indexed in sqlite and postgresql. ';
COMMENT ON COLUMN projects.checks_order_by IS 'The order of the project''s checks in the tree, the lists and the previous/next arrows: comma separated column:<name> or data:<field>, each with optional DESC. Null: the newest on top. A table view''s own order_by comes first. The same for actions_order_by, goals_order_by, goal_reports_order_by, check_reports_order_by, action_reports_order_by, subproject_reports_order_by, project_reports_order_by and observations_order_by.';
COMMENT ON COLUMN projects.actions_default_unit_id IS 'Default unit for action values.';
COMMENT ON COLUMN projects.checks_default_unit_id IS 'Default unit for check values. Can be overwritten in checks';
COMMENT ON COLUMN projects.check_taxa_default_unit_id IS 'Default unit for check taxa values. Can be overwritten in check_taxa';
COMMENT ON COLUMN projects.action_taxa_default_unit_id IS 'Default unit for action taxa values. Can be overwritten in action_taxa';
COMMENT ON COLUMN projects.check_reports_default_unit_id IS 'Default unit for place check report quantities. Can be overwritten in check_reports';
COMMENT ON COLUMN projects.action_reports_default_unit_id IS 'Default unit for place action report quantities. Can be overwritten in action_reports';
COMMENT ON COLUMN projects.values_on_multiple_levels IS 'One of: "use first", "use second", "use all". Preset: "use first"';
COMMENT ON COLUMN projects.multiple_action_quantities_on_same_level IS 'One of: "use all", "use last". Preset: "use all"';
COMMENT ON COLUMN projects.multiple_check_quantities_on_same_level IS 'One of: "use all", "use last". Preset: "use last"';
COMMENT ON COLUMN projects.wms_layers IS 'Whether wms-services and wms-layers are shown. Preset: false.';
COMMENT ON COLUMN projects.vector_layers IS 'Whether vector-layers and wfs-services are shown. Preset: false.';
COMMENT ON COLUMN projects.project_reports IS 'Whether project-reports are shown. Preset: true.';
COMMENT ON COLUMN projects.subproject_reports IS 'Whether subproject-reports are shown. Preset: true.';
COMMENT ON COLUMN projects.subproject_reports_in_subproject IS 'Render subproject reports inside the subproject form? Preset: true';
COMMENT ON COLUMN projects.goal_reports_in_goal IS 'Render goal reports inside the goal form? Preset: true';
COMMENT ON COLUMN projects.goals IS 'Whether goals (subproject) are shown. Preset: true.';
COMMENT ON COLUMN projects.occurrences IS 'Whether occurrences (observation imports, to assess, not to assign) are shown. Preset: true.';
COMMENT ON COLUMN projects.taxa IS 'Whether subproject taxa are shown. Preset: true.';
COMMENT ON COLUMN projects.charts IS 'Whether charts (subproject) are shown. Preset: true.';
COMMENT ON COLUMN projects.enable_histories IS 'Whether history comparison is enabled for places. Preset: true.';
COMMENT ON COLUMN projects.data IS 'Room for project specific data, defined in "fields" table';
COMMENT ON COLUMN projects.files_offline IS 'Gate for offline files: when true, files marked offline (files.offline) or covered by a place_levels offline flag are fetched into the device''s service-worker cache for offline use. Preset: false.';
COMMENT ON COLUMN projects.files_active_projects IS 'Whether files are used in table projects. Preset: true';
COMMENT ON COLUMN projects.project_files_in_project IS 'Render files inside the project form? Preset: true';
COMMENT ON COLUMN projects.project_users_in_project IS 'Render project users inside the project form? Preset: true';
COMMENT ON COLUMN projects.project_reports_in_project IS 'Render project reports inside the project form? Preset: true';
COMMENT ON COLUMN projects.units_in_project IS 'Render units inside the project form? Preset: true';
COMMENT ON COLUMN projects.fields_in_project IS 'Render fields inside the project form? Preset: true';
COMMENT ON COLUMN projects.list_values_in_list IS 'Render list values inside the list form? Preset: true';
COMMENT ON COLUMN projects.vlds_in_vector_layer IS 'Render vector layer displays inside the vector layer form? Preset: true';
COMMENT ON COLUMN projects.files_active_subprojects IS 'Whether files are used in table subprojects. Preset: true';
COMMENT ON COLUMN projects.subproject_taxa_in_subproject IS 'Render subproject taxa inside the subproject form? Preset: true';
COMMENT ON COLUMN projects.subproject_roles_in_subproject IS 'Render subproject users inside the subproject form? Preset: true';
COMMENT ON COLUMN projects.subproject_files_in_subproject IS 'Render files inside the subproject form? Preset: true';
COMMENT ON COLUMN projects.map_presentation_crs IS 'Coordinate Reference System for presentation of map. Preset: "EPSG:4326"';
COMMENT ON TABLE projects IS 'Goal: manage projects';

--------------------------------------------------------------
-- place_levels
--
CREATE TABLE IF NOT EXISTS place_levels(
  place_level_id uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id uuid DEFAULT NULL REFERENCES projects(project_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  level integer DEFAULT 1,
  label_recipe jsonb DEFAULT NULL,
  order_by text DEFAULT NULL,
  name_singular_de text DEFAULT NULL,
  name_plural_de text DEFAULT NULL,
  name_singular_en text DEFAULT NULL,
  name_plural_en text DEFAULT NULL,
  name_singular_fr text DEFAULT NULL,
  name_plural_fr text DEFAULT NULL,
  name_singular_it text DEFAULT NULL,
  name_plural_it text DEFAULT NULL,
  check_reports boolean DEFAULT TRUE,
  check_report_quantities boolean DEFAULT TRUE,
  check_report_quantities_in_report boolean DEFAULT TRUE,
  action_reports boolean DEFAULT TRUE,
  action_report_quantities boolean DEFAULT TRUE,
  action_report_quantities_in_report boolean DEFAULT TRUE,
  actions boolean DEFAULT TRUE,
  action_quantities boolean DEFAULT TRUE,
  action_quantities_in_action boolean DEFAULT TRUE,
  action_taxa boolean DEFAULT TRUE,
  action_taxa_in_action boolean DEFAULT TRUE,
  checks boolean DEFAULT TRUE,
  check_quantities boolean DEFAULT TRUE,
  check_quantities_in_check boolean DEFAULT TRUE,
  check_taxa boolean DEFAULT TRUE,
  check_taxa_in_check boolean DEFAULT TRUE,
  table_views jsonb DEFAULT NULL,
  validate_table_views jsonb NOT NULL DEFAULT '{}',
  observations boolean DEFAULT TRUE,
  place_roles_in_place boolean DEFAULT TRUE,
  place_files boolean DEFAULT TRUE,
  place_files_in_place boolean DEFAULT TRUE,
  place_files_offline boolean DEFAULT FALSE,
  validate_places boolean NOT NULL DEFAULT FALSE,
  action_files boolean DEFAULT TRUE,
  action_files_in_action boolean DEFAULT TRUE,
  action_files_offline boolean DEFAULT FALSE,
  validate_actions boolean NOT NULL DEFAULT FALSE,
  check_files boolean DEFAULT TRUE,
  check_files_in_check boolean DEFAULT TRUE,
  check_files_offline boolean DEFAULT FALSE,
  validate_checks boolean NOT NULL DEFAULT FALSE,
  validate_check_reports boolean NOT NULL DEFAULT FALSE,
  validate_action_reports boolean NOT NULL DEFAULT FALSE,
  -- label depends on language, thus generated in app code
  label text GENERATED ALWAYS AS (
    CASE
      WHEN name_plural_de IS NULL THEN place_level_id::text
      WHEN level IS NULL THEN '(no level). ' || name_plural_de
      ELSE level::text || '. ' || name_plural_de
    END
  ) STORED,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS place_levels_project_id_idx ON place_levels USING btree(project_id);
CREATE INDEX IF NOT EXISTS place_levels_level_idx ON place_levels USING btree(level);
-- nav data queries place_levels by project AND level together
CREATE INDEX IF NOT EXISTS place_levels_project_id_level_idx ON place_levels USING btree(project_id, level);
-- TODO: needed?
CREATE INDEX IF NOT EXISTS place_levels_name_singular_de_idx ON place_levels USING btree(name_singular_de);
CREATE INDEX IF NOT EXISTS place_levels_label_idx ON place_levels USING btree(label);

-- filtered_views -> table_views rename (2026-11): heal databases created
-- before the schema caught up
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'place_levels'
      AND column_name = 'filtered_views'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'place_levels'
      AND column_name = 'table_views'
  ) THEN
    ALTER TABLE place_levels RENAME COLUMN filtered_views TO table_views;
  END IF;
END
$$;

ALTER TABLE place_levels
ADD COLUMN IF NOT EXISTS table_views jsonb DEFAULT NULL;

-- offline file availability per table (2026-11); heal databases created
-- before the schema caught up
ALTER TABLE place_levels
ADD COLUMN IF NOT EXISTS place_files_offline boolean DEFAULT FALSE;

ALTER TABLE place_levels
ADD COLUMN IF NOT EXISTS action_files_offline boolean DEFAULT FALSE;

ALTER TABLE place_levels
ADD COLUMN IF NOT EXISTS check_files_offline boolean DEFAULT FALSE;

COMMENT ON COLUMN place_levels.level IS 'level of place: 1, 2';
COMMENT ON COLUMN place_levels.name_singular_de IS 'German singular name. Preset: "Population"';
COMMENT ON COLUMN place_levels.name_plural_de IS 'German plural name. Preset: "Populationen"';
COMMENT ON COLUMN place_levels.name_singular_en IS 'English singular name. Preset: "Population"';
COMMENT ON COLUMN place_levels.name_plural_en IS 'English plural name. Preset: "Populations"';
COMMENT ON COLUMN place_levels.name_singular_fr IS 'French singular name. Preset: "Population"';
COMMENT ON COLUMN place_levels.name_plural_fr IS 'French plural name. Preset: "Populations"';
COMMENT ON COLUMN place_levels.name_singular_it IS 'Italian singular name. Preset: "Popolazione"';
COMMENT ON COLUMN place_levels.name_plural_it IS 'Italian plural name. Preset: "Popolazioni"';
COMMENT ON COLUMN place_levels.check_reports IS 'Are check reports for places used? Preset: true';
COMMENT ON COLUMN place_levels.check_report_quantities IS 'Are place check report quantities used? Preset: true';
COMMENT ON COLUMN place_levels.check_report_quantities_in_report IS 'Show place check report quantities inside the report form instead of a separate route? Preset: true';
COMMENT ON COLUMN place_levels.action_reports IS 'Are action reports for places used? Preset: true';
COMMENT ON COLUMN place_levels.action_report_quantities IS 'Are place action report quantities used? Preset: true';
COMMENT ON COLUMN place_levels.action_report_quantities_in_report IS 'Show place action report quantities inside the report form instead of a separate route? Preset: true';
COMMENT ON COLUMN place_levels.actions IS 'Are actions used? Preset: true';
COMMENT ON COLUMN place_levels.action_quantities IS 'Are action values used? Preset: true';
COMMENT ON COLUMN place_levels.checks IS 'Are checks used? Preset: true';
COMMENT ON COLUMN place_levels.check_quantities IS 'Are check values used? Preset: true';
COMMENT ON COLUMN place_levels.check_quantities_in_check IS 'Show check quantities inside the check form instead of a separate route? Preset: true';
COMMENT ON COLUMN place_levels.check_taxa IS 'Are check taxa used? Preset: true';
COMMENT ON COLUMN place_levels.table_views IS 'Map of table_view_id -> boolean: whether this table view is used on this place level. Preset: NULL (no view enabled)';
COMMENT ON COLUMN place_levels.observations IS 'Are observations used? Preset: true';
COMMENT ON COLUMN place_levels.place_roles_in_place IS 'Render place users inside the place form? Preset: true';
COMMENT ON COLUMN place_levels.place_files IS 'Are files used for places on this level? Preset: false';
COMMENT ON COLUMN place_levels.place_files_in_place IS 'Render files inside the place form? Preset: true';
COMMENT ON COLUMN place_levels.action_files IS 'Are files used for actions on this level? Preset: false';
COMMENT ON COLUMN place_levels.action_files_in_action IS 'Render files inside the action form? Preset: true';
COMMENT ON COLUMN place_levels.check_files IS 'Are files used for checks on this level? Preset: false';
COMMENT ON COLUMN place_levels.check_files_in_check IS 'Render files inside the check form? Preset: true';
COMMENT ON COLUMN place_levels.place_files_offline IS 'Mark all files of places on this level available offline (requires projects.files_offline). Set by designers. Preset: false.';
COMMENT ON COLUMN place_levels.action_files_offline IS 'Mark all files of actions on this level available offline (requires projects.files_offline). Set by designers. Preset: false.';
COMMENT ON COLUMN place_levels.check_files_offline IS 'Mark all files of checks on this level available offline (requires projects.files_offline). Set by designers. Preset: false.';
COMMENT ON COLUMN place_levels.validate_places IS 'Whether new places on this level require validation. Preset: false.';
COMMENT ON COLUMN place_levels.validate_actions IS 'Whether new actions on this level require validation. Preset: false.';
COMMENT ON COLUMN place_levels.validate_checks IS 'Whether new checks on this level require validation. Preset: false.';
COMMENT ON COLUMN place_levels.validate_check_reports IS 'Whether new check reports on this level require validation. Preset: false.';
COMMENT ON COLUMN place_levels.validate_action_reports IS 'Whether new action reports on this level require validation. Preset: false.';
COMMENT ON TABLE place_levels IS 'Goal: manage place levels. Enable working with one or two levels. Organize what features are used on which level.';

--------------------------------------------------------------
-- subprojects
--
CREATE TABLE IF NOT EXISTS subprojects(
  subproject_id uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id uuid DEFAULT NULL REFERENCES projects(project_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  name text DEFAULT NULL,
  start_year integer DEFAULT NULL,
  end_year integer DEFAULT NULL,
  data jsonb DEFAULT NULL,
  label text GENERATED ALWAYS AS (coalesce(nullif(name, ''), subproject_id::text)) STORED,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS subprojects_project_id_idx ON subprojects USING btree(project_id);
-- TODO: needed?
CREATE INDEX IF NOT EXISTS subprojects_name_idx ON subprojects USING btree(name);
CREATE INDEX IF NOT EXISTS subprojects_start_year_idx ON subprojects USING btree(start_year);
CREATE INDEX IF NOT EXISTS subprojects_label_idx ON subprojects USING btree(label);

COMMENT ON COLUMN subprojects.name IS 'Example: a species name like "Pulsatilla vulgaris"';
COMMENT ON COLUMN subprojects.start_year IS 'Enables analyzing a development since a certain year, like the begin of the project';
COMMENT ON COLUMN subprojects.end_year IS 'End of this subproject. If not set, the subproject is ongoing';
COMMENT ON COLUMN subprojects.data IS 'Room for subproject specific data, defined in "fields" table';
COMMENT ON TABLE subprojects IS 'Goal: manage subprojects. Will most often be a species that is promoted. Can also be a (class of) biotope(s).';

--------------------------------------------------------------
-- project_users (per-project collaborator directory) + project_roles
--
CREATE TYPE user_roles_enum AS ENUM ('read-specific', 'read-all', 'write-specific', 'write-all', 'design', 'own');

CREATE TABLE IF NOT EXISTS project_users(
  project_user_id uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id uuid DEFAULT NULL REFERENCES projects(project_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  email text NOT NULL,
  -- stamped when a logged-in user's auth email matches (claim); NULL until then
  auth_user_id uuid DEFAULT NULL REFERENCES users(user_id) ON DELETE SET NULL ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  is_validator boolean NOT NULL DEFAULT false,
  label text GENERATED ALWAYS AS (coalesce(nullif(email, ''), project_user_id::text)) STORED,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS project_users_project_id_idx ON project_users USING btree(project_id);
CREATE INDEX IF NOT EXISTS project_users_email_idx ON project_users USING btree(email);
CREATE INDEX IF NOT EXISTS project_users_auth_user_id_idx ON project_users USING btree(auth_user_id);
CREATE INDEX IF NOT EXISTS project_users_label_idx ON project_users USING btree(label);
ALTER TABLE project_users
ADD CONSTRAINT project_users_project_id_email_unique UNIQUE (project_id, email);


COMMENT ON COLUMN project_users.email IS 'Trimmed and lowercased by trigger. Unique within the project; may overlap across projects';
COMMENT ON COLUMN project_users.auth_user_id IS 'Set when a logged-in user claims this directory row by matching email';
COMMENT ON COLUMN project_users.is_validator IS 'May configure validation in this project and review records already in read scope. Grants no other access.';
COMMENT ON TABLE project_users IS 'Per-project directory of collaborators. Emails replace the former global user references. Roles live in project_roles/subproject_roles/place_roles';

CREATE TABLE IF NOT EXISTS project_roles(
  project_role_id uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id uuid DEFAULT NULL REFERENCES projects(project_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  project_user_id uuid NOT NULL REFERENCES project_users(project_user_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  "role" user_roles_enum NOT NULL,
  label text DEFAULT NULL,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS project_roles_project_id_idx ON project_roles USING btree(project_id);
CREATE INDEX IF NOT EXISTS project_roles_project_user_id_idx ON project_roles USING btree(project_user_id);
CREATE INDEX IF NOT EXISTS project_roles_label_idx ON project_roles USING btree(label);
ALTER TABLE project_roles
ADD CONSTRAINT project_roles_project_user_id_unique UNIQUE (project_user_id, project_id);


COMMENT ON COLUMN project_roles.role IS 'One of: "read-specific", "read-all", "write-specific", "write-all", "design", "own". Only triggers may set "own"';
COMMENT ON COLUMN project_roles.label IS 'Maintained by trigger: directory email + role';
COMMENT ON TABLE project_roles IS 'Role assignments at project scope. One role per project_user per scope';

--------------------------------------------------------------
-- subproject_roles
--
CREATE TABLE IF NOT EXISTS subproject_roles(
  subproject_role_id uuid PRIMARY KEY DEFAULT uuidv7(),
  subproject_id uuid DEFAULT NULL REFERENCES subprojects(subproject_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  project_user_id uuid NOT NULL REFERENCES project_users(project_user_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  "role" user_roles_enum NOT NULL,
  label text DEFAULT NULL,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS subproject_roles_subproject_id_idx ON subproject_roles USING btree(subproject_id);
CREATE INDEX IF NOT EXISTS subproject_roles_project_user_id_idx ON subproject_roles USING btree(project_user_id);
CREATE INDEX IF NOT EXISTS subproject_roles_label_idx ON subproject_roles USING btree(label);
ALTER TABLE subproject_roles
ADD CONSTRAINT subproject_roles_project_user_id_unique UNIQUE (project_user_id, subproject_id);


COMMENT ON COLUMN subproject_roles.role IS 'One of: "read-specific", "read-all", "write-specific", "write-all", "design", "own". Only triggers may set "own"';
COMMENT ON COLUMN subproject_roles.label IS 'Maintained by trigger: directory email + role';
COMMENT ON TABLE subproject_roles IS 'Role assignments at subproject scope. One role per project_user per scope';

--------------------------------------------------------------
-- taxonomies
--
CREATE TYPE taxonomy_types_enum AS ENUM ('species', 'biotope');

create or replace function immutabletaxonomytype(taxonomy_types_enum) returns text
strict immutable parallel safe
as $$ begin return $1::text; end $$
language plpgsql;

CREATE TABLE IF NOT EXISTS taxonomies(
  taxonomy_id uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id uuid DEFAULT NULL REFERENCES projects(project_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  type taxonomy_types_enum DEFAULT NULL,
  unit_id uuid DEFAULT NULL, -- FK to units added below after units table
  name text DEFAULT NULL,
  url text DEFAULT NULL, -- TODO: not in use?
  obsolete boolean DEFAULT FALSE, -- TODO: not in use?
  data jsonb DEFAULT NULL, -- TODO: not in use?
  label text GENERATED ALWAYS AS (
    CASE 
      when nullif(name, '') IS NULL THEN taxonomy_id::text
      WHEN type IS NULL THEN taxonomy_id::text 
      when nullif(name, '') IS NULL THEN taxonomy_id::text 
      else name || ' (' || immutabletaxonomytype(type) || ')'
    END
  ) STORED,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS taxonomies_project_id_idx ON taxonomies USING btree(project_id);
CREATE INDEX IF NOT EXISTS taxonomies_type_idx ON taxonomies USING btree(type);
CREATE INDEX IF NOT EXISTS taxonomies_unit_id_idx ON taxonomies USING btree(unit_id);
CREATE INDEX IF NOT EXISTS taxonomies_name_idx ON taxonomies USING btree(name);
CREATE INDEX IF NOT EXISTS taxonomies_label_idx ON taxonomies USING btree(label);
CREATE INDEX IF NOT EXISTS taxonomies_obsolete_idx ON taxonomies((1))
WHERE
  obsolete;

COMMENT ON TABLE taxonomies IS 'A taxonomy is a list of taxa (species or biotopes).';
COMMENT ON COLUMN taxonomies.type IS 'One of: "species", "biotope". Preset: "species"';
COMMENT ON COLUMN taxonomies.unit_id IS 'Unit of taxonomy. Helps analysing data for reporting. Examples: "abundance class", "percent cover". If no unit is set, the taxonomy is assumed to describe presence only.';
COMMENT ON COLUMN taxonomies.name IS 'Shortish name of taxonomy, like "Flora der Schweiz, 1995"';
COMMENT ON COLUMN taxonomies.url IS 'URL of taxonomy, like "https://www.infoflora.ch/de/flora"';
COMMENT ON COLUMN taxonomies.obsolete IS 'Is taxonomy obsolete? Preset: false';
COMMENT ON COLUMN taxonomies.data IS 'Room for taxonomy specific data, defined in "fields" table';

--------------------------------------------------------------
-- taxa
--
CREATE TABLE IF NOT EXISTS taxa(
  taxon_id uuid PRIMARY KEY DEFAULT uuidv7(),
  taxonomy_id uuid DEFAULT NULL REFERENCES taxonomies(taxonomy_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  name text DEFAULT NULL,
  id_in_source text DEFAULT NULL,
  data jsonb DEFAULT NULL,
  url text DEFAULT NULL,
  label text DEFAULT NULL,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS taxa_taxonomy_id_idx ON taxa USING btree(taxonomy_id);
CREATE INDEX IF NOT EXISTS taxa_name_idx ON taxa USING btree(name);
CREATE INDEX IF NOT EXISTS taxa_label_idx ON taxa USING btree(label);

COMMENT ON COLUMN taxa.name IS 'Name of taxon, like "Pulsatilla vulgaris"';
COMMENT ON COLUMN taxa.id_in_source IS 'ID of taxon as used in the source taxonomy';
COMMENT ON COLUMN taxa.data IS 'Data as received from source';
COMMENT ON COLUMN taxa.url IS 'URL of taxon, like "https://www.infoflora.ch/de/flora/pulsatilla-vulgaris.html"';

--------------------------------------------------------------
-- subproject_taxa
--
CREATE TABLE IF NOT EXISTS subproject_taxa(
  subproject_taxon_id uuid PRIMARY KEY DEFAULT uuidv7(),
  subproject_id uuid DEFAULT NULL REFERENCES subprojects(subproject_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  taxon_id uuid DEFAULT NULL REFERENCES taxa(taxon_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  label text DEFAULT NULL,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS subproject_taxa_subproject_id_idx ON subproject_taxa USING btree(subproject_id);
CREATE INDEX IF NOT EXISTS subproject_taxa_taxon_id_idx ON subproject_taxa USING btree(taxon_id);
CREATE INDEX IF NOT EXISTS subproject_taxa_label_idx ON subproject_taxa USING btree(label);

COMMENT ON TABLE subproject_taxa IS 'list wor what taxa data is managed in the subproject.';
COMMENT ON COLUMN subproject_taxa.taxon_id IS 'List of taxa that represent / are meant in this subproject. Can be multiple, for instance synonyms of a single taxonomy or from different taxonomies. A taxon should be used in no more than one subproject.';

--------------------------------------------------------------
-- lists
--
CREATE TYPE list_value_types_enum AS ENUM ('integer', 'numeric', 'text', 'date', 'datetime');


CREATE TABLE IF NOT EXISTS lists(
  list_id uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id uuid DEFAULT NULL REFERENCES projects(project_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  name text DEFAULT NULL,
  value_type list_value_types_enum DEFAULT NULL,
  data jsonb DEFAULT NULL,
  obsolete boolean DEFAULT FALSE,
  label text GENERATED ALWAYS AS (coalesce(nullif(name, ''), list_id::text)) STORED,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS lists_project_id_idx ON lists USING btree(project_id);
CREATE INDEX IF NOT EXISTS lists_name_idx ON lists USING btree(name);
CREATE INDEX IF NOT EXISTS lists_label_idx ON lists USING btree(label);
CREATE INDEX IF NOT EXISTS lists_obsolete_idx ON lists((1))
WHERE
  obsolete;

COMMENT ON TABLE lists IS 'Manage lists of values. These lists can then be used on option-lists or dropdown-lists';
COMMENT ON COLUMN lists.name IS 'Name of list, like "Gefährdung"';
COMMENT ON COLUMN lists.obsolete IS 'Is list obsolete? If so, show set values but dont let user pick one. Preset: false';

--------------------------------------------------------------
-- list_values
--
CREATE TABLE IF NOT EXISTS list_values(
  list_value_id uuid PRIMARY KEY DEFAULT uuidv7(),
  list_id uuid DEFAULT NULL REFERENCES lists(list_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  value_integer integer DEFAULT NULL,
  value_numeric numeric DEFAULT NULL,
  value_text text DEFAULT NULL,
  value_date date DEFAULT NULL,
  value_datetime timestamptz DEFAULT NULL,
  obsolete boolean DEFAULT FALSE,
  sort integer DEFAULT NULL,
  label text GENERATED ALWAYS AS (coalesce(value_integer::text, value_numeric::text, nullif(value_text, ''), immutabledate(value_date), immutabletimestamptz(value_datetime), list_value_id::text)) STORED,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS list_values_list_id_idx ON list_values USING btree(list_id);
CREATE INDEX IF NOT EXISTS list_values_label_idx ON list_values USING btree(label);
CREATE INDEX IF NOT EXISTS list_values_obsolete_idx ON list_values((1))
WHERE
  obsolete;


--------------------------------------------------------------
-- units
--
CREATE TYPE unit_types_enum AS ENUM ('integer', 'numeric', 'text');

CREATE TABLE IF NOT EXISTS units(
  unit_id uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id uuid DEFAULT NULL REFERENCES projects(project_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  list_id uuid DEFAULT NULL REFERENCES lists(list_id) ON DELETE SET NULL ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  name text DEFAULT NULL,
  summable boolean DEFAULT FALSE,
  sort integer DEFAULT NULL,
  type unit_types_enum DEFAULT NULL, -- TODO: not in use?
  label text GENERATED ALWAYS AS (coalesce(nullif(name, ''), unit_id::text)) STORED,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS units_project_id_idx ON units USING btree(project_id);
CREATE INDEX IF NOT EXISTS units_name_idx ON units USING btree(name);
CREATE INDEX IF NOT EXISTS units_sort_idx ON units USING btree(sort);
CREATE INDEX IF NOT EXISTS units_label_idx ON units USING btree(label);
CREATE INDEX IF NOT EXISTS units_list_id_idx ON units USING btree(list_id);

COMMENT ON TABLE units IS 'Manage units of values. These units can then be used for values of actions, checks, reports, goals, taxa';
COMMENT ON COLUMN units.name IS 'Name of unit, like "Anzahl"';
COMMENT ON COLUMN units.summable IS 'Whether values of this unit can be summed (also: averaged). Else: distribution of count per value. Preset: false';
COMMENT ON COLUMN units.type IS 'One of: "integer", "numeric", "text". Preset: "integer"';
COMMENT ON COLUMN units.list_id IS 'Optional list of allowed values for this unit. When set, check/action value inputs use the list values instead of a free text/number field.';

ALTER TABLE taxonomies ADD CONSTRAINT taxonomies_unit_id_fkey FOREIGN KEY (unit_id) REFERENCES units(unit_id) ON DELETE SET NULL ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE projects ADD CONSTRAINT projects_actions_default_unit_id_fkey FOREIGN KEY (actions_default_unit_id) REFERENCES units(unit_id) ON DELETE SET NULL ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE projects ADD CONSTRAINT projects_check_taxa_default_unit_id_fkey FOREIGN KEY (check_taxa_default_unit_id) REFERENCES units(unit_id) ON DELETE SET NULL ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE projects ADD CONSTRAINT projects_action_taxa_default_unit_id_fkey FOREIGN KEY (action_taxa_default_unit_id) REFERENCES units(unit_id) ON DELETE SET NULL ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE projects ADD CONSTRAINT projects_checks_default_unit_id_fkey FOREIGN KEY (checks_default_unit_id) REFERENCES units(unit_id) ON DELETE SET NULL ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE projects ADD CONSTRAINT projects_check_reports_default_unit_id_fkey FOREIGN KEY (check_reports_default_unit_id) REFERENCES units(unit_id) ON DELETE SET NULL ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE projects ADD CONSTRAINT projects_place_action_reports_default_unit_id_fkey FOREIGN KEY (action_reports_default_unit_id) REFERENCES units(unit_id) ON DELETE SET NULL ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED;

--------------------------------------------------------------
-- places
--
CREATE TABLE IF NOT EXISTS places(
  place_id uuid PRIMARY KEY DEFAULT uuidv7(),
  subproject_id uuid DEFAULT NULL REFERENCES subprojects(subproject_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  parent_id uuid DEFAULT NULL REFERENCES places(place_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  level integer DEFAULT 1,
  name text DEFAULT NULL,
  since integer DEFAULT NULL,
  until integer DEFAULT NULL,
  data jsonb DEFAULT NULL,
  geometry geometry(GeometryCollection, 4326) DEFAULT NULL,
  gps_accuracy_m double precision CHECK (gps_accuracy_m >= 0 AND gps_accuracy_m < 'Infinity'::double precision),
  bbox jsonb DEFAULT NULL,
  relevant_for_reports boolean DEFAULT TRUE,
  validation_state text DEFAULT NULL CHECK (validation_state IN ('to_validate', 'validated', 'returned')),
  validation_comment text DEFAULT NULL,
  validation_by text DEFAULT NULL,
  validation_at timestamptz DEFAULT NULL,
  label text DEFAULT NULL,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS places_subproject_id_idx ON places USING btree(subproject_id);
CREATE INDEX IF NOT EXISTS places_parent_id_idx ON places USING btree(parent_id);
CREATE INDEX IF NOT EXISTS places_level_idx ON places USING btree(level);
CREATE INDEX IF NOT EXISTS places_name_idx ON places USING btree(name);
CREATE INDEX IF NOT EXISTS places_label_idx ON places USING btree(label);
CREATE INDEX IF NOT EXISTS places_data_idx ON places USING gin(data);
CREATE INDEX IF NOT EXISTS places_geometry_idx ON places USING gist(geometry);

COMMENT ON TABLE places IS 'Places are where actions and checks are done. They can be organized in a hierarchy of one or two levels.';
COMMENT ON COLUMN places.subproject_id IS 'always set to optimize queries';
COMMENT ON COLUMN places.parent_id IS 'parent place. null for places of level 1';
COMMENT ON COLUMN places.level IS 'level of place: 1, 2';
COMMENT ON COLUMN places.name IS 'Name of place';
COMMENT ON COLUMN places.since IS 'start year of place';
COMMENT ON COLUMN places.until IS 'end year of place';
COMMENT ON COLUMN places.data IS 'Room for place specific data, defined in "fields" table';
COMMENT ON COLUMN projects.files_active_subprojects IS 'Whether files are used in table subprojects. Preset: true';
COMMENT ON COLUMN places.geometry IS 'geometry of place';
COMMENT ON COLUMN places.bbox IS 'bbox of the geometry. Set client-side on every change of geometry. Used to filter geometries for viewport client-side';
COMMENT ON COLUMN places.relevant_for_reports IS 'Whether place is relevant for reports. Preset: true';

--------------------------------------------------------------
-- actions
--
CREATE TABLE IF NOT EXISTS actions(
  action_id uuid PRIMARY KEY DEFAULT uuidv7(),
  place_id uuid DEFAULT NULL REFERENCES places(place_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  date date DEFAULT CURRENT_DATE,
  data jsonb DEFAULT NULL,
  geometry geometry(GeometryCollection, 4326) DEFAULT NULL,
  gps_accuracy_m double precision CHECK (gps_accuracy_m >= 0 AND gps_accuracy_m < 'Infinity'::double precision),
  bbox jsonb DEFAULT NULL,
  relevant_for_reports boolean DEFAULT TRUE,
  validation_state text DEFAULT NULL CHECK (validation_state IN ('to_validate', 'validated', 'returned')),
  validation_comment text DEFAULT NULL,
  validation_by text DEFAULT NULL,
  validation_at timestamptz DEFAULT NULL,
  label text GENERATED ALWAYS AS (coalesce(immutabledate(date), action_id::text)) STORED,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS actions_place_id_idx ON actions USING btree(place_id);
CREATE INDEX IF NOT EXISTS actions_date_idx ON actions USING btree(date);
CREATE INDEX IF NOT EXISTS actions_label_idx ON actions USING btree(label);
CREATE INDEX IF NOT EXISTS actions_data_idx ON actions USING gin(data);
CREATE INDEX IF NOT EXISTS actions_geometry_idx ON actions USING gist(geometry);

COMMENT ON TABLE actions IS 'Actions are what is done to improve the situation of (promote) the subproject in this place.';
COMMENT ON COLUMN actions.data IS 'Room for action specific data, defined in "fields" table';
COMMENT ON COLUMN actions.geometry IS 'geometry of action';
COMMENT ON COLUMN actions.bbox IS 'bbox of the geometry. Set client-side on every change of geometry. Used to filter geometries for viewport client-side';
COMMENT ON COLUMN actions.relevant_for_reports IS 'Whether action is relevant for reports. Preset: true';

--------------------------------------------------------------
-- action_quantities
--
CREATE TABLE IF NOT EXISTS action_quantities(
  action_quantity_id uuid PRIMARY KEY DEFAULT uuidv7(),
  action_id uuid DEFAULT NULL REFERENCES actions(action_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  unit_id uuid DEFAULT NULL REFERENCES units(unit_id) ON DELETE NO action ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  quantity_integer integer DEFAULT NULL,
  quantity_numeric double precision DEFAULT NULL,
  quantity_text text DEFAULT NULL,
  label text DEFAULT NULL,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS action_quantities_action_id_idx ON action_quantities USING btree(action_id);
CREATE INDEX IF NOT EXISTS action_quantities_unit_id_idx ON action_quantities USING btree(unit_id);
CREATE INDEX IF NOT EXISTS action_quantities_quantity_integer_idx ON action_quantities USING btree(quantity_integer);
CREATE INDEX IF NOT EXISTS action_quantities_quantity_numeric_idx ON action_quantities USING btree(quantity_numeric);
CREATE INDEX IF NOT EXISTS action_quantities_quantity_text_idx ON action_quantities USING btree(quantity_text);
CREATE INDEX IF NOT EXISTS action_quantities_label_idx ON action_quantities USING btree(label);

COMMENT ON TABLE action_quantities IS 'Quantities of actions. Measuring or assessing';
COMMENT ON COLUMN action_quantities.quantity_integer IS 'Used for integer quantities';
COMMENT ON COLUMN action_quantities.quantity_numeric IS 'Used for numeric quantities';
COMMENT ON COLUMN action_quantities.quantity_text IS 'Used for text quantities';

--------------------------------------------------------------
-- action_taxa
--
CREATE TABLE IF NOT EXISTS action_taxa(
  action_taxon_id uuid PRIMARY KEY DEFAULT uuidv7(),
  action_id uuid DEFAULT NULL REFERENCES actions(action_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  taxon_id uuid DEFAULT NULL REFERENCES taxa(taxon_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  unit_id uuid DEFAULT NULL REFERENCES units(unit_id) ON DELETE NO action ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  quantity_integer integer DEFAULT NULL,
  quantity_numeric double precision DEFAULT NULL,
  quantity_text text DEFAULT NULL,
  label text DEFAULT NULL,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS action_taxa_action_id_idx ON action_taxa USING btree(action_id);
CREATE INDEX IF NOT EXISTS action_taxa_taxon_id_idx ON action_taxa USING btree(taxon_id);
CREATE INDEX IF NOT EXISTS action_taxa_unit_id_idx ON action_taxa USING btree(unit_id);
CREATE INDEX IF NOT EXISTS action_taxa_quantity_integer_idx ON action_taxa USING btree(quantity_integer);
CREATE INDEX IF NOT EXISTS action_taxa_quantity_numeric_idx ON action_taxa USING btree(quantity_numeric);
CREATE INDEX IF NOT EXISTS action_taxa_quantity_text_idx ON action_taxa USING btree(quantity_text);
CREATE INDEX IF NOT EXISTS action_taxa_label_idx ON action_taxa USING btree(label);


--------------------------------------------------------------
-- checks
--
CREATE TABLE IF NOT EXISTS checks(
  check_id uuid PRIMARY KEY DEFAULT uuidv7(),
  place_id uuid DEFAULT NULL REFERENCES places(place_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  date date DEFAULT CURRENT_DATE,
  data jsonb DEFAULT NULL,
  geometry geometry(GeometryCollection, 4326) DEFAULT NULL,
  gps_accuracy_m double precision CHECK (gps_accuracy_m >= 0 AND gps_accuracy_m < 'Infinity'::double precision),
  bbox jsonb DEFAULT NULL,
  relevant_for_reports boolean DEFAULT TRUE,
  validation_state text DEFAULT NULL CHECK (validation_state IN ('to_validate', 'validated', 'returned')),
  validation_comment text DEFAULT NULL,
  validation_by text DEFAULT NULL,
  validation_at timestamptz DEFAULT NULL,
  label text GENERATED ALWAYS AS (coalesce(immutabledate(date), check_id::text)) STORED,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS checks_place_id_idx ON checks USING btree(place_id);
CREATE INDEX IF NOT EXISTS checks_date_idx ON checks USING btree(date);
CREATE INDEX IF NOT EXISTS checks_label_idx ON checks USING btree(label);
CREATE INDEX IF NOT EXISTS checks_data_idx ON checks USING gin(data);
CREATE INDEX IF NOT EXISTS checks_geometry_idx ON checks USING gist(geometry);

COMMENT ON TABLE checks IS 'Checks describe the situation of the subproject in this place.';
COMMENT ON COLUMN checks.data IS 'Room for check specific data, defined in "fields" table';
COMMENT ON COLUMN checks.bbox IS 'bbox of the geometry. Set client-side on every change of geometry. Used to filter geometries for viewport client-side';

--------------------------------------------------------------
-- check_quantities
--
CREATE TABLE IF NOT EXISTS check_quantities(
  check_quantity_id uuid PRIMARY KEY DEFAULT uuidv7(),
  check_id uuid DEFAULT NULL REFERENCES checks(check_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  -- with this reference to "on update cascade", when setting unit_id, live_query re-execution fails with memory error
  unit_id uuid DEFAULT NULL REFERENCES units(unit_id) ON DELETE NO action ON UPDATE no action DEFERRABLE INITIALLY DEFERRED,
  quantity_integer integer DEFAULT NULL,
  quantity_numeric double precision DEFAULT NULL,
  quantity_text text DEFAULT NULL,
  label text DEFAULT NULL,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS check_quantities_check_id_idx ON check_quantities USING btree(check_id);
CREATE INDEX IF NOT EXISTS check_quantities_unit_id_idx ON check_quantities USING btree(unit_id);
CREATE INDEX IF NOT EXISTS check_quantities_quantity_integer_idx ON check_quantities USING btree(quantity_integer);
CREATE INDEX IF NOT EXISTS check_quantities_quantity_numeric_idx ON check_quantities USING btree(quantity_numeric);
CREATE INDEX IF NOT EXISTS check_quantities_quantity_text_idx ON check_quantities USING btree(quantity_text);
CREATE INDEX IF NOT EXISTS check_quantities_label_idx ON check_quantities USING btree(label);

COMMENT ON TABLE check_quantities IS 'Quantities of checks i.e. the situation of the subproject in this place';
COMMENT ON COLUMN check_quantities.quantity_integer IS 'Used for integer quantities';
COMMENT ON COLUMN check_quantities.quantity_numeric IS 'Used for numeric quantities';
COMMENT ON COLUMN check_quantities.quantity_text IS 'Used for text quantities';

--------------------------------------------------------------
-- check_taxa
--
CREATE TABLE IF NOT EXISTS check_taxa(
  check_taxon_id uuid PRIMARY KEY DEFAULT uuidv7(),
  check_id uuid DEFAULT NULL REFERENCES checks(check_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  taxon_id uuid DEFAULT NULL REFERENCES taxa(taxon_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  unit_id uuid DEFAULT NULL REFERENCES units(unit_id) ON DELETE NO action ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  quantity_integer integer DEFAULT NULL,
  quantity_numeric double precision DEFAULT NULL,
  quantity_text text DEFAULT NULL,
  data jsonb DEFAULT NULL,
  label text DEFAULT NULL,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS check_taxa_check_id_idx ON check_taxa USING btree(check_id);
CREATE INDEX IF NOT EXISTS check_taxa_taxon_id_idx ON check_taxa USING btree(taxon_id);
CREATE INDEX IF NOT EXISTS check_taxa_unit_id_idx ON check_taxa USING btree(unit_id);
CREATE INDEX IF NOT EXISTS check_taxa_quantity_integer_idx ON check_taxa USING btree(quantity_integer);
CREATE INDEX IF NOT EXISTS check_taxa_quantity_numeric_idx ON check_taxa USING btree(quantity_numeric);
CREATE INDEX IF NOT EXISTS check_taxa_quantity_text_idx ON check_taxa USING btree(quantity_text);
CREATE INDEX IF NOT EXISTS check_taxa_label_idx ON check_taxa USING btree(label);


--------------------------------------------------------------
-- check_reports
--
CREATE TABLE IF NOT EXISTS check_reports(
  place_check_report_id uuid PRIMARY KEY DEFAULT uuidv7(),
  place_id uuid DEFAULT NULL REFERENCES places(place_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  year integer DEFAULT DATE_PART('year', now()::date),
  data jsonb DEFAULT NULL,
  validation_state text DEFAULT NULL CHECK (validation_state IN ('to_validate', 'validated', 'returned')),
  validation_comment text DEFAULT NULL,
  validation_by text DEFAULT NULL,
  validation_at timestamptz DEFAULT NULL,
  label text GENERATED ALWAYS AS (coalesce(year::text, place_check_report_id::text)) STORED,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS check_reports_place_id_idx ON check_reports USING btree(place_id);
CREATE INDEX IF NOT EXISTS check_reports_year_idx ON check_reports USING btree(year);
CREATE INDEX IF NOT EXISTS check_reports_label_idx ON check_reports USING btree(label);

COMMENT ON TABLE check_reports IS 'Reporting on the situation of the subproject in this place during checks.';
COMMENT ON COLUMN check_reports.year IS 'Year of report. Preset: current year';
COMMENT ON COLUMN check_reports.data IS 'Room for place check report specific data, defined in "fields" table';

--------------------------------------------------------------
-- check_report_quantities
--
CREATE TABLE IF NOT EXISTS check_report_quantities(
  place_check_report_quantity_id uuid PRIMARY KEY DEFAULT uuidv7(),
  place_check_report_id uuid DEFAULT NULL REFERENCES check_reports(place_check_report_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  unit_id uuid DEFAULT NULL REFERENCES units(unit_id) ON DELETE NO action ON UPDATE no action DEFERRABLE INITIALLY DEFERRED,
  quantity_integer integer DEFAULT NULL,
  quantity_numeric double precision DEFAULT NULL,
  quantity_text text DEFAULT NULL,
  label text DEFAULT NULL,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS check_report_quantities_place_check_report_id_idx ON check_report_quantities USING btree(place_check_report_id);
CREATE INDEX IF NOT EXISTS check_report_quantities_unit_id_idx ON check_report_quantities USING btree(unit_id);
CREATE INDEX IF NOT EXISTS check_report_quantities_quantity_integer_idx ON check_report_quantities USING btree(quantity_integer);
CREATE INDEX IF NOT EXISTS check_report_quantities_quantity_numeric_idx ON check_report_quantities USING btree(quantity_numeric);
CREATE INDEX IF NOT EXISTS check_report_quantities_quantity_text_idx ON check_report_quantities USING btree(quantity_text);
CREATE INDEX IF NOT EXISTS check_report_quantities_label_idx ON check_report_quantities USING btree(label);

COMMENT ON TABLE check_report_quantities IS 'Quantities of place check reports';
COMMENT ON COLUMN check_report_quantities.quantity_integer IS 'Used for integer quantities';
COMMENT ON COLUMN check_report_quantities.quantity_numeric IS 'Used for numeric quantities';
COMMENT ON COLUMN check_report_quantities.quantity_text IS 'Used for text quantities';

--------------------------------------------------------------
-- action_reports
--
CREATE TABLE IF NOT EXISTS action_reports(
  place_action_report_id uuid PRIMARY KEY DEFAULT uuidv7(),
  place_id uuid DEFAULT NULL REFERENCES places(place_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  year integer DEFAULT DATE_PART('year', now()::date),
  data jsonb DEFAULT NULL,
  validation_state text DEFAULT NULL CHECK (validation_state IN ('to_validate', 'validated', 'returned')),
  validation_comment text DEFAULT NULL,
  validation_by text DEFAULT NULL,
  validation_at timestamptz DEFAULT NULL,
  label text GENERATED ALWAYS AS (coalesce(year::text, place_action_report_id::text)) STORED,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS place_action_reports_place_id_idx ON action_reports USING btree(place_id);
CREATE INDEX IF NOT EXISTS place_action_reports_year_idx ON action_reports USING btree(year);
CREATE INDEX IF NOT EXISTS place_action_reports_label_idx ON action_reports USING btree(label);

COMMENT ON TABLE action_reports IS 'Reporting on actions taken in this place.';
COMMENT ON COLUMN action_reports.year IS 'Year of report. Preset: current year';
COMMENT ON COLUMN action_reports.data IS 'Room for place action report specific data, defined in "fields" table';

--------------------------------------------------------------
-- action_report_quantities
--
CREATE TABLE IF NOT EXISTS action_report_quantities(
  place_action_report_quantity_id uuid PRIMARY KEY DEFAULT uuidv7(),
  place_action_report_id uuid DEFAULT NULL REFERENCES action_reports(place_action_report_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  unit_id uuid DEFAULT NULL REFERENCES units(unit_id) ON DELETE NO action ON UPDATE no action DEFERRABLE INITIALLY DEFERRED,
  quantity_integer integer DEFAULT NULL,
  quantity_numeric double precision DEFAULT NULL,
  quantity_text text DEFAULT NULL,
  label text DEFAULT NULL,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS place_action_report_quantities_place_action_report_id_idx ON action_report_quantities USING btree(place_action_report_id);
CREATE INDEX IF NOT EXISTS place_action_report_quantities_unit_id_idx ON action_report_quantities USING btree(unit_id);
CREATE INDEX IF NOT EXISTS place_action_report_quantities_quantity_integer_idx ON action_report_quantities USING btree(quantity_integer);
CREATE INDEX IF NOT EXISTS place_action_report_quantities_quantity_numeric_idx ON action_report_quantities USING btree(quantity_numeric);
CREATE INDEX IF NOT EXISTS place_action_report_quantities_quantity_text_idx ON action_report_quantities USING btree(quantity_text);
CREATE INDEX IF NOT EXISTS place_action_report_quantities_label_idx ON action_report_quantities USING btree(label);

COMMENT ON TABLE action_report_quantities IS 'Quantities of place action reports';
COMMENT ON COLUMN action_report_quantities.quantity_integer IS 'Used for integer quantities';
COMMENT ON COLUMN action_report_quantities.quantity_numeric IS 'Used for numeric quantities';
COMMENT ON COLUMN action_report_quantities.quantity_text IS 'Used for text quantities';

--------------------------------------------------------------
-- messages
--
CREATE TABLE IF NOT EXISTS messages(
  message_id uuid PRIMARY KEY DEFAULT uuidv7(),
  date timestamp DEFAULT now(),
  message text DEFAULT NULL,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS messages_date_idx ON messages USING btree(date);

COMMENT ON TABLE messages IS 'System messages for users. No history tracking needed as these are transient notifications managed by the system.';

--------------------------------------------------------------
-- user_messages
--
CREATE TABLE IF NOT EXISTS user_messages(
  user_message_id uuid PRIMARY KEY DEFAULT uuidv7(),
  user_id uuid DEFAULT NULL REFERENCES users(user_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  message_id uuid DEFAULT NULL REFERENCES messages(message_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  read boolean DEFAULT FALSE,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS user_messages_user_id_idx ON user_messages USING btree(user_id);
CREATE INDEX IF NOT EXISTS user_messages_message_id_idx ON user_messages USING btree(message_id);

--------------------------------------------------------------
-- place_roles
--
CREATE TABLE IF NOT EXISTS place_roles(
  place_role_id uuid PRIMARY KEY DEFAULT uuidv7(),
  place_id uuid DEFAULT NULL REFERENCES places(place_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  project_user_id uuid NOT NULL REFERENCES project_users(project_user_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  "role" user_roles_enum NOT NULL,
  label text DEFAULT NULL,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS place_roles_place_id_idx ON place_roles USING btree(place_id);
CREATE INDEX IF NOT EXISTS place_roles_project_user_id_idx ON place_roles USING btree(project_user_id);
CREATE INDEX IF NOT EXISTS place_roles_label_idx ON place_roles USING btree(label);
ALTER TABLE place_roles
ADD CONSTRAINT place_roles_project_user_id_unique UNIQUE (project_user_id, place_id);


COMMENT ON TABLE place_roles IS 'Role assignments at place scope. One role per project_user per place';
COMMENT ON COLUMN place_roles.role IS 'One of: "read-specific", "read-all", "write-specific", "write-all", "design", "own". Only triggers may set "own"';
COMMENT ON COLUMN place_roles.label IS 'Maintained by trigger: directory email + role';

--------------------------------------------------------------
-- goals
--
CREATE TABLE IF NOT EXISTS goals(
  goal_id uuid PRIMARY KEY DEFAULT uuidv7(),
  subproject_id uuid DEFAULT NULL REFERENCES subprojects(subproject_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  year integer DEFAULT DATE_PART('year', now()::date),
  name text DEFAULT NULL,
  data jsonb DEFAULT NULL,
  validation_state text DEFAULT NULL CHECK (validation_state IN ('to_validate', 'validated', 'returned')),
  validation_comment text DEFAULT NULL,
  validation_by text DEFAULT NULL,
  validation_at timestamptz DEFAULT NULL,
  label text GENERATED ALWAYS AS (
    CASE 
      WHEN year is null then goal_id::text 
      WHEN nullif(name, '') is null then year || ': (no name)' 
      else year || ': ' || name 
    END
  ) STORED,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS goals_subproject_id_idx ON goals USING btree(subproject_id);
CREATE INDEX IF NOT EXISTS goals_year_idx ON goals USING btree(year);
CREATE INDEX IF NOT EXISTS goals_label_idx ON goals USING btree(label);

COMMENT ON TABLE goals IS 'What is to be achieved in the subproject in this year.';

--------------------------------------------------------------
-- goal_reports
--
CREATE TABLE IF NOT EXISTS goal_reports(
  goal_report_id uuid PRIMARY KEY DEFAULT uuidv7(),
  goal_id uuid DEFAULT NULL REFERENCES goals(goal_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  year integer DEFAULT DATE_PART('year', now()::date),
  data jsonb DEFAULT NULL,
  validation_state text DEFAULT NULL CHECK (validation_state IN ('to_validate', 'validated', 'returned')),
  validation_comment text DEFAULT NULL,
  validation_by text DEFAULT NULL,
  validation_at timestamptz DEFAULT NULL,
  label text DEFAULT NULL,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS goal_reports_goal_id_idx ON goal_reports USING btree(goal_id);
CREATE INDEX IF NOT EXISTS goal_reports_year_idx ON goal_reports USING btree(year);
CREATE INDEX IF NOT EXISTS goal_reports_label_idx ON goal_reports USING btree(label);

COMMENT ON TABLE goal_reports IS 'Reporting on the success of goals.';
COMMENT ON COLUMN goal_reports.year IS 'Year of report. Preset: current year';
COMMENT ON COLUMN goal_reports.data IS 'Room for goal report specific data, defined in "fields" table';

--------------------------------------------------------------
-- subproject_reports
--
CREATE TABLE IF NOT EXISTS subproject_reports(
  subproject_report_id uuid PRIMARY KEY DEFAULT uuidv7(),
  subproject_id uuid DEFAULT NULL REFERENCES subprojects(subproject_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  subproject_report_design_id uuid DEFAULT NULL, -- FK added after subproject_report_designs exists
  year integer DEFAULT DATE_PART('year', now()::date),
  data jsonb DEFAULT NULL,
  validation_state text DEFAULT NULL CHECK (validation_state IN ('to_validate', 'validated', 'returned')),
  validation_comment text DEFAULT NULL,
  validation_by text DEFAULT NULL,
  validation_at timestamptz DEFAULT NULL,
  label text GENERATED ALWAYS AS (coalesce(year::text, subproject_report_id::text)) STORED,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS subproject_reports_subproject_id_idx ON subproject_reports USING btree(subproject_id);
CREATE INDEX IF NOT EXISTS subproject_reports_year_idx ON subproject_reports USING btree(year);
CREATE INDEX IF NOT EXISTS subproject_reports_label_idx ON subproject_reports USING btree(label);

COMMENT ON TABLE subproject_reports IS 'Reporting on the success of subprojects.';
COMMENT ON COLUMN subproject_reports.year IS 'Year of report. Preset: current year';
COMMENT ON COLUMN subproject_reports.data IS 'Room for subproject report specific data, defined in "fields" table';

--------------------------------------------------------------
-- subproject_report_designs
--
CREATE TABLE IF NOT EXISTS subproject_report_designs(
  subproject_report_design_id uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id uuid DEFAULT NULL REFERENCES projects(project_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  name text DEFAULT NULL,
  label text GENERATED ALWAYS AS (coalesce(nullif(name, ''), subproject_report_design_id::text)) STORED,
  active boolean DEFAULT FALSE,
  design jsonb DEFAULT NULL,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL,
  CONSTRAINT unique_subproject_report_design_name UNIQUE NULLS NOT DISTINCT(project_id, name)
);
-- reports point at the design they were created with (the designs table is
-- created after subproject_reports, so the FK is added here)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'subproject_reports_subproject_report_design_id_fkey'
  ) THEN
    ALTER TABLE subproject_reports
      ADD CONSTRAINT subproject_reports_subproject_report_design_id_fkey
      FOREIGN KEY (subproject_report_design_id) REFERENCES subproject_report_designs(subproject_report_design_id)
      ON DELETE SET NULL ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS subproject_report_designs_project_id_idx ON subproject_report_designs USING btree(project_id);
CREATE INDEX IF NOT EXISTS subproject_report_designs_label_idx ON subproject_report_designs USING btree(label);
CREATE UNIQUE INDEX IF NOT EXISTS subproject_report_designs_one_active_idx ON subproject_report_designs (project_id) WHERE active = TRUE;

COMMENT ON TABLE subproject_report_designs IS 'Design of subproject reports, stored as JSON.';
COMMENT ON COLUMN subproject_report_designs.active IS 'Whether this design is the active one in use. Only one design per project may be active. Preset: false.';
COMMENT ON COLUMN subproject_report_designs.design IS 'JSON design of the subproject report.';


--------------------------------------------------------------
-- project_reports
--
CREATE TABLE IF NOT EXISTS project_reports(
  project_report_id uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id uuid DEFAULT NULL REFERENCES projects(project_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  year integer DEFAULT DATE_PART('year', now()::date),
  data jsonb DEFAULT NULL,
  label text GENERATED ALWAYS AS (coalesce(year::text, project_report_id::text)) STORED,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS project_reports_project_id_idx ON project_reports USING btree(project_id);
CREATE INDEX IF NOT EXISTS project_reports_year_idx ON project_reports USING btree(year);
CREATE INDEX IF NOT EXISTS project_reports_label_idx ON project_reports USING btree(label);

COMMENT ON TABLE project_reports IS 'Reporting on the success of projects.';
COMMENT ON COLUMN project_reports.year IS 'Year of report. Preset: current year';
COMMENT ON COLUMN project_reports.data IS 'Room for project report specific data, defined in "fields" table';


--------------------------------------------------------------
-- project_report_subdesigns
-- per project multiple customizable subdesigns can be stored
-- they give an overview over all subprojects
-- they can be added to the project report design
-- TODO: find out how to do like what is done in apflora
-- maybe add templates? templates including fields?
--
CREATE TABLE IF NOT EXISTS project_report_subdesigns(
  project_report_subdesign_id uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id uuid DEFAULT NULL REFERENCES projects(project_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  name text DEFAULT NULL,
  design jsonb DEFAULT NULL,
  label text GENERATED ALWAYS AS (coalesce(nullif(name, ''), project_report_subdesign_id::text)) STORED,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS project_report_subdesigns_project_id_idx ON project_report_subdesigns USING btree(project_id);
CREATE INDEX IF NOT EXISTS project_report_subdesigns_label_idx ON project_report_subdesigns USING btree(label);

COMMENT ON TABLE project_report_subdesigns IS 'Customizable subdesigns for project reports, stored as JSON.';
COMMENT ON COLUMN project_report_subdesigns.design IS 'JSON design of the project report subdesign.';


--------------------------------------------------------------
-- project_report_designs
--
CREATE TABLE IF NOT EXISTS project_report_designs(
  project_report_design_id uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id uuid DEFAULT NULL REFERENCES projects(project_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  name text DEFAULT NULL,
  label text GENERATED ALWAYS AS (coalesce(nullif(name, ''), project_report_design_id::text)) STORED,
  active boolean DEFAULT FALSE,
  design jsonb DEFAULT NULL,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL,
  CONSTRAINT unique_project_report_design_name UNIQUE NULLS NOT DISTINCT(project_id, name)
);

CREATE INDEX IF NOT EXISTS project_report_designs_project_id_idx ON project_report_designs USING btree(project_id);
CREATE INDEX IF NOT EXISTS project_report_designs_label_idx ON project_report_designs USING btree(label);
CREATE UNIQUE INDEX IF NOT EXISTS project_report_designs_one_active_idx ON project_report_designs (project_id) WHERE active = TRUE;

COMMENT ON TABLE project_report_designs IS 'Customizable designs for project reports, stored as JSON.';
COMMENT ON COLUMN project_report_designs.active IS 'Whether this design is the active one in use. Only one design per project may be active. Preset: false.';
COMMENT ON COLUMN project_report_designs.design IS 'JSON design of the project report design.';


--------------------------------------------------------------
-- files
--
CREATE TABLE IF NOT EXISTS files(
  file_id uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id uuid DEFAULT NULL REFERENCES projects(project_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  subproject_id uuid DEFAULT NULL REFERENCES subprojects(subproject_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  place_id uuid DEFAULT NULL REFERENCES places(place_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  action_id uuid DEFAULT NULL REFERENCES actions(action_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  check_id uuid DEFAULT NULL REFERENCES checks(check_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  name text DEFAULT NULL, -- file-upload-success-event.detail.name
  size bigint DEFAULT NULL, -- file-upload-success-event.detail.size
  label text GENERATED ALWAYS AS (coalesce(nullif(name, ''), file_id::text)) STORED,
  data jsonb DEFAULT NULL, -- TODO: not defineable in fields table!!
  mimetype text DEFAULT NULL, -- file-upload-success-event.detail.mimeType
  -- need width and height to get the aspect ratio of the image
  width integer DEFAULT NULL, -- file-upload-success-event.detail.fileInfo.image.width
  height integer DEFAULT NULL, -- file-upload-success-event.detail.fileInfo.image.height
  file bytea DEFAULT NULL,
  preview bytea DEFAULT NULL,
  url text DEFAULT NULL, -- file-upload-success-event.detail.cdnUrl
  uuid uuid DEFAULT NULL, -- file-upload-success-event.detail.uuid
  preview_uuid uuid DEFAULT NULL, -- https://uploadcare.com/docs/transformations/document-conversion/
  offline boolean DEFAULT FALSE,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS files_project_id_idx ON files USING btree(project_id);
CREATE INDEX IF NOT EXISTS files_subproject_id_idx ON files USING btree(subproject_id);
CREATE INDEX IF NOT EXISTS files_place_id_idx ON files USING btree(place_id);
CREATE INDEX IF NOT EXISTS files_action_id_idx ON files USING btree(action_id);
CREATE INDEX IF NOT EXISTS files_check_id_idx ON files USING btree(check_id);
CREATE INDEX IF NOT EXISTS files_label_idx ON files USING btree(label);
CREATE INDEX IF NOT EXISTS files_name_idx ON files USING btree(name);

COMMENT ON TABLE files IS 'used to store files.';
COMMENT ON COLUMN files.data IS 'Room for file specific data, defined in "fields" table';
COMMENT ON COLUMN files.mimetype IS 'mimetype of file, used to know how to open or preview it';
COMMENT ON COLUMN files.file IS 'file content';
COMMENT ON COLUMN files.url IS 'URL of file, if it is saved on a web service';

-- per-file offline availability (2026-11); heal databases created before
-- the schema caught up
ALTER TABLE files
ADD COLUMN IF NOT EXISTS offline boolean DEFAULT FALSE;

COMMENT ON COLUMN files.offline IS 'Marked by writers as available offline; fetched into the device''s service-worker cache (requires projects.files_offline). Preset: false.';

--------------------------------------------------------------
-- field_types
--
CREATE TABLE IF NOT EXISTS field_types(
  field_type_id uuid PRIMARY KEY DEFAULT uuidv7(),
  name text DEFAULT NULL,
  -- no account_id as field_types are predefined for all projects
  sort smallint DEFAULT NULL,
  comment text,
  label text GENERATED ALWAYS AS (coalesce(nullif(name, ''), field_type_id::text)) STORED,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS field_types_name_idx ON field_types USING btree(name);
CREATE INDEX IF NOT EXISTS field_types_sort_idx ON field_types USING btree(sort);
CREATE INDEX IF NOT EXISTS field_types_label_idx ON field_types USING btree(label);

COMMENT ON TABLE field_types IS 'Root-level field type definitions. No history tracking needed as these are application-level configuration managed by administrators.';

--------------------------------------------------------------
-- widget_types
--
CREATE TABLE IF NOT EXISTS widget_types(
  widget_type_id uuid PRIMARY KEY DEFAULT uuidv7(),
  name text DEFAULT NULL,
  -- no account_id as field_types are predefined for all projects
  needs_list boolean DEFAULT FALSE,
  sort smallint DEFAULT NULL,
  comment text,
  label text GENERATED ALWAYS AS (coalesce(nullif(name, ''), widget_type_id::text)) STORED,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS widget_types_name_idx ON widget_types USING btree(name);
CREATE INDEX IF NOT EXISTS widget_types_sort_idx ON widget_types USING btree(sort);
CREATE INDEX IF NOT EXISTS widget_types_label_idx ON widget_types USING btree(label);

COMMENT ON TABLE widget_types IS 'Root-level widget type definitions. No history tracking needed as these are application-level configuration managed by administrators.';

--------------------------------------------------------------
-- widgets_for_fields
--
CREATE TABLE IF NOT EXISTS widgets_for_fields(
  widget_for_field_id uuid PRIMARY KEY DEFAULT uuidv7(),
  field_type_id uuid DEFAULT NULL REFERENCES field_types(field_type_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  widget_type_id uuid DEFAULT NULL REFERENCES widget_types(widget_type_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  label text DEFAULT NULL,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS widgets_for_fields_field_type_id_idx ON widgets_for_fields(field_type_id);
CREATE INDEX IF NOT EXISTS widgets_for_fields_widget_type_id_idx ON widgets_for_fields(widget_type_id);
CREATE INDEX IF NOT EXISTS widgets_for_fields_label_idx ON widgets_for_fields(label);

COMMENT ON TABLE widgets_for_fields IS 'Mapping of field types to widget types. No history tracking needed as this is root-level configuration managed by administrators.';

--------------------------------------------------------------
-- fields
--
CREATE TABLE IF NOT EXISTS fields(
  field_id uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id uuid DEFAULT NULL REFERENCES projects(project_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  account_id uuid DEFAULT NULL REFERENCES accounts(account_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  table_name text DEFAULT NULL,
  level integer DEFAULT 1,
  field_type_id uuid DEFAULT NULL REFERENCES field_types(field_type_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  widget_type_id uuid DEFAULT NULL REFERENCES widget_types(widget_type_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  name text DEFAULT NULL,
  field_label text DEFAULT NULL,
  list_id uuid DEFAULT NULL REFERENCES lists(list_id) ON DELETE NO action ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  preset text DEFAULT NULL,
  obsolete boolean DEFAULT FALSE,
  label text GENERATED ALWAYS AS (
    CASE 
      WHEN table_name is null then field_id::text 
      WHEN nullif(name, '') is null then table_name || '.' || field_id::text 
      WHEN level is null then table_name || '.' || name
      ELSE table_name || '.' || name || ' ' || level
    END
  ) STORED,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS fields_project_id_idx ON fields USING btree(project_id);
CREATE INDEX IF NOT EXISTS fields_account_id_idx ON fields USING btree(account_id);
CREATE INDEX IF NOT EXISTS fields_table_name_idx ON fields USING btree(table_name);
CREATE INDEX IF NOT EXISTS fields_level_idx ON fields USING btree(level);
CREATE INDEX IF NOT EXISTS fields_field_type_id_idx ON fields USING btree(field_type_id);
CREATE INDEX IF NOT EXISTS fields_widget_type_id_idx ON fields USING btree(widget_type_id);
CREATE INDEX IF NOT EXISTS fields_name_idx ON fields USING btree(name);
CREATE INDEX IF NOT EXISTS fields_list_id_idx ON fields USING btree(list_id);
CREATE INDEX IF NOT EXISTS fields_label_idx ON fields USING btree(label);
CREATE INDEX IF NOT EXISTS fields_obsolete_idx ON fields USING btree((1))
WHERE
  obsolete;

COMMENT ON TABLE fields IS 'Root-level form field definitions. No history tracking needed as these are application-level configuration managed by administrators.';
COMMENT ON COLUMN fields.table_name IS 'table, on which this field is used inside the jsob field "data"';
COMMENT ON COLUMN fields.level IS 'level of field if places or below: 1, 2';


--------------------------------------------------------------
-- field_sorts
--
-- this table is used to store the sort order of fields per table_name
-- https://stackoverflow.com/a/35456954/712005
CREATE TABLE IF NOT EXISTS field_sorts(
  field_sort_id uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id uuid DEFAULT NULL REFERENCES projects(project_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  table_name text DEFAULT NULL,
  sorted_field_ids uuid[] DEFAULT NULL,
  sorted_items text[] DEFAULT NULL,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL,
  UNIQUE(project_id, table_name)
);

CREATE INDEX IF NOT EXISTS field_sorts_project_id_idx ON field_sorts USING btree(project_id);
CREATE INDEX IF NOT EXISTS field_sorts_table_name_idx ON field_sorts USING btree(table_name);
CREATE INDEX IF NOT EXISTS field_sorts_sorted_field_ids_idx ON field_sorts USING gin(sorted_field_ids);

COMMENT ON TABLE field_sorts IS 'Stores the sort order of fields per table_name';
COMMENT ON COLUMN field_sorts.sorted_field_ids IS 'The sorted data fields (fields.field_id) of the table, in order. Kept in step with sorted_items, which also holds them';
COMMENT ON COLUMN field_sorts.sorted_items IS 'The order of the auto-generated form of the table: its real columns next to its data fields. Values name the items like the components of form_designs.design do: "field_<fields.field_id>" and "column_<column name>". Null = no order was saved, the form shows its fixed layout. Example: {"column_name","field_018f...","column_relevant_for_reports"}';

--------------------------------------------------------------
-- field_groups
--
CREATE TABLE IF NOT EXISTS field_groups(
  field_group_id uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id uuid DEFAULT NULL REFERENCES projects(project_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  table_name text DEFAULT NULL,
  name text DEFAULT NULL,
  -- jsonb, not uuid[]: temporal_tables cannot version array-typed columns
  sorted_field_ids jsonb DEFAULT NULL,
  label text GENERATED ALWAYS AS (coalesce(nullif(name, ''), field_group_id::text)) STORED,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL
);

-- the uuid[] -> jsonb conversion (2026-11): heal databases created before
-- the schema caught up
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'field_groups'
      AND column_name = 'sorted_field_ids' AND udt_name = '_uuid'
  ) THEN
    ALTER TABLE field_groups
      ALTER COLUMN sorted_field_ids TYPE jsonb USING to_jsonb(sorted_field_ids);
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS field_groups_project_id_idx ON field_groups USING btree(project_id);
CREATE INDEX IF NOT EXISTS field_groups_table_name_idx ON field_groups USING btree(table_name);
CREATE INDEX IF NOT EXISTS field_groups_label_idx ON field_groups USING btree(label);

COMMENT ON COLUMN field_groups.table_name IS 'Table the grouped fields belong to. Currently only "checks"';
COMMENT ON COLUMN field_groups.name IS 'Name of the group. Example: "Biotop" (the biotope fields of a check)';
COMMENT ON COLUMN field_groups.sorted_field_ids IS 'field_ids (fields.field_id) of the group, in form order, as jsonb (temporal_tables cannot version array columns). No foreign key; ids of deleted fields are ignored when rendering';
COMMENT ON TABLE field_groups IS 'Named groups of fields of a table. Table views use them to show only a subset of the columns. Example: "Biotop": the biotope fields of a check';

--------------------------------------------------------------
-- table_views
--
-- the filtered_views -> table_views rename (2026-11): heal databases
-- created before the schema caught up
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_tables
    WHERE schemaname = 'public' AND tablename = 'filtered_views'
  ) AND NOT EXISTS (
    SELECT 1 FROM pg_tables
    WHERE schemaname = 'public' AND tablename = 'table_views'
  ) THEN
    ALTER TABLE filtered_views RENAME TO table_views;
    ALTER TABLE table_views RENAME COLUMN filtered_view_id TO table_view_id;
    ALTER TABLE table_views RENAME CONSTRAINT filtered_views_pkey TO table_views_pkey;
    ALTER INDEX IF EXISTS filtered_views_project_id_idx RENAME TO table_views_project_id_idx;
    ALTER INDEX IF EXISTS filtered_views_table_name_idx RENAME TO table_views_table_name_idx;
    ALTER INDEX IF EXISTS filtered_views_sort_idx RENAME TO table_views_sort_idx;
    ALTER INDEX IF EXISTS filtered_views_label_idx RENAME TO table_views_label_idx;
  END IF;
END
$$;

CREATE TABLE IF NOT EXISTS table_views(
  table_view_id uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id uuid DEFAULT NULL REFERENCES projects(project_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  table_name text DEFAULT NULL,
  name_singular_de text DEFAULT NULL,
  name_plural_de text DEFAULT NULL,
  name_singular_en text DEFAULT NULL,
  name_plural_en text DEFAULT NULL,
  name_singular_fr text DEFAULT NULL,
  name_plural_fr text DEFAULT NULL,
  name_singular_it text DEFAULT NULL,
  name_plural_it text DEFAULT NULL,
  filter jsonb DEFAULT NULL,
  field_group_id uuid DEFAULT NULL REFERENCES field_groups(field_group_id) ON DELETE SET NULL ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  label_by jsonb DEFAULT NULL,
  label_recipe jsonb DEFAULT NULL,
  order_by text DEFAULT NULL,
  sort integer DEFAULT 0,
  label text GENERATED ALWAYS AS (coalesce(nullif(name_plural_de, ''), table_view_id::text)) STORED,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL
);

-- for databases healed from the filtered_views rename (where the column
-- did not exist yet); no-op on fresh databases
ALTER TABLE table_views
ADD COLUMN IF NOT EXISTS field_group_id uuid DEFAULT NULL REFERENCES field_groups(field_group_id) ON DELETE SET NULL ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED;

CREATE INDEX IF NOT EXISTS table_views_project_id_idx ON table_views USING btree(project_id);
CREATE INDEX IF NOT EXISTS table_views_table_name_idx ON table_views USING btree(table_name);
CREATE INDEX IF NOT EXISTS table_views_field_group_id_idx ON table_views USING btree(field_group_id);
CREATE INDEX IF NOT EXISTS table_views_sort_idx ON table_views USING btree(sort);
CREATE INDEX IF NOT EXISTS table_views_label_idx ON table_views USING btree(label);

COMMENT ON COLUMN table_views.table_name IS 'Table this view is defined on. Currently only "checks"';
COMMENT ON COLUMN table_views.name_singular_de IS 'German singular name. Example: "Feld-Kontrolle"';
COMMENT ON COLUMN table_views.name_plural_de IS 'German plural name. Example: "Feld-Kontrollen"';
COMMENT ON COLUMN table_views.filter IS 'Optional static row filter in the same format as user table row filters: array of OR-conditions, each an object of AND column conditions. Keys prefixed "data." target the jsonb data column. Use {"$eq": value} for exact matches and {"$ne": value} for negated matches (null values included). Example: [{"data.typ": {"$eq": "Kontrolle"}}]. Null/empty = all rows';
COMMENT ON COLUMN table_views.field_group_id IS 'Optional field group: the view shows only these columns. Null = all columns';
COMMENT ON COLUMN table_views.label_by IS 'Names of data fields appended to the year to label the rows of the view, in apf2 manner: lpad(year), then colon, then the value of each field. Empty/null = year only';
COMMENT ON COLUMN table_views.sort IS 'Sort order of the views in navigation';
COMMENT ON TABLE table_views IS 'Named views on tables, separating rows by an optional filter and/or columns by an optional field group. Example: two views on checks: "Feld-Kontrollen" (typ = Kontrolle) and "Freiwilligen-Kontrollen" (typ = Freiwilligen-Kontrolle). Enabled per place level via place_levels.table_views';

--------------------------------------------------------------
-- form_designs
--
CREATE TABLE IF NOT EXISTS form_designs(
  form_design_id uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id uuid NOT NULL REFERENCES projects(project_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  table_name text NOT NULL,
  table_view_id uuid DEFAULT NULL REFERENCES table_views(table_view_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  active boolean NOT NULL DEFAULT FALSE,
  design jsonb DEFAULT NULL,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS form_designs_project_id_idx ON form_designs USING btree(project_id);
CREATE INDEX IF NOT EXISTS form_designs_table_name_idx ON form_designs USING btree(table_name);
CREATE INDEX IF NOT EXISTS form_designs_table_view_id_idx ON form_designs USING btree(table_view_id);
-- one design per form target: the plain form of a table (table_view_id
-- NULL) or one table view
CREATE UNIQUE INDEX IF NOT EXISTS form_designs_one_per_target_idx
ON form_designs (project_id, table_name, coalesce(table_view_id, '00000000-0000-0000-0000-000000000000'::uuid));

COMMENT ON COLUMN form_designs.table_name IS 'Table whose form is designed. Example: "checks"';
COMMENT ON COLUMN form_designs.table_view_id IS 'Optional table view whose form is designed. Null = the plain form of table_name. Preset: NULL';
COMMENT ON COLUMN form_designs.active IS 'Whether the designed form replaces the auto-generated one. False = the auto-generated form is in use. Preset: false';
COMMENT ON COLUMN form_designs.design IS 'JSON design of the form (Puck)';
COMMENT ON TABLE form_designs IS 'Self-designed data entry forms replacing the auto-generated one, stored as JSON (Puck). One design per form target (plain form of a table or a table view); "active" toggles between the auto-generated and the designed form';

--------------------------------------------------------------
--observation_imports
--
CREATE TYPE observation_imports_geometry_methods_enum AS ENUM ('coordinates', 'geojson');
CREATE TYPE observation_imports_absence_methods_enum AS ENUM ('boolean_column', 'sql_expression');

CREATE TABLE IF NOT EXISTS observation_imports(
  observation_import_id uuid PRIMARY KEY DEFAULT uuidv7(),
  subproject_id uuid DEFAULT NULL REFERENCES subprojects(subproject_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  created_time timestamptz DEFAULT now(),
  inserted_count integer DEFAULT NULL,
  id_field text DEFAULT NULL,
  geometry_method observation_imports_geometry_methods_enum DEFAULT NULL,
  geojson_geometry_field text DEFAULT NULL,
  x_coordinate_field text DEFAULT NULL,
  y_coordinate_field text DEFAULT NULL,
  crs text DEFAULT 4326,
  absence_method observation_imports_absence_methods_enum DEFAULT NULL,
  absence_field text DEFAULT NULL, -- boolean data column marking absences, used when absence_method = 'boolean_column'
  absence_expression text DEFAULT NULL, -- boolean SQL expression over the row, used when absence_method = 'sql_expression'
  label_creation jsonb DEFAULT NULL, -- Array of objects with keys: type (field, separator), value (fieldname, separating text), id (required by react-beautiful-dnd)
  name text DEFAULT NULL,
  attribution text DEFAULT NULL,
  previous_import uuid DEFAULT NULL REFERENCES observation_imports(observation_import_id) ON DELETE NO action ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  download_from_gbif boolean DEFAULT NULL,
  gbif_filters jsonb DEFAULT NULL, -- TODO: use project geometry to filter by area?
  gbif_download_key text DEFAULT NULL,
  gbif_error text DEFAULT NULL,
  label text GENERATED ALWAYS AS (coalesce(nullif(name, ''), observation_import_id::text)) STORED,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS observation_imports_subproject_id_idx ON observation_imports USING btree(subproject_id);
CREATE INDEX IF NOT EXISTS observation_imports_created_time_idx ON observation_imports USING btree(created_time);
CREATE INDEX IF NOT EXISTS observation_imports_previous_import_idx ON observation_imports USING btree(previous_import);
CREATE INDEX IF NOT EXISTS observation_imports_label_idx ON observation_imports USING btree(label);

COMMENT ON TABLE observation_imports IS 'observation imports. Used also for species (when from gbif, of an area, format: SPECIES_LIST). Is created in client, synced to server, executed by gbif backend server, written to db and synced back to client';
COMMENT ON COLUMN observation_imports.previous_import IS 'What import does this one update/replace/extend?';
COMMENT ON COLUMN observation_imports.gbif_filters IS 'area, groups, speciesKeys...';

--------------------------------------------------------------
-- observations
--
-- INSERT INTO observation_imports(observation_import_id, account_id, subproject_id, gbif_filters, created_time, gbif_download_key, gbif_error, inserted_count, attribution)
--   VALUES ('018e1dc5-992e-7167-a294-434163a27d4b', '018cf958-27e2-7000-90d3-59f024d467be', '018cfd27-ee92-7000-b678-e75497d6c60e', '{"area": "POLYGON((0 0, 0 1, 1 1, 1 0, 0 0))"}', '2020-01-01T00:00:00Z', '00000000-0000-0000-0000-000000000000', NULL, 0, NULL);
CREATE TABLE IF NOT EXISTS observations(
  observation_id uuid PRIMARY KEY DEFAULT uuidv7(),
  observation_import_id uuid DEFAULT NULL REFERENCES observation_imports(observation_import_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  place_id uuid DEFAULT NULL REFERENCES places(place_id) ON DELETE SET NULL ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  not_to_assign boolean DEFAULT FALSE, -- TODO: index?,
  absence boolean DEFAULT FALSE, -- derived on import using observation_imports.absence_method and it's field/expression
  validation_state text DEFAULT NULL CHECK (validation_state IN ('to_validate', 'validated', 'returned')),
  validation_comment text,
  validation_by text,
  validation_at timestamptz,
  comment text DEFAULT NULL,
  data jsonb DEFAULT NULL,
  id_in_source text DEFAULT NULL, -- extracted from data using observation_import_id.id_field
  geometry geometry(GeometryCollection, 4326) DEFAULT NULL, -- extracted from data using observation_import_id.geometry_method and it's field(s)
  label text DEFAULT NULL,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS observations_observation_import_id_idx ON observations USING btree(observation_import_id);
CREATE INDEX IF NOT EXISTS observations_place_id_idx ON observations USING btree(place_id);
CREATE INDEX IF NOT EXISTS observations_label_idx ON observations USING btree(label);
CREATE INDEX IF NOT EXISTS observations_data_idx ON observations USING gin(data);
CREATE INDEX IF NOT EXISTS observations_geometry_idx ON observations USING gist(geometry);

COMMENT ON TABLE observations IS 'observations. Imported for subprojects (species projects) or projects (biotope projects).';
COMMENT ON COLUMN observations.place_id IS 'The place this observation is assigned to.';
COMMENT ON COLUMN observations.id_in_source IS 'Used to replace previously imported observations';
COMMENT ON COLUMN observations.absence IS 'confirmed absence — the record states the species was NOT found';
COMMENT ON COLUMN observations.geometry IS 'geometry of observation. Extracted from data to show the observation on a map';
COMMENT ON COLUMN observations.data IS 'data as received from GBIF';
COMMENT ON COLUMN observations.label IS 'label of observation, used to show it in the UI. Created on import';

--------------------------------------------------------------
-- wms_services
--
CREATE TABLE IF NOT EXISTS wms_services(
  wms_service_id uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id uuid NOT NULL REFERENCES projects(project_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  url text DEFAULT NULL,
  image_formats jsonb DEFAULT NULL, -- available image formats. text array
  image_format text DEFAULT NULL, -- prefered image format
  version text DEFAULT NULL,
  info_formats jsonb DEFAULT NULL, -- available info formats. text array
  info_format text DEFAULT NULL, -- preferred info format
  default_crs text DEFAULT NULL, -- TODO: does this exist in capabilities? if yes: use as in wfs. If not: remove
  label text GENERATED ALWAYS AS (coalesce(nullif(url, ''), wms_service_id::text)) STORED,
  -- offline maps (offline-maps-proposal.md, D6), as on tile_layers
  offline_allowed boolean DEFAULT FALSE,
  offline_max_days integer DEFAULT NULL,
  offline_max_zoom integer DEFAULT NULL,
  offline_max_tiles integer DEFAULT NULL,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS wms_services_project_id_idx ON wms_services USING btree(project_id);
CREATE INDEX IF NOT EXISTS wms_services_url_idx ON wms_services USING btree(url);
CREATE INDEX IF NOT EXISTS wms_services_label_idx ON wms_services USING btree(label);

--------------------------------------------------------------
-- wms_service_layers
--
CREATE TABLE IF NOT EXISTS wms_service_layers(
  wms_service_layer_id uuid PRIMARY KEY DEFAULT uuidv7(),
  wms_service_id uuid DEFAULT NULL REFERENCES wms_services(wms_service_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  name text DEFAULT NULL,
  label text DEFAULT NULL,
  queryable boolean DEFAULT NULL,
  legend_url text DEFAULT NULL,
  legend_image bytea DEFAULT NULL,
  extent jsonb DEFAULT NULL, -- WGS84 layer extent {xMin,yMin,xMax,yMax} from the capabilities BoundingBox, reprojected where needed; powers zoom-to-layer
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS wms_service_layers_wms_service_id_idx ON wms_service_layers USING btree(wms_service_id);
-- one row per layer name and service: capabilities fetches race (the fetch
-- button in two tabs, or on two devices), the loser's insert is rejected
-- instead of duplicating every layer in the dropdown
CREATE UNIQUE INDEX IF NOT EXISTS wms_service_layers_service_name_idx ON wms_service_layers USING btree(wms_service_id, name);

--------------------------------------------------------------
-- wms_layers
--
-- TODO: create table for wmts
-- wmts_url_template text DEFAULT NULL,
-- wmts_subdomains jsonb DEFAULT NULL, -- array of text
CREATE TABLE IF NOT EXISTS wms_layers(
  wms_layer_id uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id uuid NOT NULL REFERENCES projects(project_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  wms_service_id uuid DEFAULT NULL REFERENCES wms_services(wms_service_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  wms_service_layer_name text DEFAULT NULL, -- a name from wms_service_layers. NOT referenced because the uuid changes when the service is updated
  label text DEFAULT NULL,
  local_data_size integer DEFAULT NULL,
  local_data_bounds jsonb DEFAULT NULL,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS wms_layers_project_id_idx ON wms_layers USING btree(project_id);
CREATE INDEX IF NOT EXISTS wms_layers_wms_service_id_idx ON wms_layers USING btree(wms_service_id);
CREATE INDEX IF NOT EXISTS wms_layers_wms_service_layer_name_idx ON wms_layers USING btree(wms_service_layer_name);

COMMENT ON TABLE wms_layers IS 'Goal: Bring your own wms layers. Not versioned (not recorded and only added by manager).';
COMMENT ON COLUMN wms_layers.local_data_size IS 'Size of locally saved image data';
COMMENT ON COLUMN wms_layers.local_data_bounds IS 'Array of bounds and their size of locally saved image data';

--------------------------------------------------------------
-- wfs_services
--
CREATE TABLE IF NOT EXISTS wfs_services(
  wfs_service_id uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id uuid NOT NULL REFERENCES projects(project_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  url text DEFAULT NULL,
  version text DEFAULT NULL, -- often: 1.1.0 or 2.0.0
  info_formats jsonb DEFAULT NULL, -- available info formats. text array
  info_format text DEFAULT NULL, -- preferred info format
  default_crs text DEFAULT NULL, -- TODO: does this exist in capabilities? if yes: use as in wfs. If not: remove
  label text GENERATED ALWAYS AS (coalesce(nullif(url, ''), wfs_service_id::text)) STORED,
  -- offline maps (offline-maps-proposal.md, D6): vectors have no zoom
  offline_allowed boolean DEFAULT FALSE,
  offline_max_days integer DEFAULT NULL,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS wfs_services_project_id_idx ON wfs_services USING btree(project_id);
CREATE INDEX IF NOT EXISTS wfs_services_url_idx ON wfs_services USING btree(url);
CREATE INDEX IF NOT EXISTS wfs_services_label_idx ON wfs_services USING btree(label);

COMMENT ON TABLE wfs_services IS 'A layer of a WFS service.';
COMMENT ON COLUMN wfs_services.default_crs IS 'It seems that this is the crs bbox calls have to be made in';

--------------------------------------------------------------
-- wfs_service_layers
--
CREATE TABLE IF NOT EXISTS wfs_service_layers(
  wfs_service_layer_id uuid PRIMARY KEY DEFAULT uuidv7(),
  wfs_service_id uuid DEFAULT NULL REFERENCES wfs_services(wfs_service_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  name text DEFAULT NULL,
  label text DEFAULT NULL,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL
  -- TODO: add list of fields? How to enable displaying by field values?
);

CREATE INDEX IF NOT EXISTS wfs_service_layers_wfs_service_id_idx ON wfs_service_layers USING btree(wfs_service_id);
-- see wms_service_layers_service_name_idx
CREATE UNIQUE INDEX IF NOT EXISTS wfs_service_layers_service_name_idx ON wfs_service_layers USING btree(wfs_service_id, name);

--------------------------------------------------------------
-- vector_layers
--
CREATE TYPE vector_layer_types_enum AS ENUM (
  'wfs', 'upload', 'own',
  'places1', 'places2',
  'actions1', 'actions2',
  'checks1', 'checks2',
  'observations_assigned1', 'observations_assigned_lines1',
  'observations_assigned2', 'observations_assigned_lines2',
  'observations_to_assess', 'observations_not_to_assign'
);

CREATE TYPE vector_layer_own_tables_enum AS ENUM (
  'places', 'actions', 'checks',
  'observations_assigned', 'observations_assigned_lines',
  'observations_to_assess', 'observations_not_to_assign', 'current_project_area'
);

CREATE TABLE IF NOT EXISTS vector_layers(
  vector_layer_id uuid PRIMARY KEY DEFAULT uuidv7(),
  name text DEFAULT NULL, -- stable, language-neutral identifier; unique per project. Used as the layer identity key (dedup, drag/drop state). Own layers use own_table + '_' + level (e.g. 'places_1').
  label_de text DEFAULT NULL, -- localized display labels. For own layers these stay NULL (label is derived from place_levels at render time). de is the fallback language.
  label_en text DEFAULT NULL,
  label_fr text DEFAULT NULL,
  label_it text DEFAULT NULL,
  project_id uuid NOT NULL REFERENCES projects(project_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  type vector_layer_types_enum DEFAULT NULL,
  own_table vector_layer_own_tables_enum DEFAULT NULL,
  own_table_level integer DEFAULT 1, -- 1 or 2,
  properties jsonb DEFAULT NULL,
  display_by_property text DEFAULT NULL,
  max_features integer DEFAULT 1000,
  wfs_service_id uuid DEFAULT NULL REFERENCES wfs_services(wfs_service_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  wfs_service_layer_name text DEFAULT NULL, -- a name from wfs_service_layers. NOT referenced because the uuid changes when the service is updated
  feature_count integer DEFAULT NULL,
  point_count integer DEFAULT NULL,
  line_count integer DEFAULT NULL,
  polygon_count integer DEFAULT NULL,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL,
  -- make combination of project_id and name unique, using explicit error message
  CONSTRAINT vector_layer_names_should_be_unique_in_project UNIQUE(project_id, name)
);

CREATE INDEX IF NOT EXISTS vector_layers_name_idx ON vector_layers USING btree(name);
CREATE INDEX IF NOT EXISTS vector_layers_project_id_idx ON vector_layers USING btree(project_id);
CREATE INDEX IF NOT EXISTS vector_layers_type_idx ON vector_layers USING btree(type);
CREATE INDEX IF NOT EXISTS vector_layers_own_table_idx ON vector_layers USING btree(own_table);
CREATE INDEX IF NOT EXISTS vector_layers_own_table_level_idx ON vector_layers USING btree(own_table_level);

COMMENT ON TABLE vector_layers IS 'Goal: Bring your own wms layers. Either from wfs or importing GeoJSON. Should only contain metadata, not data fetched from wms or wmts servers (that should only be saved locally on the client).';
COMMENT ON COLUMN vector_layers.properties IS 'array of data field names. Originating from wfs or own table. Used to display by property field values. Set after importing wfs data or altering own tables properties';
COMMENT ON COLUMN vector_layers.display_by_property IS 'Name of the field whose values is used to display the layer. If null, a single display is used.';
COMMENT ON COLUMN vector_layers.feature_count IS 'Number of features. Set when downloaded features';
COMMENT ON COLUMN vector_layers.point_count IS 'Number of point features. Used to show styling for points - or not. Set when downloaded features';
COMMENT ON COLUMN vector_layers.line_count IS 'Number of line features. Used to show styling for lines - or not. Set when downloaded features';
COMMENT ON COLUMN vector_layers.polygon_count IS 'Number of polygon features. Used to show styling for polygons - or not. Set when downloaded features';

--------------------------------------------------------------
-- vector_layer_geoms
--
-- seperate from vector_layers because vector_layers : vector_layer_geoms = 1 : n
CREATE TABLE IF NOT EXISTS vector_layer_geoms(
  vector_layer_geom_id uuid PRIMARY KEY DEFAULT uuidv7(),
  vector_layer_id uuid DEFAULT NULL REFERENCES vector_layers(vector_layer_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  geometry geometry(GeometryCollection, 4326) DEFAULT NULL,
  properties jsonb DEFAULT NULL,
  -- bbox can be used to load only what is in view
  bbox_sw_lng real DEFAULT NULL,
  bbox_sw_lat real DEFAULT NULL,
  bbox_ne_lng real DEFAULT NULL,
  bbox_ne_lat real DEFAULT NULL,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS vector_layer_geoms_vector_layer_id_idx ON vector_layer_geoms USING btree(vector_layer_id);
CREATE INDEX IF NOT EXISTS vector_layer_geoms_geometry_idx ON vector_layer_geoms USING gist(geometry);

COMMENT ON TABLE vector_layer_geoms IS 'Goal: Save vector layers client side for 1. offline usage 2. better filtering (to viewport) 3. enable displaying by field values. Data is downloaded when manager configures vector layer. Not versioned (not recorded and only added by manager).';
COMMENT ON COLUMN vector_layer_geoms.geometry IS 'geometry-collection of this row';
COMMENT ON COLUMN vector_layer_geoms.properties IS 'properties of this row';
COMMENT ON COLUMN vector_layer_geoms.bbox_sw_lng IS 'bbox of the geometry. Set client-side on every change of geometry. Used to filter geometries client-side for viewport';
COMMENT ON COLUMN vector_layer_geoms.bbox_sw_lat IS 'bbox of the geometry. Set client-side on every change of geometry. Used to filter geometries client-side for viewport';
COMMENT ON COLUMN vector_layer_geoms.bbox_ne_lng IS 'bbox of the geometry. Set client-side on every change of geometry. Used to filter geometries client-side for viewport';
COMMENT ON COLUMN vector_layer_geoms.bbox_ne_lat IS 'bbox of the geometry. Set client-side on every change of geometry. Used to filter geometries client-side for viewport';

--------------------------------------------------------------
-- vector_layer_displays
--
CREATE TYPE vector_layer_marker_types_enum AS ENUM (
  'circle', 'marker'
);

CREATE TYPE vector_layer_line_caps_enum AS ENUM (
  'butt', 'round', 'square'
);

CREATE TYPE vector_layer_line_joins_enum AS ENUM (
  'arcs', 'bevel', 'miter', 'miter-clip', 'round'
);

CREATE TYPE vector_layer_fill_rules_enum AS ENUM (
  'nonzero', 'evenodd'
);

-- manage all map related properties here? For imported/wfs and also own tables?
CREATE TABLE IF NOT EXISTS vector_layer_displays(
  vector_layer_display_id uuid PRIMARY KEY DEFAULT uuidv7(),
  vector_layer_id uuid DEFAULT NULL REFERENCES vector_layers(vector_layer_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  display_property_value text DEFAULT NULL,
  marker_type vector_layer_marker_types_enum DEFAULT 'circle',
  circle_marker_radius integer DEFAULT 8,
  marker_symbol text DEFAULT NULL,
  marker_size integer DEFAULT 16,
  stroke boolean DEFAULT TRUE,
  color text DEFAULT '#3388ff',
  weight integer DEFAULT 3,
  line_cap vector_layer_line_caps_enum DEFAULT 'round',
  line_join vector_layer_line_joins_enum DEFAULT 'round',
  dash_array text DEFAULT NULL,
  dash_offset text DEFAULT NULL,
  fill boolean DEFAULT TRUE,
  fill_color text DEFAULT NULL,
  fill_opacity_percent integer DEFAULT 100,
  fill_rule vector_layer_fill_rules_enum DEFAULT 'evenodd',
  -- TODO: translate
  label text GENERATED ALWAYS AS (coalesce(nullif(display_property_value, ''), 'Single')) STORED,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS vector_layer_displays_vector_layer_id_idx ON vector_layer_displays USING btree(vector_layer_id);
CREATE INDEX IF NOT EXISTS vector_layer_displays_display_property_value_idx ON vector_layer_displays USING btree(display_property_value);
CREATE INDEX IF NOT EXISTS vector_layer_displays_label_idx ON vector_layer_displays USING btree(label);

COMMENT ON TABLE vector_layer_displays IS 'Goal: manage all map related properties of vector layers including places, actions, checks and observations';
COMMENT ON COLUMN vector_layer_displays.display_property_value IS 'Enables styling per property value';
COMMENT ON COLUMN vector_layer_displays.marker_symbol IS 'Name of the symbol used for the marker';
COMMENT ON COLUMN vector_layer_displays.marker_size IS 'Size in pixels of the symbol used for the marker. Defaults to 16';
COMMENT ON COLUMN vector_layer_displays.stroke IS 'Whether to draw stroke along the path. Set it to false to disable borders on polygons or circles. https://leafletjs.com/reference.html#path-stroke';
COMMENT ON COLUMN vector_layer_displays.color IS 'Stroke color. https://leafletjs.com/reference.html#path-color';
COMMENT ON COLUMN vector_layer_displays.weight IS 'Stroke width in pixels. https://leafletjs.com/reference.html#path-weight';
COMMENT ON COLUMN vector_layer_displays.line_cap IS 'A string that defines shape to be used at the end of the stroke. https://leafletjs.com/reference.html#path-linecap. https://developer.mozilla.org/en-US/docs/Web/SVG/Attribute/stroke-linecap';
COMMENT ON COLUMN vector_layer_displays.line_join IS 'A string that defines shape to be used at the corners of the stroke. https://leafletjs.com/reference.html#path-linejoin, https://developer.mozilla.org/en-US/docs/Web/SVG/Attribute/stroke-linejoin#usage_context';
COMMENT ON COLUMN vector_layer_displays.dash_array IS 'A string that defines the stroke dash pattern. Doesn''t work on Canvas-powered layers in some old browsers. https://leafletjs.com/reference.html#path-dasharray. https://developer.mozilla.org/en-US/docs/Web/SVG/Attribute/stroke-dasharray';
COMMENT ON COLUMN vector_layer_displays.dash_offset IS 'A string that defines the distance into the dash pattern to start the dash. Doesn''t work on Canvas-powered layers in some old browsers. https://leafletjs.com/reference.html#path-dashoffset. https://developer.mozilla.org/en-US/docs/Web/SVG/Attribute/stroke-dashoffset';
COMMENT ON COLUMN vector_layer_displays.fill IS 'Whether to fill the path with color. Set it to false to disable filling on polygons or circles. https://leafletjs.com/reference.html#path-fill';
COMMENT ON COLUMN vector_layer_displays.fill_color IS 'Fill color. Defaults to the value of the color option. https://leafletjs.com/reference.html#path-fillcolor';
COMMENT ON COLUMN vector_layer_displays.fill_opacity_percent IS 'Fill opacity. https://leafletjs.com/reference.html#path-fillopacity';
COMMENT ON COLUMN vector_layer_displays.fill_rule IS 'A string that defines how the inside of a shape is determined. https://leafletjs.com/reference.html#path-fillrule. https://developer.mozilla.org/en-US/docs/Web/SVG/Attribute/fill-rule';

--------------------------------------------------------------
-- vector_layer_publications
--
-- One row is one collection of the OGC API – Features service
-- (backend/auth/oapif.mjs): a layer can be published several times, each
-- with its own row filter and property selection. Only designers and owners
-- write here (26_vectorLayerPublications.sql).
CREATE TABLE IF NOT EXISTS vector_layer_publications(
  vector_layer_publication_id uuid PRIMARY KEY DEFAULT uuidv7(), -- the collection id of the OGC API – Features service
  vector_layer_id uuid NOT NULL REFERENCES vector_layers(vector_layer_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  label_de text DEFAULT NULL, -- localized labels. de is the fallback language
  label_en text DEFAULT NULL,
  label_fr text DEFAULT NULL,
  label_it text DEFAULT NULL,
  description text DEFAULT NULL,
  filter jsonb DEFAULT NULL, -- TableRowFilter[] in the format of the list view filters (see table_views.filter). Null or empty = all rows of the project
  properties jsonb DEFAULT NULL, -- array of the names of the published properties, in order. A property that appears later is published once it is added here
  validated_only boolean NOT NULL DEFAULT FALSE, -- leave out rows to validate and returned rows (35_rowValidation.sql)
  label text GENERATED ALWAYS AS (coalesce(nullif(label_de, ''), vector_layer_publication_id::text)) STORED,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL,
  CHECK (filter IS NULL OR jsonb_typeof(filter) = 'array'),
  CHECK (properties IS NULL OR jsonb_typeof(properties) = 'array')
);

CREATE INDEX IF NOT EXISTS vector_layer_publications_vector_layer_id_idx ON vector_layer_publications USING btree(vector_layer_id);
CREATE INDEX IF NOT EXISTS vector_layer_publications_label_idx ON vector_layer_publications USING btree(label);

COMMENT ON TABLE vector_layer_publications IS 'One row per collection served by the OGC API – Features service. Its id is the collection id, so consumers can address it from the moment the row exists';
COMMENT ON COLUMN vector_layer_publications.filter IS 'Which rows the collection serves: a table row filter in the format of the list views (see table_views.filter), as it was when the designer published. Null or empty = all rows of the project';
COMMENT ON COLUMN vector_layer_publications.validated_only IS 'Serve only rows that are not waiting for a validation decision: rows to validate and returned rows are left out, rows outside validation are served';
COMMENT ON COLUMN vector_layer_publications.properties IS 'The names of the published properties, in the order consumers get them. A property the layer gains later is published once it is added here; one that no longer exists is served as null';

--------------------------------------------------------------
-- tile_layers
--
-- Goal: Bring your own raster tile layers (xyz url templates, e.g. CARTO,
-- MapTiler, swisstopo WMTS in EPSG:3857). With is_background the layer is
-- offered in the Hintergrundkarte section as a base map instead of a
-- stackable layer. Rendered client-side with leaflet's TileLayer; the url
-- template may contain {z}/{x}/{y}, {s} and {r} placeholders and api keys.
CREATE TABLE IF NOT EXISTS tile_layers(
  tile_layer_id uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id uuid NOT NULL REFERENCES projects(project_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  label text DEFAULT NULL,
  url_template text DEFAULT NULL,
  subdomains jsonb DEFAULT NULL, -- array of text, e.g. ["a","b","c","d"]; omitted: leaflet's 'abc' default
  max_native_zoom integer DEFAULT NULL,
  attribution text DEFAULT NULL,
  is_background boolean DEFAULT FALSE,
  -- offline maps (offline-maps-proposal.md, D6): the project declares what
  -- the provider allows and answers for its terms
  offline_allowed boolean DEFAULT FALSE,
  offline_max_days integer DEFAULT NULL,
  offline_max_zoom integer DEFAULT NULL,
  offline_max_tiles integer DEFAULT NULL,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS tile_layers_project_id_idx ON tile_layers USING btree(project_id);
CREATE INDEX IF NOT EXISTS tile_layers_label_idx ON tile_layers USING btree(label);

COMMENT ON TABLE tile_layers IS 'Goal: Bring your own raster tile layers as xyz url templates. Versioned like wms_layers. Added by writers or higher.';
COMMENT ON COLUMN tile_layers.url_template IS 'Leaflet TileLayer url. Supports {z}/{x}/{y}, {r} (retina) and {s} (subdomains). Api keys are part of the template and therefore public in the client.';
COMMENT ON COLUMN tile_layers.subdomains IS 'Array of subdomain characters for the {s} placeholder, e.g. ["a","b","c","d"]. Null: leaflet default abc';
COMMENT ON COLUMN tile_layers.max_native_zoom IS 'Highest zoom level the provider serves tiles for. Leaflet over-zooms beyond it. Null: no limit';
COMMENT ON COLUMN tile_layers.is_background IS 'If true: offered in the Hintergrundkarte section as a base map (radio semantics, visibility = render list membership). If false: a stackable layer like wms layers';
COMMENT ON COLUMN tile_layers.offline_allowed IS 'Offline maps: the provider allows downloading its tiles for offline use. The project sets this and answers for the provider terms. Default false: not offered for download.';
COMMENT ON COLUMN tile_layers.offline_max_days IS 'Offline maps: how long tiles may stay on a device, in days. NULL: no limit.';
COMMENT ON COLUMN tile_layers.offline_max_zoom IS 'Offline maps: deepest zoom level downloaded, where the provider terms limit the level. NULL: no limit of ours (the provider last level and the layer max zoom still apply).';
COMMENT ON COLUMN tile_layers.offline_max_tiles IS 'Offline maps: tiles one offline map may take from this provider, where the provider charges per request. NULL: no budget. A template carrying one of the app keys gets the app budget whatever this says.';

--------------------------------------------------------------
-- layer_presentations
--
-- need a table to manage layer presentation for all layers (wms and vector)
CREATE TABLE IF NOT EXISTS layer_presentations(
  layer_presentation_id uuid PRIMARY KEY DEFAULT uuidv7(),
  wms_layer_id uuid DEFAULT NULL REFERENCES wms_layers(wms_layer_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  vector_layer_id uuid DEFAULT NULL REFERENCES vector_layers(vector_layer_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  tile_layer_id uuid DEFAULT NULL REFERENCES tile_layers(tile_layer_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  project_id uuid DEFAULT NULL REFERENCES projects(project_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  active boolean DEFAULT FALSE,
  opacity_percent integer DEFAULT 100,
  cluster_markers boolean NOT NULL DEFAULT TRUE,
  transparent boolean DEFAULT TRUE,
  grayscale boolean DEFAULT FALSE,
  max_zoom integer DEFAULT 19,
  min_zoom integer DEFAULT 0,
  label text GENERATED ALWAYS AS (layer_presentation_id::text) STORED, -- TODO: not needed?
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS layer_presentations_wms_layer_id_idx ON layer_presentations USING btree(wms_layer_id);
CREATE INDEX IF NOT EXISTS layer_presentations_vector_layer_id_idx ON layer_presentations USING btree(vector_layer_id);
CREATE INDEX IF NOT EXISTS layer_presentations_tile_layer_id_idx ON layer_presentations USING btree(tile_layer_id);
CREATE INDEX IF NOT EXISTS layer_presentations_project_id_idx ON layer_presentations USING btree(project_id);
CREATE INDEX IF NOT EXISTS layer_presentations_active_idx ON layer_presentations USING btree(active);
CREATE INDEX IF NOT EXISTS layer_presentations_grayscale_idx ON layer_presentations(grayscale)
WHERE
  grayscale;
CREATE INDEX IF NOT EXISTS layer_presentations_label_idx ON layer_presentations USING btree(label);

COMMENT ON TABLE layer_presentations IS 'Goal: manage all presentation related properties of all layers (including wms and vector layers). Editable by all users.';
COMMENT ON COLUMN layer_presentations.opacity_percent IS 'As numeric is not supported by electric-sql, we cant use values between 0 and 1 for opacity. So we use integer values between 0 and 100 and divide by 100 in the frontend.';

--------------------------------------------------------------
-- charts
--
CREATE TYPE chart_types_enum AS ENUM (
  'Pie', 'Radar', 'Area'
);

CREATE TABLE IF NOT EXISTS charts(
  chart_id uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id uuid DEFAULT NULL REFERENCES projects(project_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  subproject_id uuid DEFAULT NULL REFERENCES subprojects(subproject_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  place_id uuid DEFAULT NULL REFERENCES places(place_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  years_current boolean DEFAULT FALSE,
  years_previous boolean DEFAULT FALSE,
  years_specific integer DEFAULT NULL,
  years_last_x integer DEFAULT NULL,
  years_since integer DEFAULT NULL,
  years_until integer DEFAULT NULL,
  chart_type chart_types_enum DEFAULT 'Area',
  name text DEFAULT NULL,
  subjects_stacked boolean DEFAULT FALSE,
  subjects_single boolean DEFAULT FALSE,
  percent boolean DEFAULT FALSE,
  for_subprojects boolean NOT NULL DEFAULT FALSE,
  validated_only boolean NOT NULL DEFAULT FALSE,
  label text GENERATED ALWAYS AS (COALESCE(NULLIF(name, ''), chart_id::text)) STORED,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS charts_chart_id_idx ON charts USING btree(chart_id);
CREATE INDEX IF NOT EXISTS charts_project_id_idx ON charts USING btree(project_id);
-- nav data rollups count charts by project split by for_subprojects
CREATE INDEX IF NOT EXISTS charts_project_id_for_subprojects_idx ON charts USING btree(project_id, for_subprojects);
CREATE INDEX IF NOT EXISTS charts_subproject_id_idx ON charts USING btree(subproject_id);
CREATE INDEX IF NOT EXISTS charts_place_id_idx ON charts USING btree(place_id);
CREATE INDEX IF NOT EXISTS charts_label_idx ON charts USING btree(label);

COMMENT ON TABLE charts IS 'Charts for projects, subprojects or places.';
COMMENT ON COLUMN charts.percent IS 'If has value: multiple subjects are shown as percentage instead of absolute values';
COMMENT ON COLUMN charts.for_subprojects IS 'Project-level charts with this flag are templates: they are offered in every subproject of the project (and its subproject reports), always computed against the subproject they are viewed in';
COMMENT ON COLUMN charts.validated_only IS 'Count only records that are not waiting for a validation decision: records to validate and returned records are left out, records outside validation count. Quantities and taxa follow their check, action or report';
COMMENT ON COLUMN charts.years_current IS 'If has value: the chart shows only data of the current year';
COMMENT ON COLUMN charts.years_previous IS 'If has value: the chart shows data of the previous year';
COMMENT ON COLUMN charts.years_specific IS 'If has value: the chart shows data of the specific year';
COMMENT ON COLUMN charts.years_last_x IS 'If has value: the chart shows data of the last {value} years';
COMMENT ON COLUMN charts.years_since IS 'If has value: the chart shows data since the value specified. Can be the start date of the project, subproject or place';
COMMENT ON COLUMN charts.years_until IS 'If has value: the chart shows data until the value specified. Can be the end date of the project, subproject or place';

--------------------------------------------------------------
-- chart_subjects
--
CREATE TYPE chart_subject_table_names_enum AS ENUM (
  'subprojects', 'places', 'checks', 'check_reports', 'check_quantities', 'check_taxa', 'actions', 'action_quantities', 'action_taxa'
);

CREATE TYPE chart_subject_table_levels_enum AS ENUM ('1', '2');

CREATE TYPE chart_subject_calc_methods_enum AS ENUM (
  'count_rows', 'count_rows_by_distinct_field_values', 'sum_values_of_field'
);

CREATE TYPE chart_subject_types_enum AS ENUM ('linear', 'monotone');

CREATE TABLE IF NOT EXISTS chart_subjects(
  chart_subject_id uuid PRIMARY KEY DEFAULT uuidv7(),
  chart_id uuid DEFAULT NULL REFERENCES charts(chart_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  table_name chart_subject_table_names_enum DEFAULT NULL,
  table_level chart_subject_table_levels_enum DEFAULT '1', -- not relevant for subprojects 
  table_filter jsonb DEFAULT NULL, -- save a filter that is applied to the table
  calc_method chart_subject_calc_methods_enum DEFAULT NULL, --how to source the value
  field text DEFAULT NULL, -- field to be used for calc_method
  value_unit uuid DEFAULT NULL REFERENCES units(unit_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED, -- needed for check_quantities, check_taxa, action_quantities, action_taxa
  name text DEFAULT NULL,
  label text DEFAULT NULL,
  type chart_subject_types_enum DEFAULT NULL, -- not used
  stroke text DEFAULT NULL,
  fill text DEFAULT NULL,
  fill_graded boolean DEFAULT TRUE,
  connect_nulls boolean DEFAULT TRUE,
  sort integer DEFAULT 0,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS chart_subjects_chart_subject_id_idx ON chart_subjects USING btree(chart_subject_id);
CREATE INDEX IF NOT EXISTS chart_subjects_chart_id_idx ON chart_subjects USING btree(chart_id);
CREATE INDEX IF NOT EXISTS chart_subjects_table_name_idx ON chart_subjects USING btree(table_name);
CREATE INDEX IF NOT EXISTS chart_subjects_table_level_idx ON chart_subjects USING btree(table_level);
CREATE INDEX IF NOT EXISTS chart_subjects_field_idx ON chart_subjects USING btree(field);
CREATE INDEX IF NOT EXISTS chart_subjects_value_unit_idx ON chart_subjects USING btree(value_unit);
CREATE INDEX IF NOT EXISTS chart_subjects_label_idx ON chart_subjects USING btree(label);

COMMENT ON TABLE chart_subjects IS 'Subjects for charts. Or: what is shown in the chart';
COMMENT ON COLUMN chart_subjects.table_name IS 'The table to be used as data source';
COMMENT ON COLUMN chart_subjects.table_level IS 'The level of the table to be used as data source. 1 or 2 (not relevant for subprojects)';
COMMENT ON COLUMN chart_subjects.table_filter IS 'A filter that is applied to the table';
COMMENT ON COLUMN chart_subjects.calc_method IS 'How to source the value';
COMMENT ON COLUMN chart_subjects.field IS 'Field to be used for calc_method';
COMMENT ON COLUMN chart_subjects.value_unit IS 'Needed for action_quantities, check_quantities';
COMMENT ON COLUMN chart_subjects.stroke IS 'Stroke color of the chart';
COMMENT ON COLUMN chart_subjects.fill IS 'Fill color of the chart';

--------------------------------------------------------------
-- crs
--
CREATE TABLE IF NOT EXISTS crs(
  crs_id uuid PRIMARY KEY DEFAULT uuidv7(),
  code text DEFAULT NULL,
  name text DEFAULT NULL,
  proj4 text DEFAULT NULL,
  label text GENERATED ALWAYS AS (coalesce(nullif(code, ''), crs_id::text)) STORED,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS crs_code_idx ON crs USING btree(code);
CREATE INDEX IF NOT EXISTS crs_label_idx ON crs USING btree(label);

COMMENT ON TABLE crs IS 'List of coordinate reference systems (from https://spatialreference.org). No history tracking needed as this is root-level reference data managed by administrators. Actually: this is only used on the server. project_crs are fetched from here';
COMMENT ON COLUMN crs.proj4 IS 'proj4 string for the crs. From (example): https://epsg.io/4326.proj4';

--------------------------------------------------------------
-- project_crs
--
-- need additional table project_crs to store the crs's used in a project
-- same as crs - data will be copied from crs to project_crs (goal: users need not sync all crs's)
CREATE TABLE IF NOT EXISTS project_crs(
  project_crs_id uuid PRIMARY KEY DEFAULT uuidv7(),
  crs_id uuid REFERENCES crs(crs_id) ON DELETE NO action ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  project_id uuid DEFAULT NULL REFERENCES projects(project_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  code text DEFAULT NULL,
  name text DEFAULT NULL,
  proj4 text DEFAULT NULL,
  label text GENERATED ALWAYS AS (coalesce(nullif(code, ''), project_crs_id::text)) STORED,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS project_crs_project_id_idx ON project_crs USING btree(project_id);
CREATE INDEX IF NOT EXISTS project_crs_code_idx ON project_crs USING btree(code);
CREATE INDEX IF NOT EXISTS project_crs_label_idx ON project_crs USING btree(label);

COMMENT ON TABLE project_crs IS 'List of crs used in a project. Can be set when configuring a project. Values copied from crs table.';

--------------------------------------------------------------
-- qcs: quality controls for data
--
CREATE TYPE qcs_level_enum AS ENUM ('root', 'project', 'subproject');
CREATE TYPE project_qcs_level_enum AS ENUM ('project', 'subproject');

CREATE TABLE IF NOT EXISTS qcs(
  qcs_id uuid PRIMARY KEY DEFAULT uuidv7(),
  name_de text DEFAULT NULL,
  name_en text DEFAULT NULL,
  name_fr text DEFAULT NULL,
  name_it text DEFAULT NULL,
  level qcs_level_enum DEFAULT NULL,
  filter_by_year boolean DEFAULT false,
  sql text DEFAULT NULL,
  account_id uuid DEFAULT NULL REFERENCES accounts(account_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL,
  UNIQUE (name_de)
);

CREATE INDEX IF NOT EXISTS qcs_name_de_idx ON qcs USING btree(name_de);

-- whose quality control it is (2026-12): a row made through the app belongs to
-- an account and is exported with it; one without an account is the
-- installation's, as the seeds are. heal databases created before the schema
-- caught up, the history table and pg_partman's template with it
ALTER TABLE qcs
ADD COLUMN IF NOT EXISTS account_id uuid DEFAULT NULL REFERENCES accounts(account_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED;

CREATE INDEX IF NOT EXISTS qcs_account_id_idx ON qcs USING btree(account_id);

ALTER TABLE IF EXISTS qcs_history
ADD COLUMN IF NOT EXISTS account_id uuid;

ALTER TABLE IF EXISTS partman.template_public_qcs_history
ADD COLUMN IF NOT EXISTS account_id uuid;

COMMENT ON TABLE qcs IS 'Quality control rules for data validation. No history tracking needed as these are root-level configuration managed by administrators.';
COMMENT ON COLUMN qcs.account_id IS 'The account that made this quality control through the app: it is exported with that account and goes when the account goes. NULL: the installation''s, as the seeds are.';

--------------------------------------------------------------
-- qc_assignments
--
CREATE TABLE IF NOT EXISTS qc_assignments(
  qc_assignment_id uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id uuid DEFAULT NULL REFERENCES projects(project_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  subproject_id uuid DEFAULT NULL REFERENCES subprojects(subproject_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  qc_id uuid NOT NULL REFERENCES qcs(qcs_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  label text DEFAULT NULL,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL,
  UNIQUE (subproject_id, qc_id)
);

CREATE INDEX IF NOT EXISTS qc_assignments_project_id_idx ON qc_assignments USING btree(project_id);
CREATE INDEX IF NOT EXISTS qc_assignments_subproject_id_idx ON qc_assignments USING btree(subproject_id);
CREATE INDEX IF NOT EXISTS qc_assignments_qc_id_idx ON qc_assignments USING btree(qc_id);
CREATE INDEX IF NOT EXISTS qc_assignments_label_idx ON qc_assignments USING btree(label);

COMMENT ON TABLE qc_assignments IS 'Quality controls assigned to a project or subproject. The level(s) of applicability (root, project, subproject) are defined on the qcs table itself.';

--------------------------------------------------------------
-- project_qcs: project-specific quality controls
--
CREATE TABLE IF NOT EXISTS project_qcs(
  project_qc_id uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id uuid NOT NULL REFERENCES projects(project_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  name_de text DEFAULT NULL,
  name_en text DEFAULT NULL,
  name_fr text DEFAULT NULL,
  name_it text DEFAULT NULL,
  level project_qcs_level_enum DEFAULT NULL,
  filter_by_year boolean DEFAULT false,
  sql text DEFAULT NULL,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL,
  UNIQUE (project_id, name_de)
);

CREATE INDEX IF NOT EXISTS project_qcs_project_id_idx ON project_qcs USING btree(project_id);
CREATE INDEX IF NOT EXISTS project_qcs_name_de_idx ON project_qcs USING btree(name_de);

COMMENT ON TABLE project_qcs IS 'Project-specific quality controls. Only visible within the project and its sub-projects. Created by project owners and designers.';

--------------------------------------------------------------
-- project_qc_assignments
--
CREATE TABLE IF NOT EXISTS project_qc_assignments(
  project_qc_assignment_id uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id uuid DEFAULT NULL REFERENCES projects(project_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  subproject_id uuid DEFAULT NULL REFERENCES subprojects(subproject_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  project_qc_id uuid NOT NULL REFERENCES project_qcs(project_qc_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  label text DEFAULT NULL,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL,
  -- a subproject's row carries its project too (the shapes and the role
  -- policies reach assignments by project_id), so project_id alone is no
  -- key: the server keeps the project level unique with a partial index
  -- (38_assignmentProjectId.sql). Not here: the client's stale-unique sync
  -- guard (syncReplaceStaleUniqueRows.sql) knows constraints only
  UNIQUE (subproject_id, project_qc_id)
);

CREATE INDEX IF NOT EXISTS project_qc_assignments_project_id_idx ON project_qc_assignments USING btree(project_id);
CREATE INDEX IF NOT EXISTS project_qc_assignments_subproject_id_idx ON project_qc_assignments USING btree(subproject_id);
CREATE INDEX IF NOT EXISTS project_qc_assignments_project_qc_id_idx ON project_qc_assignments USING btree(project_qc_id);
CREATE INDEX IF NOT EXISTS project_qc_assignments_label_idx ON project_qc_assignments USING btree(label);

COMMENT ON TABLE project_qc_assignments IS 'Project-specific quality controls assigned to a project or subproject level for execution.';

COMMIT;
--------------------------------------------------------------
-- exports
--
CREATE TYPE exports_level_enum AS ENUM ('root', 'project', 'subproject');

CREATE TABLE IF NOT EXISTS exports(
  exports_id uuid PRIMARY KEY DEFAULT uuidv7(),
  name_de text DEFAULT NULL,
  name_en text DEFAULT NULL,
  name_fr text DEFAULT NULL,
  name_it text DEFAULT NULL,
  level exports_level_enum DEFAULT NULL,
  filter_by_year boolean DEFAULT false,
  base_table text DEFAULT NULL,
  sql text DEFAULT NULL,
  description text DEFAULT NULL,
  account_id uuid DEFAULT NULL REFERENCES accounts(account_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL,
  UNIQUE (name_de)
);

CREATE INDEX IF NOT EXISTS exports_name_de_idx ON exports USING btree(name_de);
CREATE INDEX IF NOT EXISTS exports_base_table_idx ON exports USING btree(base_table);

-- whose export it is (2026-12), as with qcs: a row made through the app belongs
-- to an account; one without an account is the installation's. heal databases
-- created before the schema caught up, the history table and pg_partman's
-- template with it
ALTER TABLE exports
ADD COLUMN IF NOT EXISTS account_id uuid DEFAULT NULL REFERENCES accounts(account_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED;

CREATE INDEX IF NOT EXISTS exports_account_id_idx ON exports USING btree(account_id);

ALTER TABLE IF EXISTS exports_history
ADD COLUMN IF NOT EXISTS account_id uuid;

ALTER TABLE IF EXISTS partman.template_public_exports_history
ADD COLUMN IF NOT EXISTS account_id uuid;

COMMENT ON COLUMN exports.base_table IS 'The main table this export queries. Used to apply the current app filter when running the export.';
COMMENT ON COLUMN exports.account_id IS 'The account that made this export through the app: it is exported with that account and goes when the account goes. NULL: the installation''s, as the seeds are.';

COMMENT ON TABLE exports IS 'Predefined exports available to all projects if assigned. Created by root administrators.';
COMMENT ON COLUMN exports.description IS 'Describe the query so that an ai agent can build the sql.';

--------------------------------------------------------------
-- export_assignments
--
CREATE TABLE IF NOT EXISTS export_assignments(
  export_assignment_id uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id uuid DEFAULT NULL REFERENCES projects(project_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  subproject_id uuid DEFAULT NULL REFERENCES subprojects(subproject_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  exports_id uuid NOT NULL REFERENCES exports(exports_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  label text DEFAULT NULL,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL,
  UNIQUE (subproject_id, exports_id)
);

CREATE INDEX IF NOT EXISTS export_assignments_project_id_idx ON export_assignments USING btree(project_id);
CREATE INDEX IF NOT EXISTS export_assignments_subproject_id_idx ON export_assignments USING btree(subproject_id);
CREATE INDEX IF NOT EXISTS export_assignments_exports_id_idx ON export_assignments USING btree(exports_id);
CREATE INDEX IF NOT EXISTS export_assignments_label_idx ON export_assignments USING btree(label);

COMMENT ON TABLE export_assignments IS 'Predefined exports assigned to a project or subproject level for execution.';

--------------------------------------------------------------
-- project_exports
--
CREATE TYPE project_exports_level_enum AS ENUM ('project', 'subproject');

CREATE TABLE IF NOT EXISTS project_exports(
  project_exports_id uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id uuid NOT NULL REFERENCES projects(project_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  name_de text DEFAULT NULL,
  name_en text DEFAULT NULL,
  name_fr text DEFAULT NULL,
  name_it text DEFAULT NULL,
  level project_exports_level_enum DEFAULT NULL,
  filter_by_year boolean DEFAULT false,
  base_table text DEFAULT NULL,
  sql text DEFAULT NULL,
  description text DEFAULT NULL,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL,
  UNIQUE (project_id, name_de)
);

CREATE INDEX IF NOT EXISTS project_exports_project_id_idx ON project_exports USING btree(project_id);
CREATE INDEX IF NOT EXISTS project_exports_name_de_idx ON project_exports USING btree(name_de);
CREATE INDEX IF NOT EXISTS project_exports_base_table_idx ON project_exports USING btree(base_table);

COMMENT ON TABLE project_exports IS 'Project-specific exports. Only visible within the project and its sub-projects. Created by project owners and designers.';
COMMENT ON COLUMN project_exports.description IS 'Describe the query so that an ai agent can build the sql.';
COMMENT ON COLUMN project_exports.base_table IS 'The main table this export queries. Used to apply the current app filter when running the export.';

--------------------------------------------------------------
-- project_export_assignments
--
CREATE TABLE IF NOT EXISTS project_export_assignments(
  project_export_assignment_id uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id uuid DEFAULT NULL REFERENCES projects(project_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  subproject_id uuid DEFAULT NULL REFERENCES subprojects(subproject_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  project_exports_id uuid NOT NULL REFERENCES project_exports(project_exports_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  label text DEFAULT NULL,
  sys_period tstzrange DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text DEFAULT NULL,
  -- project level kept unique by the server alone: see project_qc_assignments
  UNIQUE (subproject_id, project_exports_id)
);

CREATE INDEX IF NOT EXISTS project_export_assignments_project_id_idx ON project_export_assignments USING btree(project_id);
CREATE INDEX IF NOT EXISTS project_export_assignments_subproject_id_idx ON project_export_assignments USING btree(subproject_id);
CREATE INDEX IF NOT EXISTS project_export_assignments_project_exports_id_idx ON project_export_assignments USING btree(project_exports_id);
CREATE INDEX IF NOT EXISTS project_export_assignments_label_idx ON project_export_assignments USING btree(label);

COMMENT ON TABLE project_export_assignments IS 'Project-specific exports assigned to a project or subproject level for execution.';
