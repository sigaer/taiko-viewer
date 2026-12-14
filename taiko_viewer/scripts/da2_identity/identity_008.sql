-- Source DATETIME is a local wall clock. Preserve document text and exact unsigned IDs.
CREATE TABLE identity.bind_restore (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    "qq" varchar(255) NOT NULL,
    "id" varchar(25) NOT NULL,
    "visible" int,
    PRIMARY KEY(run_id,"qq"),
    FOREIGN KEY(run_id,partition_key) REFERENCES identity.partition
);
GRANT SELECT,INSERT ON identity.bind_restore TO da2_identity_loader;
ALTER TABLE identity.bind_restore ENABLE ROW LEVEL SECURITY;
CREATE POLICY loader ON identity.bind_restore TO da2_identity_loader USING (true);

CREATE TABLE identity.taiko_bind_identity_state_backup_20260729_1643 (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    "identity_key" varchar(191) NOT NULL,
    "current_virtual" smallint NOT NULL,
    "updated_at" timestamp NOT NULL,
    PRIMARY KEY(run_id,"identity_key"),
    FOREIGN KEY(run_id,partition_key) REFERENCES identity.partition
);
GRANT SELECT,INSERT ON identity.taiko_bind_identity_state_backup_20260729_1643 TO da2_identity_loader;
ALTER TABLE identity.taiko_bind_identity_state_backup_20260729_1643 ENABLE ROW LEVEL SECURITY;
CREATE POLICY loader ON identity.taiko_bind_identity_state_backup_20260729_1643 TO da2_identity_loader USING (true);

CREATE TABLE identity.taiko_bot_binding_operations (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    "operation_id" varchar(32) NOT NULL,
    "actor_user_id" numeric(20,0) CHECK ("actor_user_id" >= 0 AND "actor_user_id" < 18446744073709551616) NOT NULL,
    "actor_hash" varchar(64) NOT NULL,
    "grant_hash" varchar(64) NOT NULL,
    "principal" varchar(191) NOT NULL,
    "action" varchar(16) NOT NULL,
    "intent_hash" varchar(64) NOT NULL,
    "outcome_hash" varchar(64) NOT NULL,
    "effect_json" text,
    "effect_hash" varchar(64),
    "created_at" timestamp NOT NULL,
    PRIMARY KEY(run_id,"operation_id"),
    FOREIGN KEY(run_id,partition_key) REFERENCES identity.partition
);
GRANT SELECT,INSERT ON identity.taiko_bot_binding_operations TO da2_identity_loader;
ALTER TABLE identity.taiko_bot_binding_operations ENABLE ROW LEVEL SECURITY;
CREATE POLICY loader ON identity.taiko_bot_binding_operations TO da2_identity_loader USING (true);

CREATE TABLE identity.taiko_qq_migration_codes (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    "source_principal" varchar(191) NOT NULL,
    "code_hash" varchar(64) NOT NULL,
    "source_hash" varchar(64) NOT NULL,
    "issued_at" timestamp NOT NULL,
    "expires_at" timestamp NOT NULL,
    "target_principal" varchar(191),
    "consumed_at" timestamp,
    "effect_json" text,
    "effect_hash" varchar(64),
    PRIMARY KEY(run_id,"source_principal"),
    FOREIGN KEY(run_id,partition_key) REFERENCES identity.partition
);
GRANT SELECT,INSERT ON identity.taiko_qq_migration_codes TO da2_identity_loader;
ALTER TABLE identity.taiko_qq_migration_codes ENABLE ROW LEVEL SECURITY;
CREATE POLICY loader ON identity.taiko_qq_migration_codes TO da2_identity_loader USING (true);

CREATE TABLE identity.web_taiko_binding_mydon_showcase_titles (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    "id" numeric(20,0) CHECK ("id" >= 0 AND "id" < 18446744073709551616) NOT NULL,
    "binding_id" numeric(20,0) CHECK ("binding_id" >= 0 AND "binding_id" < 18446744073709551616) NOT NULL,
    "slot_index" int NOT NULL,
    "title_name" varchar(255) NOT NULL,
    "created_at" timestamp NOT NULL,
    "updated_at" timestamp NOT NULL,
    PRIMARY KEY(run_id,"id"),
    UNIQUE(run_id,"binding_id","slot_index"),
    UNIQUE(run_id,"binding_id","title_name"),
    FOREIGN KEY(run_id,partition_key) REFERENCES identity.partition
);
GRANT SELECT,INSERT ON identity.web_taiko_binding_mydon_showcase_titles TO da2_identity_loader;
ALTER TABLE identity.web_taiko_binding_mydon_showcase_titles ENABLE ROW LEVEL SECURITY;
CREATE POLICY loader ON identity.web_taiko_binding_mydon_showcase_titles TO da2_identity_loader USING (true);

CREATE TABLE identity.web_user_score_tokens (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    "id" numeric(20,0) CHECK ("id" >= 0 AND "id" < 18446744073709551616) NOT NULL,
    "user_id" numeric(20,0) CHECK ("user_id" >= 0 AND "user_id" < 18446744073709551616) NOT NULL,
    "token_hash" varchar(64) NOT NULL,
    "token_mask" varchar(32) NOT NULL,
    "last_used_at" timestamp,
    "created_at" timestamp NOT NULL,
    "updated_at" timestamp NOT NULL,
    PRIMARY KEY(run_id,"id"),
    UNIQUE(run_id,"token_hash"),
    UNIQUE(run_id,"user_id"),
    FOREIGN KEY(run_id,partition_key) REFERENCES identity.partition
);
GRANT SELECT,INSERT ON identity.web_user_score_tokens TO da2_identity_loader;
ALTER TABLE identity.web_user_score_tokens ENABLE ROW LEVEL SECURITY;
CREATE POLICY loader ON identity.web_user_score_tokens TO da2_identity_loader USING (true);
