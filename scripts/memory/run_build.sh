#!/usr/bin/env bash
# Viewer release command: no shared QA lock, admission check or resource limits.
set -euo pipefail
[ "$#" -ge 1 ] || { echo 'Usage: run_build.sh command [args...]' >&2; exit 2; }
mkdir -p /var/tmp/taiko-build
export TMPDIR=/var/tmp/taiko-build
exec "$@"
