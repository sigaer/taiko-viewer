CREATE TABLE identity.activation (
 run_id uuid PRIMARY KEY REFERENCES identity.migration_run,source_run uuid NOT NULL REFERENCES identity.migration_run,
 source_digest text NOT NULL, activated_at timestamptz NOT NULL DEFAULT now(), CHECK(run_id<>source_run)
);
GRANT SELECT,INSERT ON identity.activation TO da2_identity_loader;
GRANT SELECT ON identity.session_revocation,identity.oidc_consumption TO da2_identity_loader;
