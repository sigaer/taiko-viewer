CREATE TABLE annual.web_beta_participants (
    run_id uuid REFERENCES annual.migration_run,id uuid,user_id numeric(20,0),invite_id uuid,
    cohort text,hint_level smallint NOT NULL DEFAULT 0,hint_recorded_at timestamptz,
    analysis_excluded boolean NOT NULL DEFAULT false,created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY(run_id,id), UNIQUE(run_id,user_id)
);
CREATE TABLE annual.web_beta_sessions (
    run_id uuid,id text,participant_id uuid NOT NULL,expires_at timestamptz NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(run_id,id),
    FOREIGN KEY(run_id,participant_id) REFERENCES annual.web_beta_participants
);
CREATE TABLE annual.web_beta_events (
    run_id uuid,event_id uuid,participant_id uuid NOT NULL,user_id numeric(20,0),invite_id uuid,
    session_id text NOT NULL,event_name text NOT NULL,occurred_at timestamptz NOT NULL DEFAULT now(),
    app_version text NOT NULL,algorithm_version text NOT NULL,locale text NOT NULL,device_class text NOT NULL,
    route text NOT NULL,metadata jsonb NOT NULL,dedup_key text,
    PRIMARY KEY(run_id,event_id), UNIQUE(run_id,session_id,dedup_key),
    FOREIGN KEY(run_id,session_id) REFERENCES annual.web_beta_sessions,
    FOREIGN KEY(run_id,participant_id) REFERENCES annual.web_beta_participants
);
CREATE TABLE annual.web_beta_feedback (
    run_id uuid,id uuid,participant_id uuid NOT NULL,user_id numeric(20,0) NOT NULL,kind text NOT NULL,
    category text,summary_id text,context_data jsonb NOT NULL,answers jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY(run_id,id),FOREIGN KEY(run_id,participant_id) REFERENCES annual.web_beta_participants
);
GRANT SELECT,INSERT ON annual.web_beta_participants,annual.web_beta_sessions,annual.web_beta_events,annual.web_beta_feedback TO da2_annual_app,da2_annual_loader;
GRANT UPDATE(participant_id) ON annual.web_beta_sessions TO da2_annual_app;
GRANT UPDATE(participant_id,user_id) ON annual.web_beta_events TO da2_annual_app;
GRANT UPDATE(hint_level,hint_recorded_at) ON annual.web_beta_participants TO da2_annual_app;
