"""One synthetic, explicitly activated PostgreSQL business run. No production inputs."""

from hashlib import sha256, scrypt
from pathlib import Path
import os
from da2.db import laboratory, transaction
from da2.runtime import activate
from da2.models import register_growth
from da2.catalog import seed
from da2 import catalog_store
from da2.slim import install as slim
from da2.control import seed as seed_control
from taiko_bot.services.sync_dispatch_targets import get_sync_targets

run = os.environ.pop("TAIKO_DA2_RUN_ID")
salt = "1" * 32
password = salt + ":" + scrypt(b"fixture-password", salt=salt.encode(), n=16384, r=8, p=1, dklen=64).hex()
with laboratory() as conn:
    slim.install(conn)
    catalog_store.install(conn)
    seed_control(conn, run, "fixture", "0.40.1", 10, 30, get_sync_targets())
    files = {
        "song_data.json": b'[{"id":1001,"song_name":"Demo","shelf_status":0,"level_3":7}]',
        "song_alias.json": b'[{"id":1001,"aliases":["fixture"]}]',
        "song_data_raw.json": b"[]",
        "taiko_goku_onis.json": b"[]",
        "constants_id_v2.csv": b"id,level",
        "rating_structured_with_ids.json": b'{"const_table":{"const_to_score":{"7":700000}},"songs":{"key":{"id":1001,"level":3}}}',
    }
    seed(conn, run, files)
    register_growth(conn, run, files)
    catalog_store.migrate_rating(conn, run)
    catalog_store.migrate_shared(conn, run, ("song_alias.json",))
    with conn, conn.cursor() as cur:
        cur.execute((slim.SQL / "song_views.sql").read_text(encoding="utf-8"))
    from da2_identity import IDENTITY, PRODUCT, ingest
    from da2_identity.activation import promote
    import json

    def line(**kwargs):
        return [json.dumps(kwargs).encode() + b"\n"]

    stamp = "2026-12-14 09:00:00"
    users = {name: [] for name in IDENTITY}
    users["web_user_accounts"] = line(
        id=42,
        username="qa",
        email="qa@example.invalid",
        password_hash=password,
        avatar_url=None,
        avatar_key=None,
        email_verified=1,
        created_at=stamp,
        updated_at=stamp,
    )
    for user in (43,44):
        users["web_user_accounts"].extend(line(
            id=user, username=f"qa{user}", email=f"qa{user}@example.invalid",
            password_hash=password, avatar_url=None, avatar_key=None,email_verified=1,
            created_at=stamp,updated_at=stamp,
        ))
    users["web_taiko_bindings"] = line(
        id=88,
        user_id=42,
        taiko_id="10000001",
        source="wahlap",
        manual_account_id=None,
        is_current=1,
        verified_title="Synthetic",
        verified_titleplate_id=None,
        mydon_showcase_layout="nickname",
        created_at=stamp,
        updated_at=stamp,
    )
    users["web_oidc_provider_objects"] = line(
        model="Interaction", id="promoted", payload={"x": [1, True, None]},
        expires_at=4102444800, consumed=None, grant_id=None, uid="promoted",
        user_code=None, subject=None, session_hash=None,
    )
    products = {name: [] for name in PRODUCT}
    products["web_developer_tokens"] = line(
        id=123,
        user_id=42,
        application_id=124,
        token_hash=sha256(b"synthetic-developer-key").hexdigest(),
        token_mask="***",
        status="active",
        issued_by_user_id=None,
        issued_at=stamp,
        last_used_at=None,
        revoked_at=None,
        created_at=stamp,
        updated_at=stamp,
    )
    src, _ = ingest(conn, "identity", run, users)
    product, _ = ingest(conn, "product", run, products)
    if not promote(conn, src, product, run):
        raise RuntimeError("expected an unused fixture")
    for domain in ("score", "annual", "community", "ugc", "admin"):
        activate(conn, domain, run)
    with transaction(conn, "product", "loader") as cur:
        cur.execute(
            """INSERT INTO product.web_developer_applications(run_id,id,user_id,status)
           VALUES(%s,124,42,'approved')""",
            (run,),
        )
        cur.execute(
            """INSERT INTO product.web_developer_api_clients(run_id,client_id,application_id,owner_user_id,status)
           VALUES(%s,%s,124,42,'active')""",
            (run, "clt_" + "1" * 32),
        )
    with transaction(conn, "annual", "loader") as cur:
        cur.execute(
            """INSERT INTO annual.policy VALUES(%s,'runtime','invite',false,true,false,false)""", (run,)
        )
        cur.execute(
            """INSERT INTO annual.web_annual_summary_access(run_id,partition_key,user_id,enabled,feature)
           VALUES(%s,'runtime',42,true,'annual_first_run_beta')""",
            (run,),
        )
    with transaction(conn, "community", "loader") as cur:
        cur.execute(
            """INSERT INTO community.forum_sections VALUES(%s,'runtime',1,'test','QA','','','',1)""", (run,)
        )
        cur.execute(
            """INSERT INTO community.forum_threads VALUES
            (%s,'runtime',1,1,'published',true),(%s,'runtime',2,1,'hidden',true)""",
            (run, run),
        )
        cur.execute(
            """INSERT INTO community.forum_posts VALUES
            (%s,'runtime',1,1,'published'),(%s,'runtime',2,1,'deleted'),(%s,'runtime',3,2,'published')""",
            (run, run, run),
        )
    with transaction(conn, "ugc", "loader") as cur:
        cur.execute(
            """INSERT INTO ugc.ugc_charts VALUES
            (%s,'runtime',1,1001,3,'test','v1','active'),(%s,'runtime',2,1001,4,'test','v1','retired')""",
            (run, run),
        )
        cur.execute("""INSERT INTO ugc.ugc_tags VALUES
           (%s,1,'rapid','timing','rhythm',1,'active'),(%s,2,'disabled','unused','other',2,'deprecated')""",
           (run,run))
    # Login takes a row lock so a password reset cannot race the session insert.
    # The production account role already has this limited column grant.
    with conn.cursor() as cur:
        cur.execute("GRANT UPDATE(updated_at) ON identity.web_user_accounts TO da2_identity_app")
        cur.execute("""
          GRANT SELECT(run_id,id,user_id,taiko_id,original_title,original_titleplate_id,expires_at)
            ON identity.web_taiko_binding_verifications TO da2_identity_app;
          GRANT SELECT(run_id,user_id,qq_number,status,verified_at,created_at)
            ON identity.web_user_qq_bindings TO da2_identity_app;
          ALTER TABLE product.web_data_sync_receipts ADD COLUMN IF NOT EXISTS outcome jsonb;
          CREATE SEQUENCE IF NOT EXISTS product.sync_log_seq;
          GRANT USAGE ON SEQUENCE product.sync_log_seq TO da2_product_app;
          GRANT SELECT(outcome) ON product.web_data_sync_receipts TO da2_product_app;
        """)
    conn.commit()
    with conn.cursor() as cur:
        production = Path(os.environ["TAIKO_BOT_REPO"]) / "maintenance/da2/production"
        scripts = Path(__file__).resolve().parents[1] / "scripts"
        cur.execute((production / "run_scope.sql").read_text(encoding="utf-8"))
        cur.execute("INSERT INTO da2_endpoint.business_grant(login,run_id) VALUES(session_user,%s)", (run,))
        for ddl in (
            production / "sync_logs.sql",
            production / "wahlap.sql",
            production / "source_scope.sql",
            production / "history.sql",
            production / "history_cursor.sql",
            production / "song_locks.sql",
            production / "viewer_account.sql",
            production / "viewer_binding.sql",
            scripts / "da2-account-bindings.sql",
            scripts / "da2-hiroba-binding.sql",
        ):
            cur.execute(ddl.read_text(encoding="utf-8"))
