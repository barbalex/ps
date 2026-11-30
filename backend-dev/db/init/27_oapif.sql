-- 27_oapif.sql
--
-- Database objects of the OGC API – Features service
-- (backend/auth/oapif.mjs): the service credentials and the role the service
-- reads with. The publications themselves are vector_layer_publications
-- (04_createTables.sql, 26_vectorLayerPublications.sql).
--
-- Schema oapif is not exposed: PostgREST serves schema public only and no
-- shape syncs it. The credential hashes never reach a client. The auth
-- server manages the credentials over its own connection; it sets the
-- password of oapif_reader at start (OAPIF_READER_PASSWORD).

CREATE SCHEMA IF NOT EXISTS oapif;

-- One row per service credential of a project. Any active credential of a
-- project opens every collection the project publishes.
CREATE TABLE IF NOT EXISTS oapif.project_credentials (
  credential_id uuid PRIMARY KEY DEFAULT uuidv7(),
  project_id uuid NOT NULL REFERENCES projects(project_id) ON DELETE CASCADE ON UPDATE CASCADE DEFERRABLE INITIALLY DEFERRED,
  label text NOT NULL,
  username text NOT NULL UNIQUE, -- generated, random: nothing to conflict and nothing to guess
  secret_hash text NOT NULL,     -- scrypt, as auth_accounts.password. The secret itself is shown once and never stored
  created_by text DEFAULT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz DEFAULT NULL,
  revoked_at timestamptz DEFAULT NULL
);

CREATE INDEX IF NOT EXISTS project_credentials_project_id_idx ON oapif.project_credentials USING btree (project_id);

COMMENT ON TABLE oapif.project_credentials IS 'Service credentials of the OGC API – Features service, per project. Managed by the auth server; never synced to clients';
COMMENT ON COLUMN oapif.project_credentials.secret_hash IS 'scrypt hash of the secret a client sends as the Basic auth password';
COMMENT ON COLUMN oapif.project_credentials.revoked_at IS 'Set when the designer revoked the credential; such a credential opens nothing';

-- The service reads with this role and nothing else: read-only, with a
-- statement timeout, and only the tables its collections are built from.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'oapif_reader') THEN
    CREATE ROLE oapif_reader LOGIN NOINHERIT;
  END IF;
END
$$;
GRANT USAGE ON SCHEMA public TO oapif_reader;
GRANT SELECT ON places, actions, checks, subprojects, list_values, vector_layer_geoms TO oapif_reader;
-- vector_layer_geoms has row-level security (20_importVectorFeatures.sql):
-- its policy names app_user, and a role no policy names sees no row at all.
-- The service's role reads every uploaded feature of every layer: which
-- collection serves which is the service's decision, made per request.
DROP POLICY IF EXISTS oapif_reader ON vector_layer_geoms;
CREATE POLICY oapif_reader ON vector_layer_geoms TO oapif_reader
  USING (TRUE);
-- the project area: projects carries configuration that is not the consumers' business
GRANT SELECT (project_id, name, label, type, geometry, created_at, updated_at, updated_by) ON projects TO oapif_reader;
ALTER ROLE oapif_reader SET default_transaction_read_only = on;
ALTER ROLE oapif_reader SET statement_timeout = '30s';
ALTER ROLE oapif_reader SET lock_timeout = '5s';
