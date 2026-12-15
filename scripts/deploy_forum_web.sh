#!/usr/bin/env bash
set -euo pipefail
[[ $# == 1 ]] || exit 64
repo=$(cd "$(dirname "$0")/.." && pwd)
version=$(node -p 'require(process.argv[1]).version' "$repo/taiko_viewer/package.json")
[[ "$1" == "$version" || "$1" == "$(git -C "$repo" log -1 --format=%s)" ]] || exit 64
# The paired DA2 worktrees have one release manifest and a single publish lock.
exec bash "${TAIKO_BOT_REPO:-$repo/../taiko-bot}/scripts/deploy_taiko.sh" --viewer "$version"
