#!/usr/bin/env bash
set -euo pipefail

repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
agent_dir="$repo_dir/agent"

mkdir -p \
  "$agent_dir/extensions" \
  "$agent_dir/skills" \
  "$agent_dir/prompts" \
  "$agent_dir/themes" \
  "$agent_dir/sessions"

chmod 700 "$agent_dir" 2>/dev/null || true

if ! command -v pi >/dev/null 2>&1; then
  cat <<'MSG'
Pi is not installed yet.
Install it with:
  npm install -g --ignore-scripts @earendil-works/pi-coding-agent
MSG
else
  echo "Pi found: $(command -v pi)"
fi

if [ ! -f "$agent_dir/auth.json" ]; then
  cat <<'MSG'

No agent/auth.json found. That is expected for a fresh clone because credentials are not committed.
Start pi and run /login, or configure provider API keys via environment variables.
MSG
fi

printf '\nPi config repo is ready at: %s\n' "$repo_dir"
