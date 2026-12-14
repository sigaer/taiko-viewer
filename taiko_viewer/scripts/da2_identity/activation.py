"""Atomically project both verified Viewer domains to a new isolated business run."""

from hashlib import sha256
from uuid import UUID
from da2.db import transaction
from da2.engine import fingerprint
from . import IDENTITY, PRODUCT


def _copy(cur, domain, table, source, target, key):
    cur.execute(
        """SELECT column_name FROM information_schema.columns WHERE table_schema=%s
        AND table_name=%s AND ordinal_position>1 ORDER BY ordinal_position""",
        (domain, table),
    )
    columns = ",".join(row[0] for row in cur)
    cur.execute(
        f"""INSERT INTO {domain}.{table} SELECT %s,{columns} FROM {domain}.{table}
        WHERE run_id=%s AND partition_key=%s""",
        (target, source, key),
    )


def _project(cur, domain, source, target, tables):
    cur.execute(f"SET LOCAL ROLE da2_{domain}_loader")
    cur.execute(
        f"""SELECT source_snapshot FROM {domain}.migration_run
        WHERE run_id=%s AND source_system='viewer-offline' AND mapping_version='viewer-v1'""",
        (source,),
    )
    snapshot = cur.fetchone()
    if not snapshot:
        raise ValueError("missing verified source")
    cur.execute(
        f"""SELECT partition_key,expected_count,expected_hash FROM {domain}.partition p
      WHERE run_id=%s AND status='verified' AND expected_count=imported_count AND expected_hash=actual_hash
        AND difference_count=0 AND NOT EXISTS(SELECT FROM {domain}.difference d WHERE d.run_id=p.run_id
        AND d.partition_key=p.partition_key) ORDER BY partition_key FOR UPDATE""",
        (source,),
    )
    checks = {k: (n, h) for k, n, h in cur}
    cur.execute(f"SELECT count(*) FROM {domain}.partition WHERE run_id=%s", (source,))
    if cur.fetchone()[0] != len(tables) or set(checks) != {"sql/" + name for name in tables}:
        raise ValueError("unverified or incomplete Viewer export")
    digest = sha256(repr(sorted(checks.items())).encode()).hexdigest()
    cur.execute(f"SELECT source_run,source_digest FROM {domain}.activation WHERE run_id=%s", (target,))
    prior = cur.fetchone()
    if prior:
        if prior != (source, digest):
            raise ValueError("runtime already belongs to a different export")
        return snapshot, False
    if domain == "identity":
        cur.execute(
            """SELECT EXISTS(SELECT FROM identity.oidc_consumption WHERE run_id=%s)
            OR EXISTS(SELECT FROM identity.session_revocation WHERE run_id=%s)""",
            (source, source),
        )
        if cur.fetchone()[0]:
            raise ValueError("authorization state advanced after import")
    cur.execute(
        f"""INSERT INTO {domain}.migration_run(run_id,source_system,source_snapshot,mapping_version,schema_version)
        SELECT %s,'runtime',%s,'business-1',max(version) FROM {domain}.schema_history""",
        (target, target),
    )
    cur.execute(
        f"""INSERT INTO {domain}.partition(run_id,partition_key,expected_count,expected_hash,actual_hash,status)
        VALUES (%s,'runtime',0,'runtime','runtime','verified')""",
        (target,),
    )
    for name in tables:
        key = "sql/" + name
        cur.execute(
            f"""INSERT INTO {domain}.partition(run_id,partition_key,expected_count,expected_hash,status)
            VALUES(%s,%s,%s,%s,'loading')""",
            (target, key, *checks[key]),
        )
        rows = {}
        for table in (name, "document_node", "export_line"):
            _copy(cur, domain, table, source, target, key)
            cur.execute(f"SELECT * FROM {domain}.{table} WHERE run_id=%s AND partition_key=%s", (target, key))
            rows[table] = [row[2:] for row in cur]
        if fingerprint(rows) != checks[key]:
            raise ValueError("Viewer projection mismatch")
        cur.execute(
            f"""UPDATE {domain}.partition SET status='verified',actual_hash=expected_hash,
            imported_count=expected_count WHERE run_id=%s AND partition_key=%s""",
            (target, key),
        )
    cur.execute(
        f"INSERT INTO {domain}.activation(run_id,source_run,source_digest) VALUES(%s,%s,%s)",
        (target, source, digest),
    )
    return snapshot, True


def promote(conn, identity_run, product_run, runtime_run):
    source, product, target = (str(UUID(str(value))) for value in (identity_run, product_run, runtime_run))
    if target in (source, product):
        raise ValueError("separate target required")
    with transaction(conn, "identity", "loader") as cur:
        cur.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s,0))", ("viewer/" + target,))
        identity_status = _project(cur, "identity", source, target, IDENTITY)
        product_status = _project(cur, "product", product, target, PRODUCT)
        if identity_status != product_status:
            raise ValueError("Viewer watermarks or activation states differ")
        return identity_status[1]
