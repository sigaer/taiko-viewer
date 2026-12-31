-- Minimal, empty database for the real binding functions. Never load a snapshot.
DO $$ BEGIN
 IF current_database()<>'da2_hiroba_binding_test' OR current_setting('listen_addresses')<>''
    OR inet_server_addr() IS NOT NULL OR current_setting('cluster_name')<>'hiroba-verification-qa'
 THEN RAISE EXCEPTION 'isolated test cluster required'; END IF;
END $$;
CREATE ROLE taiko_viewer LOGIN;
CREATE ROLE taiko_bot LOGIN;
CREATE ROLE da2_identity_owner;
CREATE ROLE da2_identity_app;
CREATE ROLE da2_principal_app;
CREATE ROLE da2_product_owner;
CREATE ROLE da2_score_owner;
GRANT da2_identity_app TO taiko_viewer;
GRANT da2_principal_app TO taiko_bot;
CREATE SCHEMA identity AUTHORIZATION da2_identity_owner;
CREATE SCHEMA product AUTHORIZATION da2_product_owner;
CREATE SCHEMA score AUTHORIZATION da2_score_owner;
CREATE SCHEMA da2_endpoint;
CREATE FUNCTION da2_endpoint.authorized_run() RETURNS uuid LANGUAGE sql STABLE
 AS $$ SELECT '00000000-0000-4000-8000-000000000001'::uuid $$;
GRANT USAGE ON SCHEMA da2_endpoint,identity TO da2_identity_owner,da2_identity_app,da2_principal_app;
CREATE TABLE score.taiko_source_lifecycle(run_id uuid,taiko_id text);
SET ROLE da2_identity_owner;
CREATE TABLE identity.web_user_accounts(run_id uuid DEFAULT da2_endpoint.authorized_run(),id numeric,
 username text DEFAULT 'fixture', email text DEFAULT 'fixture@example.invalid', email_verified int DEFAULT 1,
 avatar_url text, created_at timestamp DEFAULT localtimestamp, updated_at timestamp DEFAULT localtimestamp);
CREATE TABLE identity.web_user_qq_bindings(run_id uuid, user_id numeric, qq_number text, status text, verified_at timestamp, created_at timestamp);
CREATE TABLE identity.taiko_manual_accounts(run_id uuid,taiko_id text,nickname text);
CREATE TABLE identity.taiko_manual_creations(run_id uuid,taiko_id text);
CREATE TABLE identity.web_taiko_binding_revocations(run_id uuid,binding_id numeric);
CREATE TABLE identity.web_taiko_binding_confirmations(
 run_id uuid,partition_key text,operation_id text,verification_id numeric,user_id numeric,
 binding_id numeric, taiko_id text,source text,challenge_hash text,verified_hash text,created_at timestamp);
CREATE TABLE identity.web_taiko_binding_verifications(
 run_id uuid,partition_key text,id numeric,user_id numeric,taiko_id varchar(25),original_title varchar(255) NOT NULL,
 original_titleplate_id integer NOT NULL, expires_at timestamp,created_at timestamp,UNIQUE(run_id,user_id),UNIQUE(run_id,id));
CREATE TABLE identity.web_taiko_bindings(
 run_id uuid,partition_key text,id numeric,user_id numeric,taiko_id varchar(25),source varchar(16) NOT NULL,
 manual_account_id varchar(18),is_current bigint,verified_title varchar(255),verified_titleplate_id int,
 mydon_showcase_layout varchar(32),created_at timestamp,updated_at timestamp,UNIQUE(run_id,taiko_id));
CREATE TABLE identity.live_session(run_id uuid DEFAULT da2_endpoint.authorized_run(),user_id numeric,session_hash text);
CREATE SEQUENCE identity.taiko_binding_id_seq;
GRANT SELECT ON identity.web_user_accounts, identity.web_user_qq_bindings, identity.web_taiko_bindings,
  identity.taiko_manual_accounts, identity.web_taiko_binding_revocations TO da2_identity_app;
GRANT SELECT (run_id,user_id,taiko_id,original_title,original_titleplate_id,expires_at)
 ON identity.web_taiko_binding_verifications TO da2_identity_app;
INSERT INTO identity.web_user_accounts(id) VALUES (7),(8);
INSERT INTO identity.live_session(user_id, session_hash) VALUES (7,repeat('a',64)),(8,repeat('b',64));
RESET ROLE;
