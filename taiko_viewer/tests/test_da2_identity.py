from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
import json
import os
from uuid import uuid4

import pytest

pytestmark = pytest.mark.skipif(not os.getenv("DA2_TEST_SOCKET"), reason="isolated DA2 PostgreSQL required")
TOKEN = "1" * 64
UID = "18446744073709551615"
STAMP = "2026-12-14 10:09:08"


def line(**kw):
    return json.dumps(kw, ensure_ascii=False).encode() + b"\n"


def fixtures():
    from da2_identity import IDENTITY

    data = {name: [] for name in IDENTITY}
    data["web_user_accounts"] = [
        line(
            id=UID,
            username="猫",
            email="qa@example.invalid",
            password_hash="fixture",
            avatar_url=None,
            avatar_key="",
            email_verified=1,
            created_at=STAMP,
            updated_at=STAMP,
        )
    ]
    data["web_user_sessions"] = [
        line(session_token=t, user_id=UID, expires_at=expiry, created_at=STAMP, last_seen_at=STAMP)
        for t, expiry in [(TOKEN, "2099-01-01 00:00:00"), ("x" * 64, STAMP.replace("2026", "2000"))]
    ]
    data["web_oidc_provider_objects"] = [
        line(
            model="AuthorizationCode",
            id=code,
            payload={"scope": ["a", None]},
            expires_at=4070908800,
            consumed=consumed,
            grant_id=None,
            uid=None,
            user_code=None,
            subject=UID,
            session_hash=sha256(TOKEN.encode()).hexdigest(),
        )
        for code, consumed in [("a", None), ("b", None), ("c", 1)]
    ]
    data["web_external_identities"] = [
        line(
            id="1",
            user_id=UID,
            provider_id="fixture",
            issuer="AP8=",
            subject="AAE=",
            status="active",
            remote_link_status="ok",
            remote_link_operation_id="a" * 64,
            created_at=STAMP,
            updated_at=STAMP,
        )
    ]
    return data


def test_offline_account_revocation():
    from da2.db import laboratory, transaction
    from da2_identity import setup, ingest
    from da2_identity.repository import IdentityRepository

    with laboratory() as conn:
        setup(conn, "identity")
        snap = str(uuid4())
        run, status = ingest(conn, "identity", snap, fixtures())
        assert set(status.values()) == {"verified"}, status
        assert (run, status) == ingest(conn, "identity", snap, fixtures())
        repo = IdentityRepository(conn, run)
        assert repo.subject(TOKEN) == UID and repo.subject("x" * 64) is None
        assert not repo.consume(TOKEN, "c")

        def take(_):
            with laboratory() as other:
                return IdentityRepository(other, run).consume(TOKEN, "a")

        with ThreadPoolExecutor(4) as pool:
            assert sum(pool.map(take, range(8))) == 1
        assert repo.revoke(TOKEN) and not repo.revoke(TOKEN)
        assert repo.subject(TOKEN) is None and not repo.consume(TOKEN, "b")
        with transaction(conn, "identity", "loader") as cur:
            cur.execute("SELECT issuer FROM identity.web_external_identities WHERE run_id=%s", (run,))
            assert bytes(cur.fetchone()[0]) == b"\x00\xff"


def test_quarantine_and_incomplete_export():
    from da2.db import laboratory
    from da2_identity import setup, ingest
    from da2_identity.repository import IdentityRepository

    with laboratory() as conn:
        setup(conn, "identity")
        with pytest.raises(ValueError):
            ingest(conn, "identity", "incomplete", {})
        data = fixtures()
        a = json.loads(data["web_user_accounts"][0])
        data["web_user_accounts"].append(
            line(**dict(a, id="2", username="猫 ", email="different@example.invalid"))
        )
        run, status = ingest(conn, "identity", str(uuid4()), data)
        assert status["web_user_accounts"] == "quarantined"
        assert IdentityRepository(conn, run).subject(TOKEN) is None


def test_audited_sql_shapes():
    """Scale from ADR-001 only. No source identifiers, credentials or rows."""
    from da2.db import laboratory, transaction, install, SQL
    from da2.engine import Engine
    from da2.relations import layout, import_export, SCORE_SQL
    from da2_identity import IDENTITY, PRODUCT, setup

    counts = {
        "taiko_manual_accounts": 19,
        "taiko_manual_claim_codes": 14,
        "taiko_manual_creations": 18,
        "taiko_manual_grant_receipts": 17,
        "taiko_source_service_grant_audit": 7,
        "taiko_source_service_grants": 7,
        "web_email_verifications": 962,
        "web_external_identities": 38,
        "web_oidc_provider_consent": 3,
        "web_oidc_provider_objects": 633,
        "web_oidc_remote_link_attempts": 42,
        "web_oidc_transactions": 2,
        "web_password_resets": 43,
        "web_taiko_binding_confirmations": 86,
        "web_taiko_binding_revocations": 7,
        "web_taiko_binding_verifications": 62,
        "web_taiko_bindings": 796,
        "web_user_accounts": 861,
        "web_user_qq_bindings": 214,
        "web_user_sessions": 1382,
        "web_data_sync_logs": 870,
        "web_data_sync_receipts": 402,
        "web_developer_tokens": 11,
        "public_score_tokens": 244,
        "taiko_hiroba_binding_operations": 0,
        "taiko_source_lifecycle": 14,
        "web_song_locks": 291,
    }

    def synthetic(table, cols, i):
        result = {}
        for name, kind in cols:
            src = name.removesuffix("_document")
            v = str(i)
            if src != name:
                v = {} if src in ("payload", "sql_backup") else "[]"
            elif kind == "bytea":
                import base64

                v = base64.b64encode(str(i).encode()).decode()
            elif kind == "timestamp without time zone":
                v = STAMP
            elif src in ("is_locked", "is_current", "email_verified", "verify_attempts"):
                v = 0
            elif src in ("user_id", "target_user_id"):
                v = i % 861 + 1
            elif src == "locale":
                v = "zh"
            elif src == "taiko_id":
                v = f"98{i:016d}"
            result[src] = v
        return line(**result)

    with laboratory() as conn:
        for domain, tables in [("identity", IDENTITY), ("product", PRODUCT), ("score", SCORE_SQL)]:
            if domain == "score":
                install(conn, domain, SQL / "score.sql")
            else:
                setup(conn, domain)
            e = Engine(conn, domain, "synthetic-shapes", str(uuid4()), "v1")
            print(domain, e.run)
            for table in tables:
                cols = layout(e, table)
                items = [synthetic(table, cols, i + 1) for i in range(counts[table])]
                for _ in range(2):
                    assert import_export(e, table, items) == "verified", table
                with transaction(conn, domain, "loader") as cur:
                    cur.execute(f"SELECT count(*) FROM {domain}.{table} WHERE run_id=%s", (e.run,))
                    assert cur.fetchone() == (counts[table],)


def test_joint_activation_preserves_revocation():
    from da2.db import laboratory, transaction
    from da2_identity import setup, ingest, PRODUCT
    from da2_identity.activation import promote
    from da2_identity.repository import IdentityRepository

    with laboratory() as conn:
        for d in ("identity", "product"):
            setup(conn, d)
        snap, target = str(uuid4()), str(uuid4())
        src, _ = ingest(conn, "identity", snap, fixtures())
        other, _ = ingest(conn, "product", str(uuid4()), {name: [] for name in PRODUCT})
        with pytest.raises(ValueError, match="watermarks"):
            promote(conn, src, other, target)
        with transaction(conn, "identity", "loader") as cur:
            cur.execute("SELECT count(*) FROM identity.migration_run WHERE run_id=%s", (target,))
            assert cur.fetchone() == (0,)
        product, _ = ingest(conn, "product", snap, {name: [] for name in PRODUCT})
        assert promote(conn, src, product, target)
        repo = IdentityRepository(conn, target)
        assert repo.subject(TOKEN) == UID
        assert repo.revoke(TOKEN)
        assert not promote(conn, src, product, target)
        assert repo.subject(TOKEN) is None
        assert IdentityRepository(conn, src).revoke(TOKEN)
        with pytest.raises(ValueError, match="advanced"):
            promote(conn, src, product, str(uuid4()))
