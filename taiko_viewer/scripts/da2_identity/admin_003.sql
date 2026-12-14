-- Source DATETIME is a local wall clock. Preserve document text and exact unsigned IDs.
CREATE TABLE admin.web_admin_access_rollups (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    "id" numeric(20,0) CHECK ("id" >= 0 AND "id" < 18446744073709551616) NOT NULL,
    "source_key" varchar(64) NOT NULL,
    "granularity" varchar(16) NOT NULL,
    "bucket_start" timestamp NOT NULL,
    "metric_count" bigint CHECK ("metric_count" >= 0 AND "metric_count" < 4294967296) NOT NULL,
    "pv_count" bigint CHECK ("pv_count" >= 0 AND "pv_count" < 4294967296) NOT NULL,
    "uv_count" bigint CHECK ("uv_count" >= 0 AND "uv_count" < 4294967296) NOT NULL,
    "home_pv_count" bigint CHECK ("home_pv_count" >= 0 AND "home_pv_count" < 4294967296) NOT NULL,
    "extra_json" text,
    "created_at" timestamp NOT NULL,
    "updated_at" timestamp NOT NULL,
    PRIMARY KEY(run_id,"id"),
    UNIQUE(run_id,"source_key","granularity","bucket_start"),
    FOREIGN KEY(run_id,partition_key) REFERENCES admin.partition
);
GRANT SELECT,INSERT ON admin.web_admin_access_rollups TO da2_admin_loader;
ALTER TABLE admin.web_admin_access_rollups ENABLE ROW LEVEL SECURITY;
CREATE POLICY loader ON admin.web_admin_access_rollups TO da2_admin_loader USING (true);

CREATE TABLE admin.web_admin_ingest_state (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    "source_key" varchar(64) NOT NULL,
    "state_json" text NOT NULL,
    "created_at" timestamp NOT NULL,
    "updated_at" timestamp NOT NULL,
    PRIMARY KEY(run_id,"source_key"),
    FOREIGN KEY(run_id,partition_key) REFERENCES admin.partition
);
GRANT SELECT,INSERT ON admin.web_admin_ingest_state TO da2_admin_loader;
ALTER TABLE admin.web_admin_ingest_state ENABLE ROW LEVEL SECURITY;
CREATE POLICY loader ON admin.web_admin_ingest_state TO da2_admin_loader USING (true);

CREATE TABLE admin.web_daily_visitors (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    "day" date NOT NULL,
    "visitor_key" varchar(64) NOT NULL,
    "ip_key" varchar(64) NOT NULL,
    "user_id" numeric(20,0) CHECK ("user_id" >= 0 AND "user_id" < 18446744073709551616),
    "is_suspect" smallint NOT NULL,
    "first_seen_at" timestamp NOT NULL,
    PRIMARY KEY(run_id,"day","visitor_key"),
    FOREIGN KEY(run_id,partition_key) REFERENCES admin.partition
);
GRANT SELECT,INSERT ON admin.web_daily_visitors TO da2_admin_loader;
ALTER TABLE admin.web_daily_visitors ENABLE ROW LEVEL SECURITY;
CREATE POLICY loader ON admin.web_daily_visitors TO da2_admin_loader USING (true);
