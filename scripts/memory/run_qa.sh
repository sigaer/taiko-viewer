#!/usr/bin/env bash
# Per-run QA evidence without shared locks or resource limits.
set -euo pipefail
[ "$#" -ge 1 ] || { echo 'Usage: run_qa.sh command [args...]' >&2; exit 2; }
script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
exec /usr/bin/python3 "$script_dir/qa_vault.py" -- "$@"
