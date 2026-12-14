-- Source DATETIME is a local wall clock. Preserve document text and exact unsigned IDs.
CREATE TABLE ugc.chart_tip_reports (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    "report_id" numeric(20,0) CHECK ("report_id" >= 0 AND "report_id" < 18446744073709551616) NOT NULL,
    "tip_id" numeric(20,0) CHECK ("tip_id" >= 0 AND "tip_id" < 18446744073709551616) NOT NULL,
    "reporter_user_id" numeric(20,0) CHECK ("reporter_user_id" >= 0 AND "reporter_user_id" < 18446744073709551616),
    "reason" varchar(32) NOT NULL,
    "status" varchar(16) NOT NULL,
    "note" varchar(255),
    "created_at" timestamp NOT NULL,
    "resolved_at" timestamp,
    "resolved_by_user_id" numeric(20,0) CHECK ("resolved_by_user_id" >= 0 AND "resolved_by_user_id" < 18446744073709551616),
    PRIMARY KEY(run_id,"report_id"),
    UNIQUE(run_id,"tip_id","reporter_user_id"),
    FOREIGN KEY(run_id,partition_key) REFERENCES ugc.partition
);
GRANT SELECT,INSERT ON ugc.chart_tip_reports TO da2_ugc_loader;
ALTER TABLE ugc.chart_tip_reports ENABLE ROW LEVEL SECURITY;
CREATE POLICY loader ON ugc.chart_tip_reports TO da2_ugc_loader USING (true);

CREATE TABLE ugc.chart_ugc_moderation_logs (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    "id" numeric(20,0) CHECK ("id" >= 0 AND "id" < 18446744073709551616) NOT NULL,
    "target_type" varchar(16) NOT NULL,
    "target_id" numeric(20,0) CHECK ("target_id" >= 0 AND "target_id" < 18446744073709551616) NOT NULL,
    "operator_user_id" numeric(20,0) CHECK ("operator_user_id" >= 0 AND "operator_user_id" < 18446744073709551616),
    "action" varchar(32) NOT NULL,
    "reason" varchar(255),
    "created_at" timestamp NOT NULL,
    PRIMARY KEY(run_id,"id"),
    FOREIGN KEY(run_id,partition_key) REFERENCES ugc.partition
);
GRANT SELECT,INSERT ON ugc.chart_ugc_moderation_logs TO da2_ugc_loader;
ALTER TABLE ugc.chart_ugc_moderation_logs ENABLE ROW LEVEL SECURITY;
CREATE POLICY loader ON ugc.chart_ugc_moderation_logs TO da2_ugc_loader USING (true);
