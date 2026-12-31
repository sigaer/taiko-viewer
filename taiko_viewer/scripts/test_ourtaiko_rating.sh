#!/usr/bin/env bash
# One disposable Unix-socket-only cluster. Never use a configured service database.
set -euo pipefail
cd "$(dirname "$0")/.."
[[ ${TAIKO_ALLOW_TEST_DB_MUTATION:-} == 1 && -z ${TAIKO_DA2_MODE+x} ]] || exit 64
pg=${PG_BINDIR:-/opt/taiko-pg/16.16/bin}
work=$(mktemp -d /var/tmp/ot-rating.XXXXXX)
pg_user=()
if [[ $EUID == 0 ]]; then
  chown taiko-pg "$work"
  pg_user=(runuser -u taiko-pg --)
fi
pg_run() { (cd "$work" && "${pg_user[@]}" "$pg/$1" "${@:2}"); }
cleanup() {
  if [[ -f "$work/db/postmaster.pid" ]]; then pg_run pg_ctl -D db stop -m fast -w; fi
  rm -rf -- "$work"
}
trap cleanup EXIT
export DA2_TEST_SOCKET="$work" DA2_TEST_PORT=56433 DA2_TEST_DB=da2_ourtaiko_test
export TAIKO_DA2_RUN_ID=$(node -p "crypto.randomUUID()")
pg_run initdb -D db -U da2_admin --no-locale -E UTF8 -A trust >/dev/null
pg_run pg_ctl -D db -l postgres.log -o "-k $work -h '' -p $DA2_TEST_PORT" start -w
pg_run createdb -h "$work" -p "$DA2_TEST_PORT" -U da2_admin "$DA2_TEST_DB"
node --test tests/ourtaikoRating.integration.test.mjs
