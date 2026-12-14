GRANT SELECT ON identity.partition, identity.web_user_accounts, identity.web_taiko_bindings,
    identity.web_taiko_binding_revocations, identity.web_external_identities, identity.oidc_consumption,
    identity.session_revocation, identity.taiko_manual_accounts TO da2_identity_app;
GRANT SELECT,INSERT,UPDATE ON identity.web_user_sessions TO da2_identity_app;
GRANT SELECT,INSERT,UPDATE,DELETE ON identity.web_oidc_provider_objects,
    identity.web_oidc_provider_consent,identity.document_node TO da2_identity_app;
