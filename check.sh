#!/usr/bin/env bash
# Verifies the project before a commit or deploy, using a Node.js that is new enough even if the
# shell's default `node` is too old (the same problem start.sh works around).
#
#   ./check.sh      run typecheck, unit tests and the asset check; exits non-zero if any fail.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"

node_ok() { node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)' 2>/dev/null; }

# Prefer the `node` on PATH if it is new enough; otherwise the newest one unpacked in ~/.local/opt.
if ! (command -v node >/dev/null 2>&1 && node_ok); then
  bin="$(ls -d "$HOME"/.local/opt/node-v*/bin 2>/dev/null | sort -V | tail -n 1 || true)"
  [[ -n "$bin" && -x "$bin/node" ]] && export PATH="$bin:$PATH"
fi
command -v node >/dev/null 2>&1 && node_ok || {
  echo "check.sh: needs Node.js 22 or later (none found on PATH or in ~/.local/opt)." >&2
  exit 1
}

echo "Using node $(node -v), npm $(npm -v)"
echo "== typecheck =="    ; npm run typecheck
echo "== unit tests =="   ; npm test
echo "== asset check ==" ; npm run check:assets
echo
echo "All checks passed."
