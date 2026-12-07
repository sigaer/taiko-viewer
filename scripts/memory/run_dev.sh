#!/usr/bin/env bash
# Development command: no shared QA lock, admission check or resource limits.
set -euo pipefail
[ "$#" -ge 1 ] || { echo 'Usage: run_dev.sh command [args...]' >&2; exit 2; }
mkdir -p /var/tmp/taiko-development
export TMPDIR=/var/tmp/taiko-development
exec "$@"
