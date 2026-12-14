CREATE TABLE identity.document_node (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    document_id text NOT NULL,
    path text NOT NULL,
    kind text NOT NULL,
    string_value text,
    numeric_text text,
    flag boolean,
    PRIMARY KEY(run_id,partition_key,document_id,path),
    FOREIGN KEY(run_id,partition_key) REFERENCES identity.partition
);

CREATE TABLE identity.export_line (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    relation_name text,
    ordinal bigint,
    digest text NOT NULL,
    original_bytes bytea NOT NULL,
    PRIMARY KEY(run_id,partition_key,relation_name,ordinal),
    FOREIGN KEY(run_id,partition_key) REFERENCES identity.partition,
    CHECK(encode(sha256(original_bytes),'hex')=digest)
);

CREATE TABLE identity.taiko_manual_accounts (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    taiko_id varchar(18) NOT NULL,
    nickname varchar(64) NOT NULL,
    bot_identity_key varchar(191),
    created_by varchar(16) NOT NULL,
    created_at timestamp NOT NULL,
    updated_at timestamp NOT NULL,
    PRIMARY KEY(run_id,partition_key,taiko_id),
    FOREIGN KEY(run_id,partition_key) REFERENCES identity.partition,
    UNIQUE(run_id,taiko_id)
);

CREATE TABLE identity.web_user_accounts (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    id numeric(20,0) NOT NULL,
    username varchar(64) NOT NULL,
    email varchar(255) NOT NULL,
    password_hash varchar(255) NOT NULL,
    avatar_url varchar(1024),
    avatar_key varchar(512),
    email_verified bigint NOT NULL,
    created_at timestamp NOT NULL,
    updated_at timestamp NOT NULL,
    PRIMARY KEY(run_id,partition_key,id),
    FOREIGN KEY(run_id,partition_key) REFERENCES identity.partition,
    CHECK(id BETWEEN 0 AND 18446744073709551615),
    CHECK(email_verified BETWEEN 0 AND 1),
    UNIQUE(run_id,email),
    UNIQUE(run_id,username),
    UNIQUE(run_id,id)
);

CREATE TABLE identity.taiko_manual_claim_codes (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    id numeric(20,0) NOT NULL,
    taiko_id varchar(18) NOT NULL,
    code_hash varchar(64) NOT NULL,
    issued_by varchar(16) NOT NULL,
    expires_at timestamp NOT NULL,
    consumed_at timestamp,
    created_at timestamp NOT NULL,
    PRIMARY KEY(run_id,partition_key,id),
    FOREIGN KEY(run_id,partition_key) REFERENCES identity.partition,
    CHECK(id BETWEEN 0 AND 18446744073709551615),
    UNIQUE(run_id,code_hash),
    UNIQUE(run_id,id),
    FOREIGN KEY(run_id,taiko_id) REFERENCES identity.taiko_manual_accounts(run_id,taiko_id)
);

CREATE TABLE identity.taiko_manual_creations (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    operation_id varchar(32) NOT NULL,
    taiko_id varchar(18) NOT NULL,
    actor_kind varchar(16) NOT NULL,
    actor_key varchar(191) NOT NULL,
    nickname varchar(64) NOT NULL,
    status varchar(16) NOT NULL,
    initial_current_document text NOT NULL,
    current_sha256 varchar(64) NOT NULL,
    prior_current varchar(64),
    pending_key varchar(64),
    attempts bigint NOT NULL,
    last_attempt_at timestamp(3),
    created_at timestamp(3) NOT NULL,
    updated_at timestamp(3) NOT NULL,
    PRIMARY KEY(run_id,partition_key,operation_id),
    FOREIGN KEY(run_id,partition_key) REFERENCES identity.partition,
    CHECK(attempts BETWEEN 0 AND 4294967295),
    UNIQUE(run_id,taiko_id),
    UNIQUE(run_id,pending_key),
    UNIQUE(run_id,operation_id)
);

CREATE TABLE identity.taiko_manual_grant_receipts (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    operation_id varchar(32) NOT NULL,
    taiko_id varchar(18) NOT NULL,
    kind varchar(16) NOT NULL,
    actor_kind varchar(16) NOT NULL,
    actor_key varchar(191) NOT NULL,
    proof_key varchar(64),
    created_at timestamp(3) NOT NULL,
    PRIMARY KEY(run_id,partition_key,operation_id),
    FOREIGN KEY(run_id,partition_key) REFERENCES identity.partition,
    UNIQUE(run_id,operation_id)
);

CREATE TABLE identity.taiko_source_service_grant_audit (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    operation_id varchar(32) NOT NULL,
    developer_token_id numeric(20,0) NOT NULL,
    operator_user_id numeric(20,0) NOT NULL,
    service_name varchar(64) NOT NULL,
    status varchar(16) NOT NULL,
    scopes_json_document text NOT NULL,
    sources_json_document text NOT NULL,
    principals_json_document text,
    expires_at timestamp,
    created_at timestamp NOT NULL,
    PRIMARY KEY(run_id,partition_key,operation_id),
    FOREIGN KEY(run_id,partition_key) REFERENCES identity.partition,
    CHECK(developer_token_id BETWEEN 0 AND 18446744073709551615),
    CHECK(operator_user_id BETWEEN 0 AND 18446744073709551615),
    UNIQUE(run_id,operation_id)
);

CREATE TABLE identity.taiko_source_service_grants (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    id numeric(20,0) NOT NULL,
    developer_token_id numeric(20,0) NOT NULL,
    developer_user_id numeric(20,0) NOT NULL,
    service_name varchar(64) NOT NULL,
    scopes_json_document text NOT NULL,
    sources_json_document text NOT NULL,
    principals_json_document text,
    revision_nonce varchar(32) NOT NULL,
    status varchar(16) NOT NULL,
    issued_by_user_id numeric(20,0) NOT NULL,
    expires_at timestamp,
    created_at timestamp NOT NULL,
    updated_at timestamp NOT NULL,
    PRIMARY KEY(run_id,partition_key,id),
    FOREIGN KEY(run_id,partition_key) REFERENCES identity.partition,
    CHECK(id BETWEEN 0 AND 18446744073709551615),
    CHECK(developer_token_id BETWEEN 0 AND 18446744073709551615),
    CHECK(developer_user_id BETWEEN 0 AND 18446744073709551615),
    CHECK(issued_by_user_id BETWEEN 0 AND 18446744073709551615),
    UNIQUE(run_id,developer_token_id),
    UNIQUE(run_id,id)
);

CREATE TABLE identity.web_email_verifications (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    id numeric(20,0) NOT NULL,
    email varchar(255) NOT NULL,
    purpose varchar(32) NOT NULL,
    code_hash varchar(64) NOT NULL,
    expires_at timestamp NOT NULL,
    consumed_at timestamp,
    created_at timestamp NOT NULL,
    PRIMARY KEY(run_id,partition_key,id),
    FOREIGN KEY(run_id,partition_key) REFERENCES identity.partition,
    CHECK(id BETWEEN 0 AND 18446744073709551615),
    UNIQUE(run_id,id)
);

CREATE TABLE identity.web_external_identities (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    id numeric(20,0) NOT NULL,
    user_id numeric(20,0) NOT NULL,
    provider_id varchar(48) NOT NULL,
    issuer bytea NOT NULL,
    subject bytea NOT NULL,
    status varchar(16) NOT NULL,
    remote_link_status varchar(24) NOT NULL,
    remote_link_operation_id varchar(64) NOT NULL,
    created_at timestamp NOT NULL,
    updated_at timestamp NOT NULL,
    PRIMARY KEY(run_id,partition_key,id),
    FOREIGN KEY(run_id,partition_key) REFERENCES identity.partition,
    CHECK(id BETWEEN 0 AND 18446744073709551615),
    CHECK(user_id BETWEEN 0 AND 18446744073709551615),
    UNIQUE(run_id,issuer,subject),
    UNIQUE(run_id,remote_link_operation_id),
    UNIQUE(run_id,user_id,issuer),
    UNIQUE(run_id,id),
    FOREIGN KEY(run_id,user_id) REFERENCES identity.web_user_accounts(run_id,id)
);

CREATE TABLE identity.web_oidc_provider_consent (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    interaction_id varchar(255) NOT NULL,
    csrf_hash varchar(64) NOT NULL,
    subject varchar(20) NOT NULL,
    session_hash varchar(64) NOT NULL,
    expires_at bigint NOT NULL,
    PRIMARY KEY(run_id,partition_key,interaction_id),
    FOREIGN KEY(run_id,partition_key) REFERENCES identity.partition,
    UNIQUE(run_id,interaction_id)
);

CREATE TABLE identity.web_oidc_provider_objects (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    model varchar(64) NOT NULL,
    id varchar(255) NOT NULL,
    payload_document text NOT NULL,
    expires_at bigint NOT NULL,
    consumed bigint,
    grant_id varchar(255),
    uid varchar(255),
    user_code varchar(255),
    subject varchar(20),
    session_hash varchar(64),
    PRIMARY KEY(run_id,partition_key,model,id),
    FOREIGN KEY(run_id,partition_key) REFERENCES identity.partition,
    UNIQUE(run_id,model,id)
);

CREATE TABLE identity.web_oidc_remote_link_attempts (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    attempt_id varchar(64) NOT NULL,
    operation_id varchar(64) NOT NULL,
    issuer bytea NOT NULL,
    subject bytea NOT NULL,
    service_id varchar(255) NOT NULL,
    external_id varchar(20) NOT NULL,
    outcome varchar(16) NOT NULL,
    error_code varchar(32),
    retry_at timestamp,
    lease_until timestamp NOT NULL,
    remote_linked_at varchar(40),
    created_at timestamp(6) NOT NULL,
    updated_at timestamp NOT NULL,
    PRIMARY KEY(run_id,partition_key,attempt_id),
    FOREIGN KEY(run_id,partition_key) REFERENCES identity.partition,
    UNIQUE(run_id,attempt_id)
);

CREATE TABLE identity.web_oidc_transactions (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    state_hash varchar(64) NOT NULL,
    browser_hash varchar(64) NOT NULL,
    provider_id varchar(48) NOT NULL,
    config_hash varchar(64) NOT NULL,
    nonce varchar(128) NOT NULL,
    verifier varchar(128) NOT NULL,
    purpose varchar(8) NOT NULL,
    target_user_id numeric(20,0),
    session_hash varchar(64),
    return_path varchar(1024) NOT NULL,
    locale varchar(2) NOT NULL,
    expires_at timestamp NOT NULL,
    consumed_at timestamp,
    created_at timestamp NOT NULL,
    recovery_subject bytea,
    recovery_external_id varchar(20),
    PRIMARY KEY(run_id,partition_key,state_hash),
    FOREIGN KEY(run_id,partition_key) REFERENCES identity.partition,
    CHECK(target_user_id BETWEEN 0 AND 18446744073709551615),
    UNIQUE(run_id,state_hash),
    FOREIGN KEY(run_id,target_user_id) REFERENCES identity.web_user_accounts(run_id,id)
);

CREATE TABLE identity.web_password_resets (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    id numeric(20,0) NOT NULL,
    email varchar(255) NOT NULL,
    code_hash varchar(64) NOT NULL,
    expires_at timestamp NOT NULL,
    consumed_at timestamp,
    created_at timestamp NOT NULL,
    PRIMARY KEY(run_id,partition_key,id),
    FOREIGN KEY(run_id,partition_key) REFERENCES identity.partition,
    CHECK(id BETWEEN 0 AND 18446744073709551615),
    UNIQUE(run_id,id)
);

CREATE TABLE identity.web_taiko_binding_confirmations (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    operation_id varchar(32) NOT NULL,
    verification_id numeric(20,0) NOT NULL,
    user_id numeric(20,0) NOT NULL,
    binding_id numeric(20,0) NOT NULL,
    taiko_id varchar(25) NOT NULL,
    source varchar(16) NOT NULL,
    challenge_hash varchar(64) NOT NULL,
    verified_hash varchar(64) NOT NULL,
    created_at timestamp(3) NOT NULL,
    PRIMARY KEY(run_id,partition_key,operation_id),
    FOREIGN KEY(run_id,partition_key) REFERENCES identity.partition,
    CHECK(verification_id BETWEEN 0 AND 18446744073709551615),
    CHECK(user_id BETWEEN 0 AND 18446744073709551615),
    CHECK(binding_id BETWEEN 0 AND 18446744073709551615),
    UNIQUE(run_id,verification_id),
    UNIQUE(run_id,operation_id)
);

CREATE TABLE identity.web_taiko_binding_revocations (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    operation_id varchar(32) NOT NULL,
    user_id numeric(20,0) NOT NULL,
    binding_id numeric(20,0) NOT NULL,
    taiko_id varchar(64) NOT NULL,
    source varchar(16),
    remaining_count bigint NOT NULL,
    created_at timestamp(3) NOT NULL,
    PRIMARY KEY(run_id,partition_key,operation_id),
    FOREIGN KEY(run_id,partition_key) REFERENCES identity.partition,
    CHECK(user_id BETWEEN 0 AND 18446744073709551615),
    CHECK(binding_id BETWEEN 0 AND 18446744073709551615),
    CHECK(remaining_count BETWEEN 0 AND 4294967295),
    UNIQUE(run_id,operation_id)
);

CREATE TABLE identity.web_taiko_binding_verifications (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    id numeric(20,0) NOT NULL,
    user_id numeric(20,0) NOT NULL,
    taiko_id varchar(25) NOT NULL,
    original_title varchar(255) NOT NULL,
    original_titleplate_id int NOT NULL,
    expires_at timestamp NOT NULL,
    created_at timestamp NOT NULL,
    PRIMARY KEY(run_id,partition_key,id),
    FOREIGN KEY(run_id,partition_key) REFERENCES identity.partition,
    CHECK(id BETWEEN 0 AND 18446744073709551615),
    CHECK(user_id BETWEEN 0 AND 18446744073709551615),
    UNIQUE(run_id,user_id),
    UNIQUE(run_id,id),
    FOREIGN KEY(run_id,user_id) REFERENCES identity.web_user_accounts(run_id,id)
);

CREATE TABLE identity.web_taiko_bindings (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    id numeric(20,0) NOT NULL,
    user_id numeric(20,0) NOT NULL,
    taiko_id varchar(25) NOT NULL,
    source varchar(16) NOT NULL,
    manual_account_id varchar(18),
    is_current bigint NOT NULL,
    verified_title varchar(255),
    verified_titleplate_id int,
    mydon_showcase_layout varchar(32) NOT NULL,
    created_at timestamp NOT NULL,
    updated_at timestamp NOT NULL,
    PRIMARY KEY(run_id,partition_key,id),
    FOREIGN KEY(run_id,partition_key) REFERENCES identity.partition,
    CHECK(id BETWEEN 0 AND 18446744073709551615),
    CHECK(user_id BETWEEN 0 AND 18446744073709551615),
    CHECK(is_current BETWEEN 0 AND 1),
    UNIQUE(run_id,taiko_id),
    UNIQUE(run_id,user_id,taiko_id),
    UNIQUE(run_id,id),
    FOREIGN KEY(run_id,user_id) REFERENCES identity.web_user_accounts(run_id,id)
);

CREATE TABLE identity.web_user_qq_bindings (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    id numeric(20,0) NOT NULL,
    user_id numeric(20,0) NOT NULL,
    qq_number varchar(15) NOT NULL,
    status varchar(16) NOT NULL,
    verify_code_hash varchar(64),
    verify_code_expires_at timestamp,
    verify_attempts bigint NOT NULL,
    verified_at timestamp,
    created_at timestamp NOT NULL,
    updated_at timestamp NOT NULL,
    PRIMARY KEY(run_id,partition_key,id),
    FOREIGN KEY(run_id,partition_key) REFERENCES identity.partition,
    CHECK(id BETWEEN 0 AND 18446744073709551615),
    CHECK(user_id BETWEEN 0 AND 18446744073709551615),
    CHECK(verify_attempts BETWEEN 0 AND 255),
    UNIQUE(run_id,qq_number),
    UNIQUE(run_id,user_id),
    UNIQUE(run_id,user_id,qq_number),
    UNIQUE(run_id,id),
    FOREIGN KEY(run_id,user_id) REFERENCES identity.web_user_accounts(run_id,id)
);

CREATE TABLE identity.web_user_sessions (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    session_token varchar(64) NOT NULL,
    user_id numeric(20,0) NOT NULL,
    expires_at timestamp NOT NULL,
    created_at timestamp NOT NULL,
    last_seen_at timestamp NOT NULL,
    PRIMARY KEY(run_id,partition_key,session_token),
    FOREIGN KEY(run_id,partition_key) REFERENCES identity.partition,
    CHECK(user_id BETWEEN 0 AND 18446744073709551615),
    UNIQUE(run_id,session_token),
    FOREIGN KEY(run_id,user_id) REFERENCES identity.web_user_accounts(run_id,id)
);

GRANT SELECT,INSERT ON identity.document_node,
    identity.export_line,
    identity.taiko_manual_accounts,
    identity.web_user_accounts,
    identity.taiko_manual_claim_codes,
    identity.taiko_manual_creations,
    identity.taiko_manual_grant_receipts,
    identity.taiko_source_service_grant_audit,
    identity.taiko_source_service_grants,
    identity.web_email_verifications,
    identity.web_external_identities,
    identity.web_oidc_provider_consent,
    identity.web_oidc_provider_objects,
    identity.web_oidc_remote_link_attempts,
    identity.web_oidc_transactions,
    identity.web_password_resets,
    identity.web_taiko_binding_confirmations,
    identity.web_taiko_binding_revocations,
    identity.web_taiko_binding_verifications,
    identity.web_taiko_bindings,
    identity.web_user_qq_bindings,
    identity.web_user_sessions TO da2_identity_loader;
