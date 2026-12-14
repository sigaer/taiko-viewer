CREATE TABLE product.web_user_daily_activity (
    run_id uuid NOT NULL REFERENCES product.migration_run,
    day date NOT NULL, user_id numeric(20,0) NOT NULL,
    first_seen_at timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Shanghai'),
    PRIMARY KEY(run_id,day,user_id)
);
GRANT SELECT,INSERT ON product.web_user_daily_activity TO da2_product_app;
GRANT SELECT ON product.partition TO da2_product_app;
GRANT SELECT,UPDATE(last_used_at,updated_at,status,revoked_at) ON product.web_developer_tokens TO da2_product_app;
GRANT SELECT,INSERT,UPDATE ON product.web_data_sync_logs,product.web_data_sync_receipts,
    product.document_node TO da2_product_app;
