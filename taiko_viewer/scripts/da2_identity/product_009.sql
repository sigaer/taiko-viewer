-- Source DATETIME is a local wall clock. Preserve document text and exact unsigned IDs.
CREATE TABLE product.taiko_custom_titles (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    "id" numeric(20,0) CHECK ("id" >= 0 AND "id" < 18446744073709551616) NOT NULL,
    "title_name" varchar(255) NOT NULL,
    "title_key" varchar(255) NOT NULL,
    "song_id" int NOT NULL,
    "difficulty_level" smallint CHECK ("difficulty_level" >= 0 AND "difficulty_level" < 256) NOT NULL,
    "achievement_type" varchar(32) NOT NULL,
    "creator_type" varchar(32) NOT NULL,
    "creator_id" varchar(255) NOT NULL,
    "creator_name" varchar(255) NOT NULL,
    "source" varchar(32) NOT NULL,
    "group_id" varchar(255),
    "group_name" varchar(255),
    "created_at" timestamp NOT NULL,
    "updated_at" timestamp NOT NULL,
    PRIMARY KEY(run_id,"id"),
    UNIQUE(run_id,"title_key"),
    FOREIGN KEY(run_id,partition_key) REFERENCES product.partition
);
GRANT SELECT,INSERT ON product.taiko_custom_titles TO da2_product_loader;
ALTER TABLE product.taiko_custom_titles ENABLE ROW LEVEL SECURITY;
CREATE POLICY loader ON product.taiko_custom_titles TO da2_product_loader USING (true);

CREATE TABLE product.web_account_titles (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    "user_id" numeric(20,0) CHECK ("user_id" >= 0 AND "user_id" < 18446744073709551616) NOT NULL,
    "title_key" varchar(64) NOT NULL,
    "source" varchar(64) NOT NULL,
    "granted_at" timestamp NOT NULL,
    "revoked_at" timestamp,
    PRIMARY KEY(run_id,"user_id","title_key"),
    FOREIGN KEY(run_id,partition_key) REFERENCES product.partition
);
GRANT SELECT,INSERT ON product.web_account_titles TO da2_product_loader;
ALTER TABLE product.web_account_titles ENABLE ROW LEVEL SECURITY;
CREATE POLICY loader ON product.web_account_titles TO da2_product_loader USING (true);
GRANT SELECT ON product.web_account_titles TO da2_product_app;
CREATE POLICY active_run ON product.web_account_titles TO da2_product_app
 USING (run_id=current_setting('taiko.run_id')::uuid AND partition_key IN
   (SELECT partition_key FROM product.partition WHERE run_id=current_setting('taiko.run_id')::uuid AND status='verified'));

CREATE TABLE product.web_developer_api_resources (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    "player_id" varchar(36) NOT NULL,
    "binding_id" numeric(20,0) CHECK ("binding_id" >= 0 AND "binding_id" < 18446744073709551616) NOT NULL,
    PRIMARY KEY(run_id,"player_id"),
    UNIQUE(run_id,"binding_id"),
    FOREIGN KEY(run_id,partition_key) REFERENCES product.partition
);
GRANT SELECT,INSERT ON product.web_developer_api_resources TO da2_product_loader;
ALTER TABLE product.web_developer_api_resources ENABLE ROW LEVEL SECURITY;
CREATE POLICY loader ON product.web_developer_api_resources TO da2_product_loader USING (true);

CREATE TABLE product.web_developer_resource_grant_events (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    "id" numeric(20,0) CHECK ("id" >= 0 AND "id" < 18446744073709551616) NOT NULL,
    "grant_id" varchar(32) NOT NULL,
    "owner_user_id" numeric(20,0) CHECK ("owner_user_id" >= 0 AND "owner_user_id" < 18446744073709551616) NOT NULL,
    "binding_id" numeric(20,0) CHECK ("binding_id" >= 0 AND "binding_id" < 18446744073709551616) NOT NULL,
    "client_id" varchar(36) NOT NULL,
    "action" varchar(16) NOT NULL,
    "scopes_json" text NOT NULL,
    "consent_version" varchar(32) NOT NULL,
    "recorded_at" timestamp(3) NOT NULL,
    PRIMARY KEY(run_id,"id"),
    FOREIGN KEY(run_id,partition_key) REFERENCES product.partition
);
GRANT SELECT,INSERT ON product.web_developer_resource_grant_events TO da2_product_loader;
ALTER TABLE product.web_developer_resource_grant_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY loader ON product.web_developer_resource_grant_events TO da2_product_loader USING (true);

CREATE TABLE product.web_developer_resource_grants (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    "grant_id" varchar(32) NOT NULL,
    "revision" varchar(32) NOT NULL,
    "owner_user_id" numeric(20,0) CHECK ("owner_user_id" >= 0 AND "owner_user_id" < 18446744073709551616) NOT NULL,
    "binding_id" numeric(20,0) CHECK ("binding_id" >= 0 AND "binding_id" < 18446744073709551616) NOT NULL,
    "player_id" varchar(36) NOT NULL,
    "client_id" varchar(36) NOT NULL,
    "audience" varchar(64) NOT NULL,
    "taiko_id" varchar(25) NOT NULL,
    "source" varchar(16) NOT NULL,
    "manual_account_id" varchar(25),
    "scopes_json" text NOT NULL,
    "consent_version" varchar(32) NOT NULL,
    "consented_at" timestamp(3) NOT NULL,
    "issued_at" timestamp(3) NOT NULL,
    "expires_at" timestamp(3),
    "revoked_at" timestamp(3),
    PRIMARY KEY(run_id,"grant_id"),
    UNIQUE(run_id,"owner_user_id","binding_id","client_id"),
    FOREIGN KEY(run_id,partition_key) REFERENCES product.partition
);
GRANT SELECT,INSERT ON product.web_developer_resource_grants TO da2_product_loader;
ALTER TABLE product.web_developer_resource_grants ENABLE ROW LEVEL SECURITY;
CREATE POLICY loader ON product.web_developer_resource_grants TO da2_product_loader USING (true);

CREATE TABLE product.web_growth_recent_cursors (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    "user_id" numeric(20,0) CHECK ("user_id" >= 0 AND "user_id" < 18446744073709551616) NOT NULL,
    "binding_id" numeric(20,0) CHECK ("binding_id" >= 0 AND "binding_id" < 18446744073709551616) NOT NULL,
    "cursor_token" varchar(64) NOT NULL,
    "observation_revision" varchar(64) NOT NULL,
    "observation_observed_at" timestamp(3) NOT NULL,
    "algorithm_version" varchar(64) NOT NULL,
    "created_at" timestamp(3) NOT NULL,
    "updated_at" timestamp(3) NOT NULL,
    PRIMARY KEY(run_id,"binding_id"),
    FOREIGN KEY(run_id,partition_key) REFERENCES product.partition
);
GRANT SELECT,INSERT ON product.web_growth_recent_cursors TO da2_product_loader;
ALTER TABLE product.web_growth_recent_cursors ENABLE ROW LEVEL SECURITY;
CREATE POLICY loader ON product.web_growth_recent_cursors TO da2_product_loader USING (true);
