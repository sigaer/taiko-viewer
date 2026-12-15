-- Viewer-owned repositories. Keep the same login and the accepted run of each domain.
BEGIN;
CREATE POLICY recent_viewer ON product.web_growth_recent_cursors TO da2_product_app
 USING (session_user='taiko_viewer' AND run_id=da2_endpoint.authorized_run())
 WITH CHECK (session_user='taiko_viewer' AND run_id=da2_endpoint.authorized_run());
GRANT SELECT, INSERT, UPDATE(cursor_token,observation_revision,observation_observed_at,algorithm_version,updated_at)
 ON product.web_growth_recent_cursors TO da2_product_app;

CREATE SEQUENCE product.developer_application_seq;
ALTER SEQUENCE product.developer_application_seq OWNER TO da2_product_owner;
SELECT setval('product.developer_application_seq',coalesce(max(id),0)::bigint+1,false)
 FROM product.web_developer_applications;
CREATE SEQUENCE product.developer_token_seq;
ALTER SEQUENCE product.developer_token_seq OWNER TO da2_product_owner;
SELECT setval('product.developer_token_seq',coalesce(max(id),0)::bigint+1,false)
 FROM product.web_developer_tokens;
GRANT USAGE ON SEQUENCE product.developer_application_seq,product.developer_token_seq TO da2_product_app;
GRANT INSERT,UPDATE(status,review_note,reviewed_by_user_id,reviewed_at,updated_at)
 ON product.web_developer_applications TO da2_product_app;
GRANT INSERT ON product.web_developer_tokens TO da2_product_app;
ALTER TABLE identity.taiko_source_service_grants ENABLE ROW LEVEL SECURITY;
CREATE POLICY loader ON identity.taiko_source_service_grants TO da2_identity_loader USING (true);
CREATE POLICY source_viewer_read ON identity.taiko_source_service_grants FOR SELECT TO da2_identity_app
 USING (session_user='taiko_viewer' AND run_id=da2_endpoint.authorized_run());
GRANT SELECT ON identity.taiko_source_service_grants TO da2_identity_app;

CREATE SEQUENCE identity.external_id_seq;
ALTER SEQUENCE identity.external_id_seq OWNER TO da2_identity_owner;
SELECT setval('identity.external_id_seq',coalesce(max(id),0)::bigint+1,false) FROM identity.web_external_identities;
GRANT USAGE ON SEQUENCE identity.external_id_seq TO da2_identity_app;
GRANT INSERT,UPDATE(remote_link_status, updated_at) ON identity.web_external_identities TO da2_identity_app;
ALTER TABLE identity.web_oidc_transactions ENABLE ROW LEVEL SECURITY;
CREATE POLICY loader ON identity.web_oidc_transactions TO da2_identity_loader USING (true);
CREATE POLICY oidc_viewer ON identity.web_oidc_transactions TO da2_identity_app
 USING (session_user='taiko_viewer' AND run_id=da2_endpoint.authorized_run());
GRANT SELECT,INSERT,DELETE,UPDATE(consumed_at,recovery_subject,recovery_external_id)
 ON identity.web_oidc_transactions TO da2_identity_app;
ALTER TABLE identity.web_oidc_remote_link_attempts ENABLE ROW LEVEL SECURITY;
CREATE POLICY loader ON identity.web_oidc_remote_link_attempts TO da2_identity_loader USING (true);
CREATE POLICY link_viewer ON identity.web_oidc_remote_link_attempts TO da2_identity_app
 USING (session_user='taiko_viewer' AND run_id=da2_endpoint.authorized_run());
GRANT SELECT,INSERT,UPDATE(outcome,error_code,remote_linked_at,retry_at,updated_at)
 ON identity.web_oidc_remote_link_attempts TO da2_identity_app;
COMMIT;
