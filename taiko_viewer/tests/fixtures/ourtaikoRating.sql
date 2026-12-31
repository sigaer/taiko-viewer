CREATE ROLE da2_identity_owner;
CREATE ROLE da2_identity_app;
CREATE ROLE da2_catalog_app;
CREATE ROLE taiko_viewer LOGIN;
GRANT da2_identity_app, da2_catalog_app TO taiko_viewer;
CREATE SCHEMA identity;
CREATE SCHEMA catalog;
CREATE SCHEMA da2_slim;
CREATE SCHEMA da2_catalog;
CREATE SCHEMA da2_endpoint;
CREATE FUNCTION da2_endpoint.authorized_run() RETURNS uuid LANGUAGE sql STABLE AS
  $$ SELECT current_setting('taiko.run_id')::uuid $$;
CREATE TABLE identity.migration_run (run_id uuid PRIMARY KEY, source_system text);
CREATE TABLE identity.partition (run_id uuid, partition_key text, status text);
CREATE TABLE catalog.migration_run (LIKE identity.migration_run);
CREATE TABLE catalog.partition (LIKE identity.partition);
CREATE TABLE identity.web_external_identities (
  run_id uuid, id numeric(20), user_id numeric(20), provider_id text, issuer bytea, subject bytea,
  status text, remote_link_status text, remote_link_operation_id text, PRIMARY KEY(run_id,id)
);
CREATE TABLE identity.web_oidc_remote_link_attempts (run_id uuid, operation_id text, created_at timestamp, attempt_id text, service_id text);
CREATE TABLE identity.web_user_accounts (run_id uuid, id numeric(20));
CREATE TABLE identity.live_session (run_id uuid, user_id numeric(20), session_hash text);
CREATE TABLE identity.web_taiko_bindings (
  run_id uuid, id numeric(20), user_id numeric(20), source text, is_current int, taiko_id text, manual_account_id text, verified_title text
);
CREATE TABLE identity.taiko_manual_accounts (run_id uuid, taiko_id text);
CREATE TABLE identity.web_taiko_binding_revocations (run_id uuid, binding_id numeric(20));
CREATE TABLE catalog.release (run_id uuid, revision text, created_at timestamptz);
CREATE TABLE da2_slim.song_data_item (ordinal int, attributes jsonb);
CREATE TABLE da2_slim.song (id int, title text, extra jsonb);
CREATE TABLE da2_slim.chart (id int, song_id int, course int, notes int, side text, rating_constant int);
CREATE TABLE da2_catalog.chart_constant (chart_id int, sub_constant_1 float8, main_constant float8, sub_constant_2 float8,
  stamina float8, handspeed float8, burst float8, complex float8, rhythm float8);
GRANT USAGE ON SCHEMA identity,da2_endpoint TO da2_identity_app,da2_identity_owner;
GRANT SELECT ON ALL TABLES IN SCHEMA identity TO da2_identity_app;
GRANT USAGE ON SCHEMA catalog,da2_slim,da2_catalog TO da2_catalog_app;
GRANT SELECT ON ALL TABLES IN SCHEMA catalog,da2_slim,da2_catalog TO da2_catalog_app;
