-- Source DATETIME is a local wall clock. Preserve document text and exact unsigned IDs.
CREATE TABLE annual.web_annual_poster_reactions (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    "id" varchar(36) NOT NULL,
    "user_id" numeric(20,0) CHECK ("user_id" >= 0 AND "user_id" < 18446744073709551616) NOT NULL,
    "summary_id" varchar(36) NOT NULL,
    "version_key" varchar(64) NOT NULL,
    "content" varchar(255) NOT NULL,
    "status" varchar(16) NOT NULL,
    "community_sync_requested" smallint NOT NULL,
    "community_sync_status" varchar(16) NOT NULL,
    "forum_thread_id" numeric(20,0) CHECK ("forum_thread_id" >= 0 AND "forum_thread_id" < 18446744073709551616),
    "client_nonce" varchar(36) NOT NULL,
    "created_at" timestamp NOT NULL,
    "updated_at" timestamp NOT NULL,
    PRIMARY KEY(run_id,"id"),
    UNIQUE(run_id,"user_id","client_nonce"),
    FOREIGN KEY(run_id,partition_key) REFERENCES annual.partition
);
GRANT SELECT,INSERT ON annual.web_annual_poster_reactions TO da2_annual_loader;
ALTER TABLE annual.web_annual_poster_reactions ENABLE ROW LEVEL SECURITY;
CREATE POLICY loader ON annual.web_annual_poster_reactions TO da2_annual_loader USING (true);

CREATE TABLE annual.web_annual_posters (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    "id" varchar(36) NOT NULL,
    "summary_id" varchar(36) NOT NULL,
    "share_id" varchar(36) NOT NULL,
    "user_id" numeric(20,0) CHECK ("user_id" >= 0 AND "user_id" < 18446744073709551616) NOT NULL,
    "locale" varchar(8) NOT NULL,
    "fingerprint" varchar(64) NOT NULL,
    "file_path" varchar(1024) NOT NULL,
    "width" bigint CHECK ("width" >= 0 AND "width" < 4294967296) NOT NULL,
    "height" bigint CHECK ("height" >= 0 AND "height" < 4294967296) NOT NULL,
    "created_at" timestamp NOT NULL,
    "updated_at" timestamp NOT NULL,
    PRIMARY KEY(run_id,"id"),
    UNIQUE(run_id,"share_id","locale"),
    FOREIGN KEY(run_id,partition_key) REFERENCES annual.partition
);
GRANT SELECT,INSERT ON annual.web_annual_posters TO da2_annual_loader;
ALTER TABLE annual.web_annual_posters ENABLE ROW LEVEL SECURITY;
CREATE POLICY loader ON annual.web_annual_posters TO da2_annual_loader USING (true);

CREATE TABLE annual.web_annual_share_cards (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    "id" varchar(36) NOT NULL,
    "summary_id" varchar(36) NOT NULL,
    "user_id" numeric(20,0) CHECK ("user_id" >= 0 AND "user_id" < 18446744073709551616) NOT NULL,
    "locale" varchar(8) NOT NULL,
    "fingerprint" varchar(64) NOT NULL,
    "file_path" varchar(1024) NOT NULL,
    "width" bigint CHECK ("width" >= 0 AND "width" < 4294967296) NOT NULL,
    "height" bigint CHECK ("height" >= 0 AND "height" < 4294967296) NOT NULL,
    "forum_image_url" varchar(1024),
    "forum_thread_id" numeric(20,0) CHECK ("forum_thread_id" >= 0 AND "forum_thread_id" < 18446744073709551616),
    "created_at" timestamp NOT NULL,
    "updated_at" timestamp NOT NULL,
    PRIMARY KEY(run_id,"id"),
    UNIQUE(run_id,"summary_id","locale","fingerprint"),
    FOREIGN KEY(run_id,partition_key) REFERENCES annual.partition
);
GRANT SELECT,INSERT ON annual.web_annual_share_cards TO da2_annual_loader;
ALTER TABLE annual.web_annual_share_cards ENABLE ROW LEVEL SECURITY;
CREATE POLICY loader ON annual.web_annual_share_cards TO da2_annual_loader USING (true);

CREATE TABLE annual.web_annual_shares (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    "id" varchar(36) NOT NULL,
    "summary_id" varchar(36) NOT NULL,
    "user_id" numeric(20,0) CHECK ("user_id" >= 0 AND "user_id" < 18446744073709551616) NOT NULL,
    "locale" varchar(8) NOT NULL,
    "token_hash" varchar(64) NOT NULL,
    "status" varchar(16) NOT NULL,
    "expires_at" timestamp NOT NULL,
    "revoked_at" timestamp,
    "created_at" timestamp NOT NULL,
    "updated_at" timestamp NOT NULL,
    PRIMARY KEY(run_id,"id"),
    UNIQUE(run_id,"token_hash"),
    FOREIGN KEY(run_id,partition_key) REFERENCES annual.partition
);
GRANT SELECT,INSERT ON annual.web_annual_shares TO da2_annual_loader;
ALTER TABLE annual.web_annual_shares ENABLE ROW LEVEL SECURITY;
CREATE POLICY loader ON annual.web_annual_shares TO da2_annual_loader USING (true);

CREATE TABLE annual.web_annual_summaries (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    "id" varchar(36) NOT NULL,
    "user_id" numeric(20,0) CHECK ("user_id" >= 0 AND "user_id" < 18446744073709551616) NOT NULL,
    "binding_id" numeric(20,0) CHECK ("binding_id" >= 0 AND "binding_id" < 18446744073709551616) NOT NULL,
    "version_key" varchar(64) NOT NULL,
    "schema_version" integer CHECK ("schema_version" >= 0 AND "schema_version" < 65536) NOT NULL,
    "data_mode" varchar(32) NOT NULL,
    "input_fingerprint" varchar(64) NOT NULL,
    "summary_path" varchar(1024) NOT NULL,
    "events_path" varchar(1024) NOT NULL,
    "event_count" bigint CHECK ("event_count" >= 0 AND "event_count" < 4294967296) NOT NULL,
    "generated_at" timestamp NOT NULL,
    "created_at" timestamp NOT NULL,
    "updated_at" timestamp NOT NULL,
    PRIMARY KEY(run_id,"id"),
    FOREIGN KEY(run_id,partition_key) REFERENCES annual.partition
);
GRANT SELECT,INSERT ON annual.web_annual_summaries TO da2_annual_loader;
ALTER TABLE annual.web_annual_summaries ENABLE ROW LEVEL SECURITY;
CREATE POLICY loader ON annual.web_annual_summaries TO da2_annual_loader USING (true);

CREATE TABLE annual.web_annual_summary_jobs (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    "id" varchar(36) NOT NULL,
    "user_id" numeric(20,0) CHECK ("user_id" >= 0 AND "user_id" < 18446744073709551616) NOT NULL,
    "binding_id" numeric(20,0) CHECK ("binding_id" >= 0 AND "binding_id" < 18446744073709551616) NOT NULL,
    "version_key" varchar(64) NOT NULL,
    "job_type" varchar(16) NOT NULL,
    "status" varchar(16) NOT NULL,
    "summary_id" varchar(36),
    "poster_id" varchar(36),
    "parameters_json" text,
    "error_code" varchar(64),
    "error_message" varchar(255),
    "progress_stage" varchar(32) NOT NULL,
    "progress_percent" smallint CHECK ("progress_percent" >= 0 AND "progress_percent" < 256) NOT NULL,
    "progress_detail" varchar(255),
    "job_key" varchar(64),
    "active_key" varchar(64),
    "algorithm_version" varchar(64),
    "input_fingerprint" varchar(64),
    "source_revision" varchar(64),
    "estimated_service_seconds" decimal(8,2) NOT NULL,
    "queued_at" timestamp,
    "lease_owner" varchar(96),
    "lease_until" timestamp,
    "heartbeat_at" timestamp,
    "attempt" bigint CHECK ("attempt" >= 0 AND "attempt" < 4294967296) NOT NULL,
    "started_at" timestamp,
    "completed_at" timestamp,
    "created_at" timestamp NOT NULL,
    "updated_at" timestamp NOT NULL,
    PRIMARY KEY(run_id,"id"),
    UNIQUE(run_id,"active_key"),
    FOREIGN KEY(run_id,partition_key) REFERENCES annual.partition
);
GRANT SELECT,INSERT ON annual.web_annual_summary_jobs TO da2_annual_loader;
ALTER TABLE annual.web_annual_summary_jobs ENABLE ROW LEVEL SECURITY;
CREATE POLICY loader ON annual.web_annual_summary_jobs TO da2_annual_loader USING (true);
