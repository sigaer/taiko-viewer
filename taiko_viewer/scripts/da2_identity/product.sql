CREATE TABLE product.document_node (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    document_id text NOT NULL,
    path text NOT NULL,
    kind text NOT NULL,
    string_value text,
    numeric_text text,
    flag boolean,
    PRIMARY KEY(run_id,partition_key,document_id,path),
    FOREIGN KEY(run_id,partition_key) REFERENCES product.partition
);

CREATE TABLE product.export_line (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    relation_name text,
    ordinal bigint,
    digest text NOT NULL,
    original_bytes bytea NOT NULL,
    PRIMARY KEY(run_id,partition_key,relation_name,ordinal),
    FOREIGN KEY(run_id,partition_key) REFERENCES product.partition,
    CHECK(encode(sha256(original_bytes),'hex')=digest)
);

CREATE TABLE product.web_data_sync_logs (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    id numeric(20,0) NOT NULL,
    user_id numeric(20,0) NOT NULL,
    taiko_id varchar(25) NOT NULL,
    status varchar(16) NOT NULL,
    target_ids_json_document text NOT NULL,
    result_json_document text NOT NULL,
    original_bytes bigint NOT NULL,
    compressed_bytes bigint NOT NULL,
    created_at timestamp NOT NULL,
    updated_at timestamp NOT NULL,
    PRIMARY KEY(run_id,partition_key,id),
    FOREIGN KEY(run_id,partition_key) REFERENCES product.partition,
    CHECK(id BETWEEN 0 AND 18446744073709551615),
    CHECK(user_id BETWEEN 0 AND 18446744073709551615),
    CHECK(original_bytes BETWEEN 0 AND 4294967295),
    CHECK(compressed_bytes BETWEEN 0 AND 4294967295),
    UNIQUE(run_id,id)
);

CREATE TABLE product.web_data_sync_receipts (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    request_id varchar(32) NOT NULL,
    request_hash varchar(64) NOT NULL,
    user_id numeric(20,0) NOT NULL,
    taiko_id varchar(25) NOT NULL,
    log_id numeric(20,0),
    log_hash varchar(64),
    created_at timestamp NOT NULL,
    PRIMARY KEY(run_id,partition_key,request_id),
    FOREIGN KEY(run_id,partition_key) REFERENCES product.partition,
    CHECK(user_id BETWEEN 0 AND 18446744073709551615),
    CHECK(log_id BETWEEN 0 AND 18446744073709551615),
    UNIQUE(run_id,request_id)
);

CREATE TABLE product.web_developer_tokens (
    run_id uuid NOT NULL,
    partition_key text NOT NULL,
    id numeric(20,0) NOT NULL,
    user_id numeric(20,0) NOT NULL,
    application_id numeric(20,0),
    token_hash varchar(64) NOT NULL,
    token_mask varchar(32) NOT NULL,
    status varchar(16) NOT NULL,
    issued_by_user_id numeric(20,0),
    issued_at timestamp NOT NULL,
    last_used_at timestamp,
    revoked_at timestamp,
    created_at timestamp NOT NULL,
    updated_at timestamp NOT NULL,
    PRIMARY KEY(run_id,partition_key,id),
    FOREIGN KEY(run_id,partition_key) REFERENCES product.partition,
    CHECK(id BETWEEN 0 AND 18446744073709551615),
    CHECK(user_id BETWEEN 0 AND 18446744073709551615),
    CHECK(application_id BETWEEN 0 AND 18446744073709551615),
    CHECK(issued_by_user_id BETWEEN 0 AND 18446744073709551615),
    UNIQUE(run_id,token_hash),
    UNIQUE(run_id,id)
);

GRANT SELECT,INSERT ON product.document_node,
    product.export_line,
    product.web_data_sync_logs,
    product.web_data_sync_receipts,
    product.web_developer_tokens TO da2_product_loader;
