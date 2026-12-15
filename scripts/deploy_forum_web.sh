#!/usr/bin/env bash
set -euo pipefail
[[ $# == 1 && "$1" == 1.28.13 ]] || exit 64
exec flock -n /run/lock/taiko-da2-publish.lock python3 -IB /opt/taiko-da2/publisher/production/publish.py viewer "$1"
