-- Install once as the DA2 database administrator. No account or score backfill.
BEGIN;
SET LOCAL lock_timeout = '3s';

CREATE TABLE identity.ourtaiko_rating_service (
  run_id uuid NOT NULL REFERENCES identity.migration_run(run_id),
  service_id text NOT NULL CHECK (service_id ~ '^ot_[a-f0-9]{32}$'),
  key_hash bytea NOT NULL CHECK (octet_length(key_hash) = 32),
  enabled boolean NOT NULL DEFAULT false,
  can_read_rating boolean NOT NULL DEFAULT false,
  PRIMARY KEY (run_id,service_id)
);
CREATE TABLE identity.ourtaiko_rating_consent (
  run_id uuid NOT NULL,
  identity_id numeric(20) NOT NULL,
  link_hash text NOT NULL CHECK (link_hash ~ '^[a-f0-9]{64}$'),
  revision uuid NOT NULL,
  enabled boolean NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (run_id,identity_id),
  FOREIGN KEY (run_id,identity_id) REFERENCES identity.web_external_identities(run_id,id) ON DELETE CASCADE
);
CREATE TABLE identity.ourtaiko_rating_request (
  run_id uuid NOT NULL,
  service_id text NOT NULL,
  subject_hash text NOT NULL CHECK (subject_hash ~ '^[a-f0-9]{64}$'),
  requested_at timestamptz NOT NULL,
  FOREIGN KEY (run_id,service_id) REFERENCES identity.ourtaiko_rating_service(run_id,service_id)
);
CREATE INDEX ON identity.ourtaiko_rating_request(run_id,requested_at);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ourtaiko_rating_service','ourtaiko_rating_consent','ourtaiko_rating_request']
  LOOP
    EXECUTE format('ALTER TABLE identity.%I OWNER TO da2_identity_owner', t);
    EXECUTE format('ALTER TABLE identity.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY viewer_rating ON identity.%I TO da2_identity_app
      USING (session_user = ''taiko_viewer'' AND run_id = da2_endpoint.authorized_run())
      WITH CHECK (session_user = ''taiko_viewer'' AND run_id = da2_endpoint.authorized_run())', t);
  END LOOP;
END $$;
GRANT SELECT ON identity.ourtaiko_rating_service TO da2_identity_app;
GRANT SELECT,INSERT,UPDATE(link_hash,revision,enabled,updated_at)
  ON identity.ourtaiko_rating_consent TO da2_identity_app;
GRANT SELECT,INSERT,DELETE ON identity.ourtaiko_rating_request TO da2_identity_app;
COMMIT;
