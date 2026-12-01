#!/bin/bash
set -eu
cd "$(dirname "$0")/.."
: "${QA_RUN_ID:?Use the Viewer QA wrapper}"
: "${QA_RUN_TMPDIR:?A private QA directory is required}"
d="$QA_RUN_TMPDIR/db"
s="$QA_RUN_TMPDIR/m.sock"
mkdir -p "$d"
base=${MYSQL_BASEDIR:-/www/server/mysql}
bin="$base/bin"
"$bin/mysqld" --no-defaults --basedir="$base" --datadir="$d" --user=root --initialize-insecure >"$QA_RUN_TMPDIR/mysql-init.log" 2>&1 || { tail -12 "$QA_RUN_TMPDIR/mysql-init.log"; exit 1; }
"$bin/mysqld" --no-defaults --basedir="$base" --datadir="$d" --user=root --socket="$s" --skip-networking --mysqlx=0 --innodb-buffer-pool-size=64M --pid-file="$d/pid" --log-error="$d/mysql.log" &
pid=$!
trap 'kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true' EXIT
for i in {1..100}; do if "$bin/mysqladmin" --no-defaults -uroot -S "$s" ping >/dev/null 2>&1; then break; fi; sleep .2; done
"$bin/mysql" --no-defaults -uroot -S "$s" -e 'CREATE DATABASE feedback_test'
export TAIKO_FEEDBACK_TEST_SOCKET="$s" TAIKO_ALLOW_TEST_DB_MUTATION=1
node --experimental-transform-types --test tests/recommendationFeedbackSql.test.ts
if [[ "${1:-}" == "--browser" ]]; then
  node --experimental-transform-types scripts/verify_portfolio_browser.mjs
fi
