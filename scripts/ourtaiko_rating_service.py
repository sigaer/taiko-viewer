"""Issue or suspend a tournament credential on the Viewer host. Never print its contents."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import stat
import subprocess
from uuid import UUID

PRIVATE = Path("/etc/taiko-viewer-private")
DA2 = Path("/etc/taiko-da2")


def change_service(service, action, key=None):
    run = UUID((DA2 / "accepted-run.env").read_text().strip().removeprefix("TAIKO_DA2_RUN_ID="))
    pin = int((DA2 / "instance.env").read_text().strip().removeprefix("TAIKO_DA2_SYSTEM_ID="))
    if not re.fullmatch(r"ot_[a-f0-9]{32}", service):
        raise ValueError("Invalid service ID")
    if action == "issue":
        digest = hashlib.sha256(key.encode("ascii")).hexdigest()
        statement = f"""INSERT INTO identity.ourtaiko_rating_service
          (run_id,service_id,key_hash,enabled,can_read_rating)
          VALUES ('{run}','{service}',decode('{digest}','hex'),true,true)"""
    else:
        enabled = "true" if action == "enable" else "false"
        statement = f"""UPDATE identity.ourtaiko_rating_service SET enabled={enabled}
          WHERE run_id='{run}' AND service_id='{service}'"""
    sql = f"""
      BEGIN;
      SET LOCAL lock_timeout='3s';
      DO $$
      BEGIN
        IF current_database()<>'taiko_da2' OR current_setting('cluster_name')<>'taiko-da2'
          OR (SELECT system_identifier FROM pg_control_system())<>{pin}
          OR NOT EXISTS (SELECT FROM da2_endpoint.business_grant WHERE login='taiko_viewer' AND run_id='{run}')
        THEN RAISE EXCEPTION 'Wrong target'; END IF;
        {statement};
        IF NOT FOUND THEN RAISE EXCEPTION 'Unknown service'; END IF;
      END $$;
      COMMIT;
    """
    result = subprocess.run([
        "/usr/sbin/runuser", "-u", "taiko-pg", "--", "/opt/taiko-pg/16.16/bin/psql", "-X",
        "-h", "/run/taiko-da2-pg", "-p", "55432", "-U", "taiko_db_admin", "-d", "taiko_da2",
        "-v", "ON_ERROR_STOP=1",
    ], input=sql, text=True, cwd="/", env={"PATH": "/usr/bin:/bin"}, capture_output=True)
    if result.returncode:
        raise SystemExit("Service update failed. Check the target, migration and credential status.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["issue", "disable", "enable"])
    parser.add_argument("label", help="Local handoff file label, e.g. tournament")
    args = parser.parse_args()
    if not re.fullmatch(r"[a-z0-9-]{1,40}", args.label):
        parser.error("Invalid label")
    if os.geteuid() or PRIVATE.resolve() != PRIVATE or PRIVATE.stat().st_uid or PRIVATE.stat().st_mode & 0o077:
        raise SystemExit("A root-only private directory is required")
    path = PRIVATE / f"ourtaiko-rating-{args.label}.json"
    if args.action == "issue":
        service = "ot_" + secrets.token_hex(16)
        key = secrets.token_urlsafe(32)
        # Keep the delivery copy even if the database acknowledgement is lost.
        with os.fdopen(os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "w") as out:
            json.dump({"X-Service-ID": service, "X-Service-Key": key}, out)
            out.flush()
            os.fsync(out.fileno())
        change_service(service, args.action, key)
    else:
        info = path.lstat()
        if not stat.S_ISREG(info.st_mode) or info.st_uid or info.st_mode & 0o077 or info.st_nlink != 1:
            raise SystemExit("Unsafe credential file")
        change_service(json.loads(path.read_text())["X-Service-ID"], args.action)
    print(f"{args.action} succeeded. Private handoff file: {path}")


if __name__ == "__main__":
    main()
