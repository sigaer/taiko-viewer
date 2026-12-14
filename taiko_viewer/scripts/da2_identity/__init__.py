"""QA-only importer for offline Viewer exports. There is no live MySQL connector."""

from pathlib import Path
from da2.db import install
from da2.engine import Engine
from da2.relations import import_export

IDENTITY = (
    "web_user_accounts",
    "web_user_sessions",
    "web_email_verifications",
    "web_password_resets",
    "web_taiko_bindings",
    "web_taiko_binding_verifications",
    "web_taiko_binding_confirmations",
    "web_taiko_binding_revocations",
    "web_user_qq_bindings",
    "taiko_manual_accounts",
    "taiko_manual_claim_codes",
    "taiko_manual_creations",
    "taiko_manual_grant_receipts",
    "taiko_source_service_grants",
    "taiko_source_service_grant_audit",
    "web_external_identities",
    "web_oidc_provider_consent",
    "web_oidc_provider_objects",
    "web_oidc_remote_link_attempts",
    "web_oidc_transactions",
)
PRODUCT = ("web_developer_tokens", "web_data_sync_logs", "web_data_sync_receipts")


def setup(conn, domain):
    if domain not in ("identity", "product", "annual", "community", "admin", "ugc"):
        raise ValueError("Viewer domain required")
    install(conn, domain, Path(__file__).with_name(domain + ".sql"))


def ingest(conn, domain, snapshot, export):
    tables = {"identity": IDENTITY, "product": PRODUCT}[domain]
    if set(export) != set(tables):
        raise ValueError("incomplete export, supply empty tables explicitly")
    engine = Engine(conn, domain, "viewer-offline", snapshot, "viewer-v1")
    statuses = {}
    for name in tables:
        statuses[name] = import_export(engine, name, export[name])
    return engine.run, statuses
