CREATE TABLE annual.web_beta_invites (
    run_id uuid REFERENCES annual.migration_run,id uuid,code_hash text NOT NULL CHECK(code_hash ~ '^[0-9a-f]{64}$'),
    cohort text NOT NULL,recruitment_source text NOT NULL,expires_at timestamptz NOT NULL,
    max_uses integer NOT NULL DEFAULT 1,used_count integer NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now(),disabled_at timestamptz,analysis_excluded boolean NOT NULL DEFAULT false,
    PRIMARY KEY(run_id,id),UNIQUE(run_id,code_hash),CHECK(used_count BETWEEN 0 AND max_uses)
);
CREATE TABLE annual.web_beta_pending (
    run_id uuid,token_hash text CHECK(token_hash ~ '^[0-9a-f]{64}$'),session_id text NOT NULL,invite_id uuid NOT NULL,
    expires_at timestamptz NOT NULL,redeemed_by numeric(20,0),redeemed_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(run_id,token_hash),
    FOREIGN KEY(run_id,session_id) REFERENCES annual.web_beta_sessions,
    FOREIGN KEY(run_id,invite_id) REFERENCES annual.web_beta_invites
);
CREATE UNIQUE INDEX single_invite_redemption ON annual.web_annual_summary_access(run_id,invite_id);
GRANT SELECT,INSERT ON annual.web_beta_invites,annual.web_beta_pending TO da2_annual_app,da2_annual_loader;
GRANT UPDATE(used_count,disabled_at,analysis_excluded) ON annual.web_beta_invites TO da2_annual_app;
GRANT UPDATE(redeemed_by,redeemed_at) ON annual.web_beta_pending TO da2_annual_app;
GRANT UPDATE(invite_id,cohort,analysis_excluded) ON annual.web_beta_participants TO da2_annual_app;
GRANT INSERT ON annual.web_annual_summary_access TO da2_annual_app;
