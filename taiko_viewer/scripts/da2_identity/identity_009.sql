-- Profile responses never fetch the QQ verification hash or failed-code counters.
GRANT SELECT(run_id,partition_key,user_id,taiko_id,original_title,original_titleplate_id,expires_at)
 ON identity.web_taiko_binding_verifications TO da2_identity_app;
GRANT SELECT(run_id,partition_key,user_id,qq_number,status,verified_at,created_at)
 ON identity.web_user_qq_bindings TO da2_identity_app;
