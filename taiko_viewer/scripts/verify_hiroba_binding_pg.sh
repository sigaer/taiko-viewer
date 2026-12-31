#!/usr/bin/env bash
# Disposable, socket-only PG. The service account must not own this directory.
set -euo pipefail
[[ "${TAIKO_ALLOW_TEST_DB_MUTATION:-}" == 1 ]] || exit 64
root=$(cd "$(dirname "$0")/.." && pwd)
bin=${PG_BIN:-/opt/taiko-pg/16.16/bin}
work=$(mktemp -d /tmp/viewer-hiroba-pg.XXXXXXXX)
pg=()
if [[ $EUID == 0 ]]; then
  chown nobody:nogroup "$work"
  pg=(runuser -u nobody --)
fi
cleanup() {
  "${pg[@]}" "$bin/pg_ctl" -D "$work/db" -w -m fast stop >/dev/null || true
  if [[ $work =~ ^/tmp/viewer-hiroba-pg\.[a-zA-Z0-9]{8}$ ]]; then
    python3 -c 'import shutil, sys; shutil.rmtree(sys.argv[1])' "$work"
  fi
}
trap cleanup EXIT
"${pg[@]}" "$bin/initdb" -A trust --encoding=UTF8 --locale=C -U fixture -D "$work/db" >/dev/null
"${pg[@]}" "$bin/pg_ctl" -D "$work/db" -o "-k $work -c listen_addresses='' -c cluster_name=hiroba-verification-qa -p 56973" -l "$work/log" -w start >/dev/null
psql=("$bin/psql" -qX -h "$work" -p 56973 -U fixture -v ON_ERROR_STOP=1)
"${psql[@]}" -d postgres -c 'CREATE DATABASE da2_hiroba_binding_test'
psql+=(-d da2_hiroba_binding_test)
"${psql[@]}" -f "$root/tests/fixtures/hirobaBindingDb.sql" -f "$root/scripts/da2-account-bindings.sql"
# An already pending CN challenge must survive the additive migration.
"${psql[@]}" -c "SET TIME ZONE 'Asia/Shanghai'; SET SESSION AUTHORIZATION taiko_viewer; SET ROLE da2_identity_app; SET taiko.run_id='00000000-0000-4000-8000-000000000001'; SELECT identity.prepare_viewer_binding(7,'1234','old',1,300000);"
"${psql[@]}" -f "$root/scripts/da2-hiroba-binding.sql"
HIROBA_TEST_SOCKET="$work" node --test "$root/tests/hirobaBinding.pg.test.mjs"
