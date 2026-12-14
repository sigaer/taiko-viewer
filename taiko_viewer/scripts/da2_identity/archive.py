"""Ingest one approved offline export as non-authorizing historical evidence."""

import hashlib
from pathlib import Path
from collections import Counter
import json
import os
from uuid import uuid4
from da2.db import SQL, install, laboratory, transaction
from da2.engine import Engine
from da2_mapping import _taggers, archived_tables, inspect, COLUMNS
from .archived_fields import FIELDS, GROUPS


def _digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def read(path):
    initial = _digest(path)
    data = archived_tables(path, {k: " ".join(n for n, t in cols) for k, cols in FIELDS.items()})
    if set(data) != set(FIELDS) or _digest(path) != initial:
        raise ValueError("incomplete or unstable archive")
    tags = _taggers()
    mapping = {k: data[k] for k in COLUMNS}
    stats, _ = inspect(mapping, taggers=tags)
    tag, qq = tags

    def cast(key, value):
        if value is None:
            return None
        if not key:
            return value
        if key == "i":
            return int(value)
        if key == "qq":
            return qq(value) or tag("non-qq", value)
        return tag(key, value)

    projected = {
        table: [(i, *(cast(t, row[k]) for k, t in FIELDS[table])) for i, row in enumerate(rows)]
        for table, rows in data.items()
    }
    return initial, stats, projected


def ingest(conn, path):
    snapshot, stats, rows = read(path)
    install(conn, "archive", SQL / "archive.sql")
    # A new key must never produce false drift against a previous run.
    engine = Engine(conn, "archive", "viewer-offline-redacted", snapshot + ":" + str(uuid4()), "allowlist-1")
    totals = {}
    for domain, tables in GROUPS.items():
        counts = Counter()
        for t in tables:
            status = engine.load(t, {t: rows[t]})
            counts[status] += 1
            counts["source_rows"] += len(rows[t])
            if status == "verified":
                counts["verified_rows"] += len(rows[t])
        totals[domain] = dict(counts)
    with transaction(conn, "archive", "loader") as cur:
        cur.execute(
            """SELECT count(*) FROM (SELECT id FROM archive.bind WHERE run_id=%s INTERSECT
            SELECT taiko_id FROM archive.web_taiko_bindings WHERE run_id=%s) AS shared""",
            (engine.run, engine.run),
        )
        if cur.fetchone()[0] != stats["shared_exact"]:
            raise ValueError("shared count mismatch")
        cur.execute(
            """SELECT count(*) FROM archive.web_data_sync_receipts r
           LEFT JOIN archive.web_data_sync_logs l ON (l.run_id,l.id,l.user_id,l.taiko_id)=(r.run_id,r.log_id,r.user_id,r.taiko_id)
           WHERE r.run_id=%s AND l.id IS NULL""",
            (engine.run,),
        )
        gaps = cur.fetchone()[0]
        cur.execute(
            "SELECT partition_key,imported_count,status,expected_hash=actual_hash AND imported_count=expected_count FROM archive.partition WHERE run_id=%s",
            (engine.run,),
        )
        checks = {k: dict(rows=n, status=status, match=ok) for k, n, status, ok in cur}
    return dict(
        run=engine.run,
        archive_sha256=snapshot,
        domains=totals,
        partitions=checks,
        mapping=stats,
        receipt_gaps=gaps,
    )


if __name__ == "__main__":
    import sys

    if os.environ["DA2_TEST_DB"] != "da2_offline_test":
        raise ValueError("private offline cluster required")
    with laboratory() as conn:
        report = ingest(conn, Path(sys.argv[1]))
        print(json.dumps(report, sort_keys=True))
        if any(t["status"] != "verified" or not t["match"] for t in report["partitions"].values()):
            sys.exit(2)
